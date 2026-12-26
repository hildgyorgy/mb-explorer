import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import generate_library


class DirectoryWalkWarningTests(unittest.TestCase):
    def test_library_outputs_replace_symlink_temp_paths_without_touching_targets(self):
        with tempfile.TemporaryDirectory() as folder:
            music = os.path.join(folder, "music")
            os.mkdir(music)
            victim = os.path.join(folder, "victim.txt")
            report_victim = os.path.join(folder, "report-victim.txt")
            Path(victim).write_text("leave this file alone", encoding="utf-8")
            Path(report_victim).write_text("leave this report alone", encoding="utf-8")
            os.symlink(victim, os.path.join(music, "library.json.tmp"))
            os.symlink(report_victim, os.path.join(music, "library-report.json.tmp"))
            output = io.StringIO()
            with patch.object(sys, "argv", ["generate_library.py", music]), contextlib.redirect_stdout(output):
                generate_library.main()
            self.assertEqual(Path(victim).read_text(encoding="utf-8"), "leave this file alone")
            self.assertEqual(Path(report_victim).read_text(encoding="utf-8"), "leave this report alone")
            self.assertTrue(os.path.isfile(os.path.join(music, "library.json")))
            self.assertTrue(os.path.isfile(os.path.join(music, "library-report.json")))
            self.assertFalse(os.path.islink(os.path.join(music, "library.json")))

    def test_atomic_output_keeps_existing_permissions(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "library.json")
            Path(path).write_text("[]\n", encoding="utf-8")
            os.chmod(path, 0o640)
            generate_library.atomic_write_json(path, [{"name": "replacement"}])
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o640)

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
