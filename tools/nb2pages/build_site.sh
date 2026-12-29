#!/bin/sh
# Build one course's lecture site into a folder, ready to copy to the server. GitHub Actions runs this
# (.github/workflows/lecture-site.yml in each lecture repo) after every push to main.
#     sh tools/nb2pages/build_site.sh cs1|dma REPO_FOLDER OUTPUT_FOLDER
set -e
SITE=$1; REPO=$2; OUT=$3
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
mkdir -p "$OUT"
( cd "$REPO" && python3 "$HERE/nb2pages.py" notebooks "$OUT" --course "$COURSE" --assistants "$WHO" --subtitle "$SUBTITLE" --see-also "$ALSO" )
rm -f "$WHO"
# The data files the pages load (only those, not the notebooks)
grep -o -h -r -E '\.\./\.\./notebooks/[^"]+' "$OUT" | sed 's#^\.\./\.\./notebooks/##' | sort -u > "$OUT/../data-files.txt"
mkdir -p "$OUT/notebooks"
rsync -a --files-from="$OUT/../data-files.txt" "$REPO/notebooks/" "$OUT/notebooks/"
echo "$SITE: $(ls -d "$OUT"/lecture-* | wc -l) lectures, $(wc -l < "$OUT/../data-files.txt") data files"
