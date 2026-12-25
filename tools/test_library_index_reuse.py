import os
from pathlib import Path
import tempfile
import unittest

from generate_library import INDEX_VERSION, album_is_unchanged


class LibraryIndexReuseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = directory.name
        self.filename = "track.flac"
        path = Path(self.folder) / self.filename
        path.write_bytes(b"test audio data")
        timestamp = 1_700_000_000_123_456_000
        os.utime(path, ns=(timestamp, timestamp))
        self.stat = path.stat()

    def unchanged(self, modified_ns, size=None):
        album = {"index_version": INDEX_VERSION, "tracks": [{
            "filename": self.filename,
            "file_size": self.stat.st_size if size is None else size,
            "release_tag": None,
            "source_artist_name": "Test Artist",
            "source_album_name": "Test Album",
            "modified_ns": modified_ns,
        }]}
        return album_is_unchanged(album, self.folder, [self.filename])

    def test_reuses_browser_timestamp_with_millisecond_precision(self):
        browser_ms = self.stat.st_mtime_ns // 1_000_000
        browser_ns = int(float(browser_ms * 1_000_000))
        self.assertNotEqual(browser_ns, self.stat.st_mtime_ns)
        self.assertTrue(self.unchanged(browser_ns))

    def test_tolerance_does_not_hide_larger_time_or_size_changes(self):
        self.assertTrue(self.unchanged(self.stat.st_mtime_ns))
        self.assertTrue(self.unchanged(self.stat.st_mtime_ns + 1_000_000))
        self.assertFalse(self.unchanged(self.stat.st_mtime_ns - 1_000_001))
        self.assertFalse(self.unchanged(self.stat.st_mtime_ns + 1_000_001))
        self.assertFalse(self.unchanged(self.stat.st_mtime_ns, size=self.stat.st_size + 1))

    def test_invalid_timestamp_causes_reindex(self):
        self.assertFalse(self.unchanged(None))
        self.assertFalse(self.unchanged(str(self.stat.st_mtime_ns)))


if __name__ == "__main__":
    unittest.main()
