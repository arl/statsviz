#!/bin/sh

# Usage: ./.update.sh [tag]

set -ex

for mod in */go.mod; do
  (cd "${mod%/*}" \
    && go get -u ./... github.com/arl/statsviz@"${1:-main}" \
    && go mod tidy)
done
