#!/bin/sh

# Usage: ./.update.sh [tag]

set -ex

for mod in */go.mod; do
  (cd "${mod%/*}" \
    && go get -u ./... github.com/arl/statsviz@"${1:-main}" \
    && go mod tidy)
done

# golog v0.1.12 is the last version compatible with Iris v12!
# XXX: Remove this if upgrading the example to Iris v14 (or later).
(
  set -x \
    && cd iris \
    && go get github.com/kataras/golog@v0.1.12 \
    && go mod tidy
)
