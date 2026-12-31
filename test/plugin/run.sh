#!/bin/sh
# Builds the clean-machine image from the repository's files, tracked and new but not ignored, and runs the test in it.
set -e
repo=$(cd "$(dirname "$0")/../.." && pwd)
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
git -C "$repo" ls-files -co --exclude-standard | while read -r f; do if [ -e "$repo/$f" ]; then echo "$f"; fi; done > "$context/files"
tar -C "$repo" -cf "$context/app.tar" -T "$context/files"
cp "$repo/test/plugin/Dockerfile" "$repo/test/plugin/clean-machine.sh" "$context/"
docker build -t brickineer-clean-machine "$context"
docker run --rm brickineer-clean-machine
