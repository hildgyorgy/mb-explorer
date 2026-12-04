# Indexer fixtures

These two synthetic containers contain metadata and audio format headers. They have no audio frames and are not playback samples. The FLAC fixture uses Vorbis comments and STREAMINFO. The M4A fixture uses iTunes text and freeform atoms and an ALAC configuration.

`expected-library.json` records the intended index entries. Machine-specific file timestamps are excluded from the comparison. Run both indexers with `node tools/test-indexer-parity.mjs`, which also requires Python 3.
