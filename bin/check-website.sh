#!/usr/bin/env bash
# Checks the static company website in website/ before it is deployed (CI, job "website"):
#   - no open placeholder ("{{OFFEN: ...}}") is left, so an unfinished text never goes live
#   - no inline script or style and nothing loaded from another host: the site's CSP forbids them
#     (scripts are allowed only as files from this host)
#   - every internal link and asset points to a file that exists
#   - style sheets and scripts are linked with the hash of their content (site.css?v=1a2b3c4d).
#     Browsers keep these files for an hour; the changed address makes them load a new version at
#     once, together with the page. After changing one, run: bin/check-website.sh --fix
set -euo pipefail
cd "$(dirname "$0")/../website"
fail=0
version() { sha256sum "$1" | cut -c1-8; }

if [ "${1:-}" = "--fix" ]; then
    for file in assets/*.css assets/*.js; do
        find . -name '*.html' -exec sed -i -E "s#\"/${file//./\\.}(\?v=[0-9a-f]*)?\"#\"/$file?v=$(version "$file")\"#g" {} +
    done
fi

err() { echo "website: $*" >&2; fail=1; }

if grep -rn '{{OFFEN' --include='*.html' --include='*.css' --include='*.svg' . ; then
    err "open placeholders left (see above)"
fi
# Scripts only as files from this host (<script src="/..." defer></script>), never inline.
if grep -rniE '<script|<style|[[:space:]]style=|[[:space:]]on[a-z]+=' --include='*.html' . \
        | grep -vE '<script src="/[^"]*" defer></script>' ; then
    err "inline script or style found (see above)"
fi
# Links to other sites are fine (the visitor leaves the page); loading anything from them is not.
# <link rel="alternate"> only names the other language's page; the browser loads nothing from it.
if grep -rnoE '(src|srcset)="(https?:)?//[^"]*"|<link[^>]*href="(https?:)?//[^"]*"' --include='*.html' . | grep -v 'rel="alternate"' ; then
    err "resource from another host found (see above); only files from this host may be loaded"
fi

# Internal links: every src, srcset or href="/..." must name an existing file ("/x/" means x/index.html).
while IFS=: read -r file target; do
    target="${target#*=\"}"; target="${target%\"}"; target="${target%%#*}"; target="${target%%\?*}"
    path=".$target"
    case "$target" in */) path="${path}index.html" ;; esac
    [ -e "$path" ] || err "$file links to $target, which does not exist"
done < <(grep -roE '(src|srcset|href)="/[^"]*"' --include='*.html' . || true)

while IFS=: read -r file target; do
    target="${target#*=\"/}"; target="${target%\"}"; asset="${target%%\?*}"
    [ -e "$asset" ] || continue # reported above
    [ "$target" = "$asset?v=$(version "$asset")" ] || err "$file links to /$target without its current version; run bin/check-website.sh --fix"
done < <(grep -roE '(src|href)="/assets/[^"]*\.(css|js)(\?[^"]*)?"' --include='*.html' . || true)

exit "$fail"
