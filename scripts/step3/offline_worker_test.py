"""CPU-only tests. Never import a real inference library, sensor or GPU."""
import importlib.util
from collections import namedtuple
from contextlib import nullcontext
from pathlib import Path
import sys
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("offline_worker.py"))
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class Tests(unittest.TestCase):
    def test_worker_receipt_to_wire(self):
        # Exercise the real framing and delivery checks with no CUDA or model imports.
        pixels, png = b"pixels", b"encoded"
        output = SimpleNamespace(mode="RGB", width=8, height=10, tobytes=lambda: pixels,
                                 info={"XML:com.adobe.xmp": "trainedAlgorithmicMedia"})
        layers = SimpleNamespace(Request=namedtuple("Request", "ticket profile person garment"),
                                 Ticket=namedtuple("Ticket", "tenant request"), _decode=nullcontext)
        mock_modules = {
            "PIL": SimpleNamespace(Image=SimpleNamespace(open=lambda *a, **k: nullcontext(output))),
            "drapixai_ai.pipeline.drap_overlap": layers,
            "drapixai_ai.quality.tryon_scorer": SimpleNamespace(TryOnScorer=lambda: SimpleNamespace(
                score_candidate=lambda *a, **k: SimpleNamespace(score=1, warnings=[]))),
            "drapixai_ai.preprocess.garment_analyzer": SimpleNamespace(_GARMENT_CUTOUT_CACHE={}),
        }
        case = bridge.sha(f"drapixai.step3.case.v1\n{bridge.sha(b'a')}\n{bridge.sha(b'b')}\n".encode())
        for mode, w, h, steps in (("standard", 576, 864, [30]), ("hd", 864, 1296, [28, 2])):
            pin = bridge.sha(mode.encode())
            p = dict(family="tops", mode=mode, seed=1, packageSha256=pin, batchSize=1, dtype="bf16",
                     steps="+".join(map(str, steps)), canvas=f"{w}x{h}")
            item = dict(slot=0, store="first", id="job", profile=p, person="YQ==", garment="Yg==",
                        photoType="model", caseHash=case)
            engine = SimpleNamespace(profile=lambda family, photo, seed: SimpleNamespace(
                category=family, quality=mode, seed=seed, package_digest=pin, native_width=w, native_height=h,
                stages=[SimpleNamespace(steps=n) for n in steps], metadata=lambda: p))
            receipt = dict(native_profile=p, safety_passed=True, billable=False, encoding="png",
                           output_sha256=bridge.sha(png), rgb_sha256=bridge.sha(pixels))
            stages = SimpleNamespace(lock=None, prepare=None, screen=None)
            pipe = SimpleNamespace(stages=stages, run=lambda reqs, deliver: deliver(reqs[0].ticket, png, receipt))
            received = []
            with patch.dict(sys.modules, mock_modules):
                bridge.run_group(pipe, engine, [item], None, None, received.append)
                self.assertEqual(received[0][1], png)
                self.assertEqual(received[0][0]["mode"], mode)
                receipt["billable"] = True
                with self.assertRaises(RuntimeError):
                    bridge.run_group(pipe, engine, [item], None, None, received.append)
                self.assertIs(pipe.stages, stages)
                self.assertEqual(len(received), 1)

    @staticmethod
    def sample(temp=71, used=500, offset="0.00001", pids="12", leap="Normal",
               power="600.00", flags=("Not Active",)*4, idle=False):
        raw = f"GPU1, RTX PRO 6000, {temp}, {used}, 1000, {0 if idle else 30}, {power}, " + ", ".join(flags)
        values = [raw, "" if idle else pids,
                  f"System time : {offset} seconds slow of NTP time\nLeap status : {leap}"]
        with patch.object(bridge, "command", side_effect=values):
            return bridge.monitor_sample(set() if idle else {12})

    def test_telemetry(self):
        self.assertEqual(self.sample()[1]["offsetMs"], -.01)
        for invalid in (dict(used=801), dict(offset="0.001"),
                        dict(pids="12\n42"), dict(leap="Not synchronised")):
            with self.assertRaises(RuntimeError):
                self.sample(**invalid)

    def test_locked_power_and_ambient_start(self):
        self.sample(temp=69, idle=True)
        with self.assertRaises(RuntimeError):
            self.sample(temp=70, idle=True)
        for temp in (82, 86, 87):
            _, sample = self.sample(temp=temp)
            self.assertEqual((sample["temperatureC"], sample["powerLimitW"]), (temp, 600))
        for power in ("450", "599.99", "601", "N/A"):
            with self.assertRaises((ValueError, RuntimeError)):
                self.sample(temp=86, power=power)

    def test_first_hot_sample_aborts_before_any_other_query(self):
        for temp in (88, 89, 90, 91):
            expected = "STEP3_THERMAL_HARD_STOP" if temp >= 90 else "STEP3_TEMPERATURE"
            raw = f"GPU1, RTX PRO 6000, {temp}, 500, 1000, 30, 600" + ", Not Active"*4
            with patch.object(bridge, "command", return_value=raw) as query:
                with self.assertRaisesRegex(RuntimeError, expected):
                    bridge.monitor_sample({12})
                query.assert_called_once()

    def test_active_or_unknown_slowdown_fails_closed(self):
        for slot in range(4):
            for value in ("Active", "N/A"):
                flags = ["Not Active"]*4
                flags[slot] = value
                with self.assertRaises(RuntimeError):
                    self.sample(temp=86, flags=flags)
        with self.assertRaises(RuntimeError):
            self.sample(flags=["Not Active"]*3)

    def test_xid_subscription_nonblocking_poll_and_failure(self):
        lib = Mock()
        lib.nvmlInit_v2.return_value = lib.nvmlDeviceGetHandleByUUID.return_value = 0
        lib.nvmlEventSetCreate.return_value = lib.nvmlDeviceRegisterEvents.return_value = 0
        with patch.object(bridge.ctypes, "CDLL", return_value=lib):
            events = bridge.XidEvents("GPU1")
            self.assertEqual(lib.nvmlDeviceRegisterEvents.call_args.args[1].value, 8)
            lib.nvmlEventSetWait_v2.side_effect = [10, 0, 999]
            events.check()
            self.assertEqual(lib.nvmlEventSetWait_v2.call_args.args[2], 0)
            with self.assertRaisesRegex(RuntimeError, "STEP3_XID$"):
                events.check()
            with self.assertRaisesRegex(RuntimeError, "STEP3_XID_MONITOR"):
                events.check()
            events.close()
            lib.nvmlDeviceRegisterEvents.return_value = 3
            with self.assertRaises(RuntimeError):
                bridge.XidEvents("GPU1")
            self.assertEqual(lib.nvmlShutdown.call_count, 2)

    def test_watchdog_immediately_exits_on_hard_stop_or_xid(self):
        for fault in ("heat", "xid"):
            with patch.object(bridge, "XidEvents") as events, patch.object(bridge.threading.Thread, "start"), \
                    patch.object(bridge, "monitor_sample", return_value=self.sample(temp=69, idle=True)):
                watch = bridge.Watch()
            watch.pids.add(12)
            raw = f"GPU1, RTX PRO 6000, {90 if fault == 'heat' else 86}, 500, 1000, 30, 600" + ", Not Active"*4
            events.return_value.check.side_effect = RuntimeError("STEP3_XID")
            with patch.object(watch.stop, "wait", side_effect=[False, True]) as wait, \
                    patch.object(bridge, "command", side_effect=[raw, "12", "System time : 0 seconds fast\nLeap status : Normal"]), \
                    patch.object(bridge.os, "_exit", side_effect=SystemExit) as abort:
                with self.assertRaises(SystemExit):
                    watch.run()
                abort.assert_called_once_with(72)
                wait.assert_called_once()
                self.assertEqual(events.return_value.check.call_count, int(fault == "xid"))

    def test_memory_vault(self):
        vault = bridge.Vault({"first": "one", "second": "two", "third": "three"})
        data = b"private fixture"
        key = vault.put(dict(store="two", outputSha256=bridge.sha(data)), data)
        self.assertEqual(vault.read(key, "second"), data)
        self.assertIsNone(vault.read(key, "first"))
        self.assertIsNone(vault.read(key, "third"))
        with self.assertRaises(RuntimeError):
            vault.read(key, "two")
        del vault.items[key]
        with self.assertRaises(KeyError):
            vault.read(key, "second")

    def test_fifo_across_two_tiers(self):
        condition = threading.Condition()
        index = SimpleNamespace(value=0)
        order = []
        def run(slots):
            stages = SimpleNamespace(prepare=None, screen=None, lock=None, denoise=order.append)
            gated = bridge.SerialStages(stages, condition, index, slots)
            for n in slots:
                gated.denoise(n)

        with patch.dict(sys.modules, torch=SimpleNamespace(cuda=SimpleNamespace(synchronize=lambda: None))):
            threads = [threading.Thread(target=run, args=(slots,), daemon=True) for slots in ([1, 3], [0, 2])]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(2)
            self.assertEqual(order, [0, 1, 2, 3])

    def test_held_output_not_stored(self):
        vault = bridge.Vault({"a": "one", "b": "two", "c": "three"})
        with self.assertRaises(RuntimeError):
            vault.put(dict(store="one", outputSha256=bridge.sha(b"wrong")), b"candidate")
        self.assertEqual(vault.items, {})


if __name__ == "__main__":
    unittest.main()
