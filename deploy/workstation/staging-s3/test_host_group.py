import importlib.util
from pathlib import Path
import unittest


spec = importlib.util.spec_from_file_location("host_group", Path(__file__).with_name("host-group.py"))
group = importlib.util.module_from_spec(spec)
spec.loader.exec_module(group)
EXPECTED = "drapixai-staging-s3:x:65532:"


class HostGroupTests(unittest.TestCase):
    def test_unused_or_exactly_matching(self):
        self.assertFalse(group.group_exists(["root:x:0:"], ["root:x:0:0::/root:/bin/sh"], [], []))
        self.assertTrue(group.group_exists([EXPECTED], [], [EXPECTED], [EXPECTED]))

    def test_conflicts_stop_before_group_creation(self):
        cases = [
            (["other:x:65532:"], [], [], ["other:x:65532:"]),
            (["drapixai-staging-s3:x:999:"], [], ["drapixai-staging-s3:x:999:"], []),
            ([EXPECTED + "operator"], [], [EXPECTED + "operator"], [EXPECTED + "operator"]),
            ([EXPECTED], ["operator:x:1000:65532::/home/operator:/bin/sh"], [EXPECTED], [EXPECTED]),
            ([], ["orphan:x:1000:65532::/home/orphan:/bin/sh"], [], []),
            ([EXPECTED, "alias:x:65532:"], [], [EXPECTED], [EXPECTED]),
            ([], [], [EXPECTED], [EXPECTED]),  # an NSS-only group
        ]
        for case in cases:
            with self.subTest(case=case), self.assertRaises(ValueError):
                group.group_exists(*case)


if __name__ == "__main__":
    unittest.main()
