import contextlib
import io
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import generate_library


class DirectoryWalkWarningTests(unittest.TestCase):
    def test_unreadable_subfolder_is_reported_and_scan_continues(self):
        with tempfile.TemporaryDirectory() as folder:
            broken = os.path.join(folder, "broken")

            def walk(root, onerror):
                onerror(PermissionError(13, "Permission denied", broken))
                yield root, [], []

            output = io.StringIO()
            with patch.object(sys, "argv", ["generate_library.py", folder]), \
                    patch.object(generate_library.os, "walk", walk), \
                    contextlib.redirect_stdout(output):
                generate_library.main()

            self.assertIn("Could not read folder, skipped", output.getvalue())
            self.assertIn("broken", output.getvalue())
            self.assertTrue(os.path.isfile(os.path.join(folder, "library.json")))

    def test_unreadable_root_still_fails(self):
        with tempfile.TemporaryDirectory() as folder:
            def walk(root, onerror):
                onerror(PermissionError(13, "Permission denied", root))
                yield root, [], []

            with patch.object(sys, "argv", ["generate_library.py", folder]), \
                    patch.object(generate_library.os, "walk", walk), \
                    self.assertRaises(PermissionError):
                generate_library.main()


if __name__ == "__main__":
    unittest.main()
