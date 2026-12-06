#!/bin/sh
# Renders DokuWiki markup with a real, stock DokuWiki (official Docker image)
# and prints the XHTML. Used to create and refresh the golden test files.
# Usage: test/golden/render.sh < page.txt > page.html
#   or:  test/golden/render.sh --all   (regenerates test/golden/cases/*.html)
set -e
IMAGE="${DOKUWIKI_IMAGE:-dokuwiki/dokuwiki:stable}"
DIR="$(cd "$(dirname "$0")" && pwd)"

render() {
    docker run --rm -i --entrypoint sh "$IMAGE" -c '
        /dokuwiki-storagesetup.sh >/dev/null 2>&1 || true
        cd /var/www/html && php bin/render.php 2>/dev/null'
}

if [ "$1" = "--all" ]; then
    for txt in "$DIR"/cases/*.txt; do
        render < "$txt" > "${txt%.txt}.html"
        echo "rendered $(basename "$txt")"
    done
else
    render
fi
