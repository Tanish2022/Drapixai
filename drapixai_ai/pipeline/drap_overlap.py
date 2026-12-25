"""FIFO, batch-one, memory-only DRAP evaluation. Never a public/RQ route."""
from __future__ import annotations

import hashlib
import io
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from typing import Callable, Iterable
from uuid import uuid4

from PIL import Image, PngImagePlugin

from drapixai_ai.configs.settings import settings
from drapixai_ai.engines.drap_stages import DrapStages
from drapixai_ai.engines.drap_vton import _offline_only
from drapixai_ai.services.render_profile import OfflineDrapProfile

FLAG = "DRAPIXAI_DRAP_CPU_OVERLAP"
DISCLOSURE = "AI-Generated Virtual Try-On"


@dataclass(frozen=True, repr=False)
class Ticket:
    tenant: str
    request: str


@dataclass(frozen=True, repr=False)
class Request:
    ticket: Ticket
    profile: OfflineDrapProfile
    person: bytes
    garment: bytes
    encoding: str = "png"


Delivery = Callable[[Ticket, bytes, dict], None]
_FAILED = object()


def _worker(call, *args):
    # Do not store tracebacks containing image buffers in a Future.
    try:
        return call(*args)
    except Exception:
        return _FAILED


def _finish(task):
    result = task.result()
    if result is _FAILED:
        raise RuntimeError("DRAP_STAGE_WITHHELD")
    return result


def _decode(raw: bytes):
    if type(raw) is not bytes or not 0 < len(raw) <= settings.request_max_bytes:
        raise ValueError("DRAP_INPUT_INVALID")
    with io.BytesIO(raw) as source, Image.open(source, formats=("PNG", "JPEG", "WEBP")) as image:
        if (image.width * image.height > settings.request_max_pixels
                or getattr(image, "n_frames", 1) != 1):
            raise ValueError("DRAP_INPUT_INVALID")
        image.load()
        # Keep EXIF orientation until the native conditioning step.
        return image.copy()


def _encode(image: Image.Image, encoding: str) -> bytes:
    # No EXIF, comments, identifiers or filenames copied from the request.
    # Visible disclosure remains on the SDK export. Metadata never changes RGB.
    xmp = (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" '
        'xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmp:CreatorTool="DrapixAI" '
        'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia">'
        f'<dc:identifier>urn:drapixai:virtual-try-on:worker:{uuid4().hex}</dc:identifier>'
        f'<dc:description><rdf:Alt><rdf:li xml:lang="x-default">{DISCLOSURE}</rdf:li></rdf:Alt></dc:description>'
        '</rdf:Description></rdf:RDF></x:xmpmeta>'
    )
    with io.BytesIO() as output:
        if encoding == "png":
            meta = PngImagePlugin.PngInfo()
            meta.add_text("Software", "DrapixAI")
            meta.add_text("Description", DISCLOSURE)
            meta.add_itxt("XML:com.adobe.xmp", xmp)
            image.save(output, "PNG", pnginfo=meta)
        elif encoding == "webp":
            exif = Image.Exif()
            exif[305], exif[270] = "DrapixAI", DISCLOSURE
            image.save(output, "WEBP", quality=90, xmp=xmp.encode(), exif=exif.tobytes())
        else:
            raise ValueError("DRAP_ENCODING_INVALID")
        return output.getvalue()


class OfflineDrapPipeline:
    """One lazy input ahead, one denoiser, one output behind.

    Supply a stream of authenticated, independently owned requests. The sink
    consumes a single response synchronously on the post thread. No retained
    result list, image spool, Redis serialization or automatic retries.
    """

    def __init__(self, engine, assets):
        _offline_only()
        # The default applies only after offline admission. The HTTP service
        # has its own deny-by-default guard and never constructs this worker.
        flag = os.environ.get(FLAG, "1")
        if flag not in ("0", "1"):
            raise ValueError("DRAP_OVERLAP_INVALID")
        self.overlap = flag == "1"
        self.stages = DrapStages(engine, assets)

    def _next(self, source):
        try:
            item = next(source)
        except StopIteration:
            return None
        if (type(item) is not Request or type(item.ticket) is not Ticket or
                any(type(value) is not str or not 0 < len(value) <= 128
                    for value in (item.ticket.tenant, item.ticket.request))
                or item.encoding not in ("png", "webp")):
            raise ValueError("DRAP_REQUEST_INVALID")
        with closing(_decode(item.person)) as person, closing(_decode(item.garment)) as garment:
            prepared = self.stages.prepare(person, garment, item.profile)
        return item.ticket, item.encoding, prepared

    def _post(self, ticket, encoding, profile, image, deliver):
        try:
            self.stages.screen(image)
            rgb = hashlib.sha256(image.tobytes()).hexdigest()
            encoded = _encode(image, encoding)
            receipt = {
                "native_profile": profile.metadata(), "rgb_sha256": rgb,
                "encoding": "webp:q90" if encoding == "webp" else "png",
                "output_sha256": hashlib.sha256(encoded).hexdigest(),
                "billable": False, "safety_passed": True,
            }
        finally:
            image.close()
        deliver(ticket, encoded, receipt)

    def _stream(self, source, deliver, pre, post, before_gpu):
        ahead = pre.submit(_worker, self._next, source) if pre else None
        pending = None
        try:
            while True:
                work = _finish(ahead) if ahead else self._next(source)
                ahead = None
                if work is None:
                    break
                ticket, encoding, prepared = work
                try:
                    if before_gpu is not None:
                        before_gpu()
                    if pre:
                        ahead = pre.submit(_worker, self._next, source)
                    image = self.stages.denoise(prepared)
                finally:
                    prepared.close()
                try:
                    if pending:
                        _finish(pending)
                    args = (ticket, encoding, prepared.profile, image, deliver)
                    if post:
                        pending = post.submit(_worker, self._post, *args)
                    else:
                        self._post(*args)
                except BaseException:
                    image.close()
                    raise
                finally:
                    del image
            if pending:
                _finish(pending)
        finally:
            # Even on a failed GPU call or sink, drain at most one private
            # preparation and release its tensors before returning the lock.
            if ahead and not ahead.cancel() and ahead.exception() is None:
                unused = ahead.result()
                if unused is not None and unused is not _FAILED:
                    unused[2].close()

    def run(self, requests: Iterable[Request], deliver: Delivery, *,
            before_gpu: Callable[[], None] | None = None) -> None:
        _offline_only()
        if not self.stages.lock.acquire(blocking=False):
            raise RuntimeError("DRAP_PIPELINE_BUSY")
        try:
            if self.overlap:
                with (ThreadPoolExecutor(max_workers=1, thread_name_prefix="drap-pre") as pre,
                      ThreadPoolExecutor(max_workers=1, thread_name_prefix="drap-post") as post):
                    self._stream(iter(requests), deliver, pre, post, before_gpu)
            else:
                self._stream(iter(requests), deliver, None, None, before_gpu)
            return
        except Exception:
            # Do not retain/chain exceptions that may include payloads, native
            # paths, tensors, or an untrusted consumer's error message.
            pass
        finally:
            self.stages.lock.release()
        raise RuntimeError("DRAP_PIPELINE_WITHHELD")
