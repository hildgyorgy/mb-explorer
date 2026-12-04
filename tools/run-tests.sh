#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."

find assets/js -type f \( -name '*.js' -o -name '*.mjs' \) -print0 |
  xargs -0 -n 1 node --check

for test_file in tools/test-*.mjs; do
  node "$test_file"
done

python3 -B -m unittest discover -s tools -p 'test_*.py'
