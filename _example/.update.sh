#!/bin/sh

# Usage: ./.update.sh [tag]

set -e

export TAG="${*:-main}"

case "${TAG:-}" in
*[[:space:]]*)
  printf 'Error: illegal whitespace in argument: "%s".\n' "${TAG:?}" >&2
  exit 1
  ;;
*) ;;
esac

# shellcheck disable=SC2016
find . -name 'go.mod' \
  -exec grep -Fq 'github.com/arl/statsviz' {} \; \
  -exec sh -xc \
  'set -e \
     && cd "${1%/*}" \
     && go get -u github.com/arl/statsviz@"${TAG:?}" \
     && go mod tidy' \
  _ {} \;

# golog v0.1.12 is the last version compatible with Iris v12!
# XXX: Remove this if upgrading the example to Iris v14 (or later).
(
  set -x \
    && cd iris \
    && go get github.com/kataras/golog@v0.1.12 \
    && go mod tidy
)

##############################################################################
# Local Variables:
# mode: shell
# indent-tabs-mode: nil
# sh-basic-offset: 2
# tab-width: 2
# fill-column: 78
# eval: (add-hook 'before-save-hook 'untabify nil t)
# eval: (setq-local display-fill-column-indicator-column 78)
# eval: (display-fill-column-indicator-mode 1)
# End:
##############################################################################
# vim: set ft=sh expandtab tabstop=2 cc=78 :
##############################################################################
