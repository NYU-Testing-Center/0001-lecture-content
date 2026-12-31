#!/bin/sh
# Build one course's lecture site in REPO_FOLDER/web, ready to copy to the server. GitHub Actions runs this
# (.github/workflows/lecture-site.yml in each lecture repo) after every push to main.
#     sh tools/nb2pages/build_site.sh cs1|dma REPO_FOLDER
set -e
SITE=$1; REPO=$(cd "$2" && pwd)
OUT=$REPO/web   # beside notebooks/: the pages point to their data files with ../../notebooks/
HERE=$(cd "$(dirname "$0")" && pwd)
CS1="CS 1 — Introduction to Computer Programming with AI Assistance"
DMA="CS 0479 — Data Management and Analysis"
SUBTITLE="NYU Courant · Spring 2027"   # change each semester
case $SITE in
  cs1) COURSE=$CS1; ALSO="$DMA=https://dma.mattzeidenberg.com/" ;;
  dma) COURSE=$DMA; ALSO="$CS1=https://cs1.mattzeidenberg.com/" ;;
  *) echo "cs1 or dma?" >&2; exit 1 ;;
esac
# A stand-in: this repository is public, so the server fills in the course assistants and their addresses
WHO=$(mktemp)
echo '{"": [{"name": "Course assistants", "email": "filled-in-by-the-server"}]}' > "$WHO"
# browse.py runs the database slides to see what data they start from
[ -z "$GITHUB_ACTIONS" ] || pip install --quiet pandas==2.2.3 pytz packaging
mkdir -p "$OUT"
( cd "$REPO" && python3 "$HERE/nb2pages.py" notebooks web --course "$COURSE" --assistants "$WHO" --subtitle "$SUBTITLE" --see-also "$ALSO" )
rm -f "$WHO"
# The data files the pages load (only those, not the notebooks)
LIST=$(mktemp)
grep -o -h -r -E '\.\./\.\./notebooks/[^"]+' "$OUT" | sed 's#^\.\./\.\./notebooks/##' | sort -u > "$LIST"
[ -s "$LIST" ] || { echo "No data files found: something is wrong with the pages." >&2; exit 1; }
mkdir -p "$OUT/notebooks"
rsync -a --files-from="$LIST" "$REPO/notebooks/" "$OUT/notebooks/"
echo "$SITE: $(ls -d "$OUT"/lecture-* | wc -l) lectures, $(wc -l < "$LIST") data files"
rm -f "$LIST"
