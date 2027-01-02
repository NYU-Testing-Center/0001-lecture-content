#!/usr/bin/env python3
"""Convert lecture notebooks into sequences of web pages, one code chunk per page.

Each page shows the notebook's explanatory text followed by at most one code
cell, in an editable Monaco editor with a Run button. Python runs in the browser
with Pyodide, in a web worker so Stop can end a runaway loop; input() works
through a small service worker (or, where there is none, by replaying the run).
Pages are plain static HTML. Everything they load comes from the site itself: Monaco,
Pyodide and its packages (copied in by vendor.py, which downloads them on the first
build), the pictures, the data files and the datasets page. Serve them over http(s).

Usage:
    # every lecture-*.ipynb in a folder, plus a contents page:
    python3 tools/nb2pages/nb2pages.py notebooks web --course "CS 1: Introduction to Computer Programming with AI Assistance"
    # ...with a link on the contents page to another course's site (repeatable):
    python3 tools/nb2pages/nb2pages.py notebooks web --course "CS 1: ..." \
        --see-also "CS 0479 — Data Management and Analysis=https://dma.mattzeidenberg.com/"
    # one notebook:
    python3 tools/nb2pages/nb2pages.py notebooks/lecture-05-....ipynb web/lecture-05

Page breaks: a new page starts at every markdown cell marked as a slide, and
whenever a second code cell would land on the current page. Markdown cells
whose slideshow type is "skip" (the Colab badge), the deck's <style> cell and
the Colab-only setup cell (git clone / %cd) are left out.

Running a page in isolation: each Run starts from a fresh namespace and a fresh
folder. If the code uses names (variables, functions, imports) that an earlier
code cell defined, or a file an earlier cell created, the page also carries
those earlier cells and runs them first without showing their output. The
dependencies are worked out here, at build time, from the Python syntax tree.
Data files the code opens (movies.db, tips.csv, ...) are fetched from the
notebook folder, so the site must be served from a folder that contains both
the web output and the notebooks (e.g. the repository root).
"""
import datetime
import ast
import builtins
import hashlib
import html
import json
import multiprocessing
import os
import re
import shutil
import sys

import markdown

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import texmath  # noqa: E402
import vendor  # noqa: E402
import browse  # noqa: E402
from sqlview import to_sql  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
MONACO = f"../assets/vendor/{vendor.MONACO_DIR}/vs"

# Imports that cannot work in a browser, and what to tell the student instead.
UNSUPPORTED = {
    "neo4j": "This example talks to a Neo4j server, so it can't run in the browser. Run it in Colab or on your own computer.",
    "py2neo": "This example talks to a Neo4j server, so it can't run in the browser. Run it in Colab or on your own computer.",
    "ColabTurtlePlus": "This version of turtle only works inside Colab. Use \"from turtle import *\" here instead.",
    "ColabTurtle": "This version of turtle only works inside Colab. Use \"from turtle import *\" here instead.",
    "tkinter": "This example opens a desktop window, so it can't run in the browser.",
    "shelve": "shelve needs a database module (dbm) that the browser version of Python doesn't include. Run this example in Colab or on your own computer.",
    "dbm": "The browser version of Python doesn't include the dbm module. Run this example in Colab or on your own computer.",
}
NETWORK = re.compile(r"\burlopen\(|\brequests\.get\(")
NETWORK_NOTE = "This example downloads a web page, which code running in the browser isn't allowed to do. Run it in Colab or on your own computer."
DATA_EXT = r"csv|db|sqlite|sqlite3|txt|json|xml|dta|tsv|xlsx|xls|pkl|pickle|parquet|feather|npy|npz|py"
FILE_LIT = re.compile(r"""["']([\w./-]+\.(?:%s))["']""" % DATA_EXT)
# Slide text colors: clearly colored rather than near black, but still readable on
# white and on the callout boxes (at least 4.5:1), and ordered so that neighbors
# look different. Each lecture starts at a different one.
SLIDE_COLORS = [
    "#8a1fd1",  # violet
    "#00737d",  # teal
    "#c2183c",  # crimson
    "#1a5fd0",  # blue
    "#7a6200",  # gold
    "#157a33",  # green
    "#b0179a",  # magenta
    "#0a6ea3",  # sky blue
    "#b3400e",  # orange
    "#5145d6",  # indigo
    "#55720a",  # lime green
    "#96502a",  # brown
]
BUILTINS = set(dir(builtins)) | {"display", "__name__", "__file__", "get_ipython"}


def src(cell):
    s = cell.get("source", "")
    return "".join(s) if isinstance(s, list) else s


def slide_type(cell):
    return cell.get("metadata", {}).get("slideshow", {}).get("slide_type")


def is_colab_setup(code):
    return "google.colab" in code and ("git clone" in code or "%cd" in code)


def heading_of(md):
    m = re.search(r"^#{1,3}\s+(.+)$", md, re.M)
    if m:
        return m.group(1).strip()
    # Callout boxes: use the bold title line inside the HTML, if any.
    m = re.search(r"font-weight:800;color:#241c2c;[^>]*>\s*([^<]+?)\s*<", md)
    return html.unescape(m.group(1)) if m else None


# ---- pictures and datasets ------------------------------------------------------

# The notebooks use full GitHub addresses, so that they also work in Colab. On the site,
# the pictures and the datasets page are the site's own copies (copy_assets).
IMAGE_URL = re.compile(r"https://raw\.githubusercontent\.com/[\w.-]+/[\w.-]+/[\w.-]+/notebooks/images/([\w.-]+)")
DATASETS_URL = re.compile(r"https://[\w-]+\.github\.io/[\w.-]+/datasets/")


def localize(text, nb_dir):
    """Point pictures and dataset links at the site. Pages are one folder below its root."""
    def image(m):
        if not os.path.isfile(os.path.join(nb_dir, "images", m.group(1))):
            sys.exit(f"nb2pages: {m.group(0)} isn't in {os.path.join(nb_dir, 'images')}")
        return "../assets/images/" + m.group(1)
    text = IMAGE_URL.sub(image, text)
    if os.path.isdir(os.path.join(nb_dir, "..", "datasets")):
        text = DATASETS_URL.sub("../datasets/", text)
    return text


def localize_cells(cells, nb_dir):
    for c in cells:
        if c["cell_type"] == "markdown":
            c["source"] = localize(src(c), nb_dir)


# ---- splitting a notebook into pages -------------------------------------------

def build_pages(cells):
    pages = []
    cur = {"md": [], "code": None, "cells": []}   # cells: their places in the notebook, for the page editor

    def flush():
        nonlocal cur
        if cur["md"] or cur["code"] is not None:
            pages.append(cur)
        cur = {"md": [], "code": None, "cells": []}

    for k, c in enumerate(cells):
        text = src(c)
        if c["cell_type"] == "markdown":
            if slide_type(c) == "skip" or text.lstrip().startswith("<style"):
                continue
            if slide_type(c) == "slide" or cur["code"] is not None:
                flush()
            cur["md"].append(text)
            cur["cells"].append(k)
        elif c["cell_type"] == "code":
            if not text.strip() or is_colab_setup(text):
                continue
            if cur["code"] is not None:
                flush()
            cur["code"] = text.rstrip("\n")
            cur["cells"].append(k)
    flush()

    last = None
    for p in pages:
        h = heading_of("\n".join(p["md"]))
        if h:
            last = h
            p["title"], p["cont"] = h, False
        else:
            p["title"], p["cont"] = (last or "Code"), True
    return pages


# ---- when each slide starts -------------------------------------------------------

# Minutes, fitted to how long the Fall 2026 classes took per lecture (DMA and CS 1 class log).
# They are averages, so a single slide can easily be off by a few minutes.
# On January 1, 2027, the slides got more explanation and fewer pages, with the same content to teach. MIN_PER_100_WORDS
# went from 2.87 to 2.38, which keeps the total for all of the lectures the same in both courses.
MIN_PER_SLIDE = 0.87
MIN_PER_100_WORDS = 2.38
MIN_PER_EXERCISE = 7.5   # when the slide doesn't say how long the exercise takes
EXERCISE_LINK = re.compile(r"/assessment/\d+#(\d+)")
EXERCISE_ROW = re.compile(r"^\|.*/assessment/\d+#(\d+).*\|\s*(\d+)\s*\|\s*$", re.M)


def slide_minutes(pages):
    """Estimated length of each page, in minutes.

    An exercise page takes the time it states ("*3 minutes*"). A table that lists exercises
    takes the sum of its Minutes column, without the exercises that have a page of their own.
    A page marked "*Read this on your own*" takes no class time.
    """
    texts = ["\n".join(p["md"]) for p in pages]
    rows = [dict(EXERCISE_ROW.findall(t)) for t in texts]
    listed = {k: int(m) for row in rows for k, m in row.items()}
    own_page = {k for t, row in zip(texts, rows) if not row for k in EXERCISE_LINK.findall(t)}
    minutes = []
    reading = False  # reading for home, and the slides that continue it
    for page, text, row in zip(pages, texts, rows):
        here = set(EXERCISE_LINK.findall(text))
        stated = re.search(r"^(?:\*\*Required\*\* · )?\*(\d+) minutes?\*\s*$", text, re.M)
        planned = re.search(r'data-minutes="(\d+)"', text)  # a review question: the time isn't shown on the slide
        marked = bool(re.search(r"^\*Read this on your own\*\s*$", text, re.M))
        # a label on a titled slide covers the slides that continue it; on one of those, only that slide
        reading = reading if page.get("cont", False) else marked
        if marked or reading or re.search(r"^## Image Credits\s*$", text, re.M):
            minutes.append(0)  # students do it on their own
        elif planned:
            minutes.append(int(planned.group(1)))
        elif row:
            minutes.append(1 + sum(int(m) for k, m in row.items() if k not in own_page))
        elif stated and (here or "data-exercise=" in text or "syllabus" in text):
            minutes.append(int(stated.group(1)))
        elif here:
            minutes.append(sum(listed.get(k, MIN_PER_EXERCISE) for k in here))
        else:
            # A long block of data to scroll through isn't read word by word.
            text = re.sub(r"```.*?```", lambda m: "" if m.group(0).count("\n") > 40 else m.group(0), text, flags=re.S)
            words = len(re.sub(r"<[^>]+>|https?://\S+|[|#*`:-]+", " ", text).split())
            minutes.append(MIN_PER_SLIDE + MIN_PER_100_WORDS * words / 100)
    return minutes


def clock(minutes):
    """67.2 -> '1 hr 7 min'"""
    h, m = divmod(round(minutes), 60)
    return " ".join(x for x in (f"{h} hr" if h else "", f"{m} min" if m or not h else "") if x)


# ---- what each code chunk needs ---------------------------------------------------

def strip_magics(code):
    """IPython magics and shell lines aren't Python; blank them for parsing (same as the runner)."""
    return "\n".join(re.sub(r"^(\s*)[%!].*$", r"\1pass", line) for line in code.split("\n"))


def root_name(node):
    while isinstance(node, (ast.Attribute, ast.Subscript)):
        node = node.value
    return node.id if isinstance(node, ast.Name) else None


def analyze(code):
    """Names the chunk defines, mutates and uses, plus imports and file names it mentions."""
    info = {"stores": set(), "mutates": set(), "loads": set(), "imports": set(),
            "files": set(FILE_LIT.findall(code)), "import_only": {}}
    try:
        tree = ast.parse(strip_magics(code))
    except SyntaxError:
        info["free"] = set()
        return info  # deliberate error demos: run as-is, no dependencies
    for n in ast.walk(tree):
        if isinstance(n, ast.Name):
            (info["stores"] if isinstance(n.ctx, (ast.Store, ast.Del)) else info["loads"]).add(n.id)
        elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            info["stores"].add(n.name)
        elif isinstance(n, ast.arg):
            info["stores"].add(n.arg)
        elif isinstance(n, ast.ExceptHandler) and n.name:
            info["stores"].add(n.name)
        elif isinstance(n, ast.Import):
            for a in n.names:
                info["stores"].add((a.asname or a.name).split(".")[0])
                info["imports"].add(a.name.split(".")[0])
        elif isinstance(n, ast.ImportFrom):
            if n.module:
                info["imports"].add(n.module.split(".")[0])
            for a in n.names:
                info["stores"].add(a.asname or a.name)
        elif isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            targets = n.targets if isinstance(n, ast.Assign) else [n.target]
            for t in targets:
                if isinstance(t, (ast.Attribute, ast.Subscript)):
                    r = root_name(t)
                    if r:
                        info["mutates"].add(r)
                        info["loads"].add(r)
                if isinstance(n, ast.AugAssign) and isinstance(t, ast.Name):
                    info["loads"].add(t.id)
        elif isinstance(n, ast.Expr) and isinstance(n.value, ast.Call) and isinstance(n.value.func, ast.Attribute):
            # x.append(...), df.drop(..., inplace=True), model.fit(...): may change x
            r = root_name(n.value.func.value)
            if r:
                info["mutates"].add(r)
    # Names bound only by a top-level import ("import pandas as pd"): a later cell that
    # needs pd just needs that line, not the whole cell.
    other = set()
    for stmt in tree.body:
        if isinstance(stmt, (ast.Import, ast.ImportFrom)):
            continue
        for n in ast.walk(stmt):
            if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
                other.add(n.id)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                other.add(n.name)
    for stmt in tree.body:
        if isinstance(stmt, (ast.Import, ast.ImportFrom)):
            line = ast.get_source_segment(code, stmt)
            for a in stmt.names:
                nm = a.asname or (a.name.split(".")[0] if isinstance(stmt, ast.Import) else a.name)
                if nm not in other and "*" not in nm:
                    info["import_only"][nm] = line
    # A name the chunk never assigns must come from an earlier cell. So must one it assigns
    # only after using it, as in `df = df.dropna()` at the top level.
    free = info["loads"] - info["stores"]
    defined = set()
    for stmt in tree.body:
        if isinstance(stmt, (ast.Assign, ast.AugAssign, ast.AnnAssign, ast.Expr)) and getattr(stmt, "value", None) is not None:
            val_loads = {n.id for n in ast.walk(stmt.value) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
            val_stores = {n.id for n in ast.walk(stmt.value) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
            val_stores |= {a.arg for n in ast.walk(stmt.value) if isinstance(n, ast.Lambda) for a in n.args.args}
            free |= val_loads - val_stores - defined
            if isinstance(stmt, ast.AugAssign) and isinstance(stmt.target, ast.Name) and stmt.target.id not in defined:
                free.add(stmt.target.id)
        for n in ast.walk(stmt):
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                defined.add(n.id)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                defined.add(n.name)
            elif isinstance(n, (ast.Import, ast.ImportFrom)):
                defined.update((a.asname or a.name).split(".")[0] for a in n.names)
    info["free"] = free - BUILTINS
    return info


def creates_fresh(code, f):
    """Does this code delete/overwrite file f before using it (so it needs no earlier state)?"""
    q = re.escape(f)
    return bool(re.search(r"os\.remove\(\s*[\"']%s|copyfile?\([^)]*,\s*[\"']%s|open\(\s*[\"']%s[\"']\s*,\s*[\"']w" % (q, q, q), code))


def dependencies(chunks, nb_dir):
    """For each chunk index, the sorted list of earlier chunk indices it needs run first."""
    infos = [analyze(c) for c in chunks]
    shipped = lambda f: os.path.isfile(os.path.join(nb_dir, f))
    direct, imports = [], []
    for i, inf in enumerate(infos):
        need, imp = set(), []
        for name in sorted(inf["free"]):
            j = next((k for k in range(i - 1, -1, -1) if name in infos[k]["stores"]), None)
            if j is None:
                continue
            if name in infos[j]["import_only"] and not any(name in infos[k]["mutates"] for k in range(j + 1, i)):
                imp.append(infos[j]["import_only"][name])
                continue
            need.add(j)
            need.update(k for k in range(j + 1, i) if name in infos[k]["mutates"])
        for f in inf["files"]:
            # A file that isn't in the notebook folder was made by an earlier cell (a scratch
            # database, a CSV it wrote, ...): rebuild it from the last cell that touched it,
            # unless this cell starts the file over itself.
            if shipped(f) or creates_fresh(chunks[i], f):
                continue
            k = next((k for k in range(i - 1, -1, -1) if f in infos[k]["files"]), None)
            if k is not None:
                need.add(k)
        direct.append(need)
        imports.append(imp)
    closed = []
    for i in range(len(chunks)):
        seen, stack = set(), list(direct[i])
        while stack:
            k = stack.pop()
            if k not in seen:
                seen.add(k)
                stack.extend(direct[k])
        closed.append(sorted(seen))
    # import lines needed by the chunk or by any cell it runs first, in order, no repeats
    lines = []
    for i in range(len(chunks)):
        acc = []
        for k in closed[i] + [i]:
            for line in imports[k]:
                if line not in acc:
                    acc.append(line)
        lines.append(acc)
    return infos, closed, lines


# ---- HTML -----------------------------------------------------------------------

LIST_ITEM = re.compile(r"^( *)(?:[-*+]|1\.) +\S")


def loosen_lists(md):
    """Start lists the way Jupyter does. Python-Markdown needs a blank line before a list that
    follows a line of text, and 4 spaces (not 2) to nest one; otherwise the dashes show up as text."""
    out, fenced, in_list, by_two = [], False, False, False
    for line in md.split("\n"):
        if line.lstrip().startswith("```"):
            fenced = not fenced
        item = None if fenced else LIST_ITEM.match(line)
        if item:
            depth = len(item.group(1))
            if depth == 0 or not in_list:
                by_two = False
            if in_list and (2 <= depth < 4 or by_two):   # this list nests by 2 spaces: use 4 per level
                by_two = True
                line = "    " * (depth // 2) + line.lstrip()
            elif not in_list and depth < 4 and out and out[-1].strip() and not out[-1].lstrip().startswith("<"):
                out.append("")
            in_list = True
        elif not line.strip() or not line.startswith(" "):
            # a blank line or a new unindented line can still belong to the list; a heading or text after a blank ends it
            if line.strip() and (not out or not out[-1].strip() or line.startswith("#")):
                in_list = bool(re.match(r"\d+\. ", line))
        out.append(line)
    return "\n".join(out)


def render_md(md):
    return markdown.markdown(loosen_lists(texmath.render(md)), extensions=["fenced_code", "tables", "sane_lists"])


def human_size(n):
    return f"{n / 1e6:.0f} MB" if n >= 1e6 else f"{max(n / 1e3, 1):.0f} KB"


def plural(n, word):
    return f"{n:,} {word}{'' if n == 1 else 's'}"


DATASET_IDS = {}   # file name -> its id on the course's datasets page, which opens a dataset at datasets/#ID
IDE_DATABASES = set()   # the course's databases that the instructor's database IDE has: those on its datasets page


def dataset_catalog(nb_dir):
    """What the course's datasets page lists. Empty for a course without one."""
    page = os.path.join(nb_dir, "..", "datasets", "index.html")
    if not os.path.isfile(page):
        return []
    text = open(page, encoding="utf-8").read()
    start = text.index("window.CATALOG = ") + len("window.CATALOG = ")
    return json.JSONDecoder().raw_decode(text[start:])[0]


def datasets_html(p):
    """Links to the datasets page for the data files that a slide uses: those its own code opens, its text names
    or its browsing panel shows; if there are none, those that the earlier code it builds on opens."""
    run = p.get("run") or {}
    text = "\n".join(p["md"])
    code = "\n".join(str(run.get(k) or "") for k in ("code", "python", "prelude", "db"))
    browsed = [s["name"] for s in (p.get("browse") or {}).get("sources", [])]
    found = [n for n in DATASET_IDS if re.search(r"(?<![\w-])" + re.escape(n) + r"(?![\w-])", code + "\n" + text) or n in browsed]
    found = found or [n for n in DATASET_IDS if n in {os.path.basename(f["path"]) for f in run.get("files", [])}]
    links = {DATASET_IDS[n]: n for n in found if f'datasets/#{DATASET_IDS[n]}' not in text}   # the slide may have its own link
    if not links:
        return ""
    return ('<p class="datasets">' + ("Dataset" if len(links) == 1 else "Datasets") + " to explore or download: "
            + ", ".join(f'<a href="../datasets/#{i}" target="datasets">{html.escape(n)}</a>' for i, n in links.items()) + "</p>")


def browse_html(b):
    """The closed "Browse the database" panel. browse.js fills it in when it is opened."""
    if not b:
        return ""
    sources = b["sources"]
    kinds = {s["kind"] for s in sources}
    names = ", ".join(f'<code>{html.escape(s["name"])}</code>' for s in sources if s["name"] != "in memory" and s["kind"] not in ("mongo", "graph"))
    tables = [t for s in sources for t in s.get("tables", [])]
    if kinds == {"graph"}:
        label, size = "Browse the graph", f'{plural(len(sources[0]["graph"]["nodes"]), "node")}, {plural(len(sources[0]["graph"]["relationships"]), "relationship")}'
    elif kinds == {"mongo"}:
        label, size = "Browse the collections", ", ".join(f'{html.escape(t["name"])}: {plural(t["total"], "document")}' for t in tables)
    elif "sqlite" in kinds or "mongo" in kinds:
        label = "Browse the database" if len(sources) == 1 else "Browse the data"
        size = f'{html.escape(tables[0]["name"])}: {plural(tables[0]["total"], "row")}' if len(tables) == 1 and tables[0]["total"] is not None else plural(len(tables), "table")
    else:
        label = "Browse the file" if len(sources) == 1 else "Browse the files"
        size = plural(tables[0]["total"], "row") if len(sources) == 1 and tables else ""
    name = html.escape(sources[0]["name"]) if len(sources) == 1 else ""
    return (f'<details class="browse" data-src="../assets/browse/{b["file"]}" data-name="{name}"><summary>{label} {names} '
            f'<span>{f"({size})" if size else ""}</span></summary><div class="browse-body"></div></details>')


def ide_html(p):
    """For a slide that uses SQLite: a place for the instructor's link to the database IDE (ide.js). Empty for everyone else."""
    run = p.get("run") or {}
    text = "\n".join(p["md"])
    code = "\n".join(str(run.get(k) or "") for k in ("code", "python", "prelude", "db"))
    setup = "\n".join(x["code"] for x in run.get("setup", []))
    browsed = [s["name"] for s in (p.get("browse") or {}).get("sources", []) if s["kind"] == "sqlite"]
    if not (browsed or run.get("lang") == "sql" or re.search(r"sqlite3|\.db\b", code + setup) or re.search(r"\bSELECT\b|[\w-]\.db\b", text)
            or p.get("sqlite_lecture") and "SQLite" in text):
        return ""
    for where in (code, text, "\n".join(browsed), setup):
        names = [f for f in dict.fromkeys(re.findall(r"[\w-]+\.db\b", where)) if f in IDE_DATABASES]
        if names:
            break
    return f'<p class="ide" data-db="{html.escape(",".join(names))}" hidden></p>'


def find_neighbors(source, files):
    """Fill NEIGHBORS: for each lecture, the (slug, title) before and after it. Readings are a series of their own."""
    for kind in ("lecture", "reading"):
        series = sorted((int(m.group(1)), f) for f in files for m in [re.match(kind + r"-(\d+)", f)] if m)
        items = [(re.match(kind + r"-\d+", f).group(0), lecture_title_for(os.path.join(source, f))) for _, f in series]
        for k, (slug, _) in enumerate(items):
            NEIGHBORS[slug] = (items[k - 1] if k else None, items[k + 1] if k + 1 < len(items) else None)


def neighbor_link(other, word, css, left="", right=""):
    """A button to the first slide of the lecture before or after this one, with its title as the tooltip."""
    slug, title = other
    what = "lecture" if slug.startswith("lecture") else "AI lecture" if title.startswith("AI ") else "reading"
    return f'<a class="{css}" href="../{slug}/page-01.html" title="{html.escape(title)}">{left}{word} {what}{right}</a>'


def page_html(i, n, p, lecture_title, slug, meetings=""):
    prev_link = f"page-{i-1:02d}.html" if i > 1 else "index.html"
    next_link = f"page-{i+1:02d}.html" if i < n else "index.html"
    body = "\n".join(render_md(m) for m in p["md"])
    cont = f'<div class="cont">{html.escape(p["title"])} (continued)</div>' if p["cont"] and not p["md"] else ""
    code_block = ""
    if p["code"] is not None:
        run = p["run"]
        lines = run["code"].count("\n") + 1
        is_sql = run.get("lang") == "sql"
        payload = json.dumps(run).replace("</", "<\\/")
        notes = []
        if run.get("unsupported"):
            notes.append(f'<div class="note warn">{html.escape(run["unsupported"])}</div>')
        else:
            if [x for x in run["setup"] if x["page"] != i]:
                pages_used = sorted({s["page"] for s in run["setup"]} - {i})
                links = ", ".join(f'<a href="page-{k:02d}.html">{k}</a>' for k in pages_used)
                word = "page" if len(pages_used) == 1 else "pages"
                notes.append(f'<div class="note">Run also runs the earlier code this example builds on ({word} {links}) first.</div>')
            big = [f for f in run["files"] if f["size"] >= 2_000_000]
            if big:
                names = ", ".join(f'{html.escape(f["path"])} ({human_size(f["size"])})' for f in big)
                notes.append(f'<div class="note">The first run downloads {names}.</div>')
        run_btn = ("" if run.get("unsupported") else
                   '<button type="button" id="run" class="run" title="Run this code (Shift+Enter)" disabled>&#9654; Run</button>\n'
                   '    <button type="button" id="stop" class="stop" hidden>&#9632; Stop</button>\n'
                   '    <span id="status" class="status"></span>')
        code_block = f"""
<section class="code">
  <div class="code-bar">
    <span class="lang">{"SQL" if is_sql else "Python"}</span>{f'<span class="db" title="The database this SQL runs against">{html.escape(os.path.basename(run["db"]))}</span>' if is_sql else ""}
    {run_btn}
    <span class="spacer"></span>
    <label class="keys" title="Editing keys">Keys
      <select id="keymode"><option value="standard">Standard</option><option value="vim">Vim</option><option value="emacs">Emacs</option></select>
    </label>
    <button type="button" id="copy">Copy to clipboard</button>
    <button type="button" id="reset" title="Undo your edits and restore the original code">Reset</button>
  </div>
  <div id="editor" style="height:{min(max(lines, 4), 28) * 27 + 24}px"></div>
  <div id="keystatus" class="keystatus" aria-live="polite"></div>
  {"".join(notes)}
</section>
<div id="output" class="output" hidden>
  <div class="term-bar" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="term-title">Terminal &mdash; python3 main.py</span></div>
  <div id="out" class="out"></div>
</div>
<script type="application/json" id="original">{payload}</script>"""
    before, after = NEIGHBORS.get(slug, (None, None))
    back = f'<a class="btn" href="{prev_link}">&larr; {"Previous" if i > 1 else "Contents"}</a>'
    on = f'<a class="btn primary" href="{next_link}">{"Next" if i < n else "Contents"} &rarr;</a>'
    if i == 1 and before:
        back = ('<span class="pair">' + neighbor_link(before, "Previous", "btn", left="&larr; ")
                + '<a class="btn" href="index.html">Contents</a></span>')
    if i == n and after:
        on = ('<span class="pair"><a class="btn" href="index.html">Contents</a>'
              + neighbor_link(after, "Next", "btn primary", right=" &rarr;") + "</span>")
    nav_html = f"<nav>\n  {back}\n  {on}\n</nav>"
    lecture_no = int((re.search(r"\d+", slug) or [0])[0])
    color = SLIDE_COLORS[(i - 1 + 5 * lecture_no) % len(SLIDE_COLORS)]
    ide = ide_html(p) if IDE_DATABASES else ""
    nav_top = nav_html.replace("<nav>", '<nav class="top">', 1)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(p["title"])} · {html.escape(lecture_title)}</title>
<link rel="stylesheet" href="../assets/pages.css">
<script>if (window.frameElement && frameElement.id === "full-screen") document.documentElement.className = "full";</script>
</head>
<body class="slide" style="--slide: {color}" data-page="{slug}/{i}" data-prev="{prev_link}" data-next="{next_link}">
<header>
  <a class="up" href="../index.html" title="All lectures">&#8962;</a>
  <a class="home" href="index.html">{html.escape(lecture_title)}</a>
  <span class="start" title="Estimated time from the start of the lecture">&asymp; {clock(p["start"])} in</span>
  <span class="count">{i} / {n}</span>
</header>
{nav_top}
<main>
{meetings if i == 1 else ""}{cont}
<article class="text">
{body}
</article>
{browse_html(p.get("browse"))}
{datasets_html(p)}
{ide}
{code_block}
</main>
{nav_html}
<script>window.MONACO_BASE = "{MONACO}";</script>
<script src="{MONACO}/loader.js"></script>
<script src="../assets/turtle.js"></script>
<script src="../assets/pages.js"></script>
<script src="../assets/account.js" defer></script>
<script src="../assets/search.js" defer></script>
<script src="../assets/edit.js" defer></script>
<script src="../assets/solutions.js" defer></script>
{'<script src="../assets/ide.js" defer></script>' if ide else ''}
{'<script src="../assets/browse.js" defer></script>' if p.get("browse") else ''}
<script src="../assets/chat.js" defer></script>
{'<script src="../assets/graph.js" defer></script>' if 'class="language-cypher"' in body or 'data-neo4j=' in body else ''}
</body>
</html>
"""


def meetings_html(sections, n=None):
    """When and where each section meets. With a lecture number, also the date it has that lecture."""
    rows = []
    for sec in sections:
        date = sec["lectures"].get(str(n), [None])[0] if n else None
        when = (f'{day(date)}, {sec["time"]}' if date else f'{sec["days"]}, {sec["time"]}')
        name = f'<b>{html.escape(sec["name"])}:</b> ' if sec["name"] else ""
        rows.append(f'<li>{name}{when}, {html.escape(sec["place"])}</li>')
    return f'<ul class="meetings">{"".join(rows)}</ul>\n' if rows else ""


def lecture_index_html(pages, lecture_title, meetings="", n_exercises=0):
    items = "\n".join(
        f'<li><a href="page-{i:02d}.html">{html.escape(p["title"])}'
        f'{" <span class=muted>(continued)</span>" if p["cont"] else ""}</a>'
        f'{" <span class=tag>code</span>" if p["code"] is not None else ""}'
        f' <span class=at>{clock(p["start"])}</span></li>'
        for i, p in enumerate(pages, 1)
    )
    start = '<p><a class="btn primary" href="page-01.html">Start &rarr;</a></p>' if pages else ""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(lecture_title)}</title>
<link rel="stylesheet" href="../assets/pages.css">
</head>
<body data-next="page-01.html" data-prev="../index.html">
<main class="toc">
<p class="muted"><a href="../index.html">&larr; All lectures</a></p>
<h1>{html.escape(lecture_title)}</h1>
{meetings}{start}
<p class="muted times">The time next to each slide is a rough estimate of when it starts, counted from the start of the lecture.{" This lecture has " + exercise_count(n_exercises) + "." if n_exercises else ""}</p>
<ol>
{items}
</ol>
</main>
<script src="../assets/pages.js"></script>
<script src="../assets/account.js" defer></script>
<script src="../assets/search.js" defer></script>
<script src="../assets/edit.js" defer></script>
</body>
</html>
"""


# Course assistants (--assistants FILE.json: {"Section 2": [{"name", "email"}, ...]}). The file is kept
# out of the repository, so their addresses are only on the built pages.
ASSISTANTS = {}


def assistants_html(css="assistants"):
    if not ASSISTANTS:
        return ""
    groups = []
    for group, people in ASSISTANTS.items():
        names = ", ".join(f'{html.escape(p["name"])} (<a href="mailto:{html.escape(p["email"])}">{html.escape(p["email"])}</a>)'
                          for p in people)
        groups.append(f"<li>{f'<b>{html.escape(group)}:</b> ' if group else ''}{names}</li>")
    return f'<ul class="{css}">{"".join(groups)}</ul>'


def modules_html(modules):
    """The video modules, with a link to each video, and when each one's quiz is due (for the syllabus)."""
    rows = "".join(
        f'<tr><td><a href="{html.escape(m["videos_url"])}">Module {m["n"]}: {html.escape(m["title"])}</a></td>'
        f'<td>{"<br>".join(f"""<a href="{html.escape(u)}">{html.escape(t)}</a>""" for t, u in m["videos"])}</td>'
        f'<td><a href="{html.escape(m["quiz_url"])}">Quiz {m["n"]}</a><br>{day(m["due"])}</td></tr>\n' for m in modules["list"])
    return f'<table>\n<thead><tr><th>Module</th><th>Videos</th><th>Quiz due</th></tr></thead>\n<tbody>\n{rows}</tbody>\n</table>'


def single_page_html(cells, title, schedule=None):
    """A whole notebook on one page, with links to its sections at the top (the syllabus)."""
    text = "\n\n".join(src(c) for c in cells if c["cell_type"] == "markdown" and slide_type(c) != "skip")
    if ASSISTANTS:   # the notebook has a stand-in line, marked with a comment
        text = re.sub(r"<!-- course-assistants -->.*", lambda _: "The course assistants are:\n\n" + assistants_html(), text)
    if (schedule or {}).get("modules"):
        text = re.sub(r"<!-- modules -->.*", lambda _: modules_html(schedule["modules"]), text)
    md = markdown.Markdown(extensions=["fenced_code", "tables", "sane_lists", "toc"])
    body = md.convert(loosen_lists(text))
    links = "\n".join(f'<li><a href="#{t["id"]}">{t["name"]}</a></li>' for t in md.toc_tokens)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<link rel="stylesheet" href="../assets/pages.css">
</head>
<body>
<main class="toc single">
<p class="muted"><a href="../index.html">&larr; All lectures</a></p>
<h1>{html.escape(title)}</h1>
<ul class="sections">
{links}
</ul>
<article class="text">
{body}
</article>
</main>
<script src="../assets/account.js" defer></script>
<script src="../assets/search.js" defer></script>
<script src="../assets/edit.js" defer></script>
</body>
</html>
"""


def date_range(span):
    """['2027-03-29', '2027-04-02'] -> 'Mar 29–Apr 2'"""
    a, b = map(datetime.date.fromisoformat, span)
    return f"{a:%b} {a.day}" if a == b else f"{a:%b} {a.day}–{b.day}" if a.month == b.month else f"{a:%b} {a.day}–{b:%b} {b.day}"


def day(iso):
    d = datetime.date.fromisoformat(iso)
    return f"{d:%a}, {d:%b} {d.day}"


EXERCISES = {}  # lecture folder -> how many exercises it has
NEIGHBORS = {}   # "lecture-02": the (slug, title) of the lecture before it and after it, or None (see find_neighbors)
SLIDES_END = {}  # lecture folder -> minutes from the start to the end of its last slide that isn't an exercise


def exercise_count(n):
    return f"{n} required lecture exercise{'' if n == 1 else 's'}"


def timeline_html(lectures, schedule, readings=None):
    """Everything in the course, in order of date: lectures, homework, quizzes, retakes and key dates.

    lectures: (slug, title, pages, minutes). readings: slug -> number of the lecture it goes after.
    """
    readings = readings or {}
    rows = []  # (date, order within the day, kind, html for the date, html for the item)

    def lecture_item(slug, title, n_pages, minutes):
        slides_end = SLIDES_END.get(slug) if schedule.get("show_slides_end") and slug.startswith("lecture-") else None
        return (f'<a href="{slug}/index.html">{html.escape(title)}</a>'
                + (f' <span class="muted">{clock(minutes)}'
                   + (f" &middot; lecture material ends at {clock(slides_end)}" if slides_end and clock(slides_end) != clock(minutes) else "")
                   + (f" &middot; {exercise_count(EXERCISES[slug])}" if EXERCISES.get(slug) else "") + "</span>" if minutes else ""))

    undated, last = [], None
    for slug, title, n_pages, minutes in lectures:
        item = lecture_item(slug, title, n_pages, minutes)
        if slug in readings or slug in ("syllabus", "review", "project"):
            continue
        n = str(int(slug.split("-")[1]))
        days = [(sec["lectures"][n][0], sec["name"]) for sec in schedule.get("sections", []) if n in sec["lectures"]]
        if not days:
            undated.append(f'<li class="lecture"><span class="when">&nbsp;</span><span>{item}</span></li>')
            continue
        when = "<br>".join(f"{day(d)}" + (f' <span class="sec">{html.escape(name)}</span>' if name else "") for d, name in sorted(days))
        rows.append((min(days)[0], 1, "lecture", when, item))
        for rslug, after in readings.items():
            if after == int(n):
                x = next(l for l in lectures if l[0] == rslug)
                own = schedule.get("readings", {}).get(rslug)  # when it isn't on the day of the lecture
                rows.append((own or min(days)[0], 2, "reading", day(own) if own else "", lecture_item(*x)))
    for w in schedule.get("work", []):
        rows.append((w["homework_due"], 5, "hw", day(w["homework_due"]), f'<b>Homework {w["n"]} due:</b> {html.escape(w["topic"])}'))
        if w["quiz"]:
            rows.append((w["quiz"][0], 0, "quiz", date_range(w["quiz"]), f'<b>Quiz {w["n"]}:</b> {html.escape(w["topic"])}'))
        if w["retake"]:
            rows.append((w["retake"][0], 0.5, "retake", date_range(w["retake"]), f'Quiz {w["n"]} retake'))
    for m in schedule.get("modules", {}).get("list", []):
        rows.append((m["due"], 4, "module", day(m["due"]),
                     f'<b>Module {m["n"]} quiz due:</b> {html.escape(m["title"])} <span class="links"><a href="{html.escape(m["videos_url"])}">Videos</a>'
                     f' · <a href="{html.escape(m["quiz_url"])}">Quiz on Brightspace</a></span>'))
    for start, end, text, *page in schedule.get("key_dates", []):  # page: the slides for that day, such as "review"
        x = next((l for l in lectures if page and l[0] == page[0]), None)
        item = lecture_item(x[0], text, x[2], x[3]) if x else html.escape(text)
        rows.append((start, 3, "key", day(start) if not end else date_range([start, end]), item))
    rows.sort(key=lambda r: (r[0], r[1]))
    out, week = list(undated), None
    number = 0  # weeks of class; spring break isn't counted
    breaks = {datetime.date.fromisoformat(k[0]) for k in schedule.get("key_dates", []) if k[2].startswith("Spring break")}
    first = datetime.date.fromisoformat(rows[0][0]) if rows else None
    for d, _, kind, when, item in rows:
        date = datetime.date.fromisoformat(d)
        monday = date - datetime.timedelta(days=date.weekday())
        if monday != week:
            week = monday
            sunday = monday + datetime.timedelta(days=6)
            if monday in breaks:
                label = "Spring break"
            else:
                number += 1
                label = f"Week {number}"
            out.append(f'<li class="week">{label}: {date_range([monday.isoformat(), sunday.isoformat()])}</li>')
        out.append(f'<li class="{kind}"><span class="when">{when}</span><span>{item}</span></li>')
    return "\n".join(out)


def course_index_html(course, lectures, see_also=(), subtitle="", schedule=None, readings=None, datasets=False):
    schedule = schedule or {}
    who = {k: html.escape(v) for k, v in schedule.get("instructor", {}).items()}
    contact = (f'<p class="contact"><b>{who["name"]}</b> &nbsp;·&nbsp; <a href="mailto:{who["email"]}">{who["email"]}</a>'
               f' &nbsp;·&nbsp; Office: {who["office"]}</p>\n' if who else "")
    contact = meetings_html(schedule.get("sections", [])) + contact
    if ASSISTANTS:
        contact += f'<div class="contact"><b>Course assistants</b>{assistants_html()}</div>\n'
    note = ('<p class="muted times">All dates are tentative. Homework is due on Sundays. You take quizzes, retakes and the final exam in the testing '
            'center, at a time you book in PrairieTest. Each quiz covers the homework with the same number. The time next to each lecture '
            'is a rough estimate that includes the required lecture exercises. We may not finish all of them in class: do the rest on your own that week.'
            + (" Where a second time is shown, the lecture material ends then, and the rest are exercises."
               if schedule.get("show_slides_end") else "")
            + (" " + html.escape(schedule["note"]) if schedule.get("note") else "")
            + (" Watch each module's videos before you take its quiz on Brightspace. Module quizzes are due on Tuesdays at 11:59 PM."
               if schedule.get("modules") else "") + '</p>\n' if schedule else "")
    top = []
    if any(l[0] == "syllabus" for l in lectures):
        top.append('<a class="btn primary" href="syllabus/index.html">Syllabus</a>')
    if any(l[0] == "project" for l in lectures):
        top.append('<a class="btn" href="project/index.html">Vibe coding project</a>')
    if schedule.get("modules"):
        top.append(f'<a class="btn" href="{html.escape(schedule["modules"]["all_videos"])}">Module videos</a>')
    if datasets:
        top.append('<a class="btn" href="datasets/">Datasets</a>')
    top_html = f'<p class="top-links">{" ".join(top)}</p>\n' if top else ""
    subtitle_html = f'<p class="subtitle">{html.escape(subtitle)}</p>\n' if subtitle else ""
    links = " · ".join(f'<a href="{html.escape(url)}">{html.escape(label)} &rarr;</a>' for label, url in see_also)
    see_also_html = f'<p class="see-also">Also: {links}</p>\n' if links else ""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(course)}</title>
<link rel="stylesheet" href="assets/pages.css">
</head>
<body>
<main class="toc">
<h1>{html.escape(course)}</h1>
{subtitle_html}{contact}{top_html}<p class="muted">Lecture notes with code you can edit and run in your browser.</p>
{note}<ul class="timeline">
{timeline_html(lectures, schedule, readings)}
</ul>
{see_also_html}</main>
<script src="assets/account.js" defer></script>
<script src="assets/search.js" defer></script>
<script src="assets/edit.js" defer></script>
</body>
</html>
"""


# ---- building ---------------------------------------------------------------------

def schedule_for(folder):
    """schedule.json, next to the notebooks folder: when the class meets, and everything that is due."""
    path = os.path.join(os.path.dirname(os.path.abspath(folder)), "schedule.json")
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}


def manifest_for(folder):
    path = os.path.join(folder, "manifest.json")
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else []


def lecture_title_for(nb_path):
    base = os.path.splitext(os.path.basename(nb_path))[0]
    num = re.match(r"lecture-(\d+)-(.*)", base)
    title = (f"Lecture {int(num.group(1))}: " + num.group(2).replace("-", " ").capitalize()) if num else base
    for entry in manifest_for(os.path.dirname(os.path.abspath(nb_path))):
        if entry.get("file") == os.path.basename(nb_path):
            title = entry["title"] if entry["number"] is None else f"Lecture {entry['number']}: {entry['title']}"
    return title


def add_browsing(pages, nb_dir, folder, lecture):
    """Give each page that uses a database or a data file a panel to browse it in (browse.py)."""
    todo = {k: p["run"] for k, p in enumerate(pages) if p["code"] is not None and
            (p["run"]["files"] or re.search(r"sqlite3|pymongo", json.dumps([p["run"]["setup"], p["run"]["code"], p["run"].get("prelude")])))}
    found = {}
    if any("pymongo" in json.dumps(r["setup"]) + r["code"] for r in todo.values()):
        vendor.use_mongomock()
    if todo:
        import pandas  # noqa: F401  once here, not in every worker
        with multiprocessing.get_context("fork").Pool() as pool:
            found = dict(zip(todo, pool.starmap(browse.snapshot, [(r, nb_dir) for r in todo.values()], chunksize=1)))
    saved = os.path.join(nb_dir, "neo4j-saved.json")
    graph = None
    last = None
    for k, p in enumerate(pages):
        text = "\n".join(p["md"])
        b = found.get(k)
        if k in todo and not b:
            print(f"  {lecture} page {k + 1}: nothing to browse")
        if p["code"] is None:
            # A slide with no code: the data file it names, or for SQL, the database of the slide before
            names = [f for f in dict.fromkeys(re.findall(r"[\w-]+\.(?:db|csv)\b", text)) if os.path.isfile(os.path.join(nb_dir, f))]
            sources = []
            for f in names:
                if f.endswith(".db"):
                    b = browse.snapshot({"code": f'import sqlite3\nconn = sqlite3.connect("{f}")', "setup": [], "files": [{"path": f}]}, nb_dir)
                    sources += b["sources"] if b else []
                else:
                    sources.append(browse.file_source(os.path.join(nb_dir, f), f))
            b = {"when": "before", "sources": sources} if sources else last if re.search(r"\bSELECT\b", text) else None
            if "```cypher" in text or 'data-exercise="' in text and "Cypher" in text:
                if "CREATE (" not in text and os.path.isfile(saved):   # those slides make their own graph
                    graph = graph or {"when": "before", "sources": [browse.graph_source(json.load(open(saved, encoding="utf-8"))["MATCH (n) RETURN n"])]}
                    b = graph
        elif b:
            last = dict(b, when="before") if any(s["kind"] == "sqlite" for s in b["sources"]) else None
        if b and all("text" not in x and all(t["total"] == 0 for t in x.get("tables", [])) for x in b["sources"]):
            print(f"  {lecture} page {k + 1}: no rows to browse")
            b = None
        if b:
            data = json.dumps(b, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            name = hashlib.sha256(data.encode()).hexdigest()[:16] + ".json"
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, name), "w", encoding="utf-8") as fh:
                fh.write(data)
            p["browse"] = dict(b, file=name)


def build_lecture(nb_path, out_dir):
    nb = json.load(open(nb_path, encoding="utf-8"))
    cells = nb["cells"]
    localize_cells(cells, os.path.dirname(os.path.abspath(nb_path)))
    if nb["metadata"].get("nb2pages", {}).get("single_page"):
        title = lecture_title_for(nb_path)
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as fh:
            fh.write(single_page_html(cells, title, schedule_for(os.path.dirname(os.path.abspath(nb_path)))))
        return title, {"pages": 1, "minutes": 0, "code": 0, "sql": 0, "with_setup": 0, "unsupported": 0}
    nb_dir = os.path.dirname(os.path.abspath(nb_path))

    schedule = schedule_for(nb_dir)
    lecture = re.match(r"lecture-0*(\d+)", os.path.basename(nb_path))
    meetings = meetings_html(schedule.get("sections", []), lecture.group(1)) if lecture else ""

    pages = build_pages(cells)
    elapsed = slides_end = 0
    for p, m in zip(pages, slide_minutes(pages)):
        p["start"] = elapsed
        elapsed += m
        if "data-exercise=" not in "\n".join(p["md"]):
            slides_end = elapsed
    n_exercises = sum(len(set(re.findall(r'data-exercise="([^"]+)"', "\n".join(p["md"])))) for p in pages)
    code_pages = [k for k, p in enumerate(pages) if p["code"] is not None]
    chunks = [pages[k]["code"] for k in code_pages]
    infos, deps, import_lines = dependencies(chunks, nb_dir)
    rel_nb = os.path.relpath(nb_dir, os.path.abspath(out_dir))

    def files_for(idx_list):
        out, seen = [], set()
        for k in idx_list:
            for f in sorted(infos[k]["files"]):
                full = os.path.join(nb_dir, f)
                if f not in seen and os.path.isfile(full):
                    seen.add(f)
                    out.append({"path": f, "url": (rel_nb + "/" + f).replace(os.sep, "/"),
                                "size": os.path.getsize(full)})
        return out

    CONNECT = re.compile(r"""(\w+)\s*=\s*sqlite3\.connect\(\s*["']([^"']+)["']""")
    conns = {}  # connection variables opened so far in the notebook -> database file
    for ci, k in enumerate(code_pages):
        sql = to_sql(chunks[ci], {c: d for c, d in conns.items() if any(
            re.search(r"\b%s\s*=\s*sqlite3" % c, chunks[j]) for j in deps[ci])})
        conns.update(dict(CONNECT.findall(chunks[ci])))
        imports = set().union(*(infos[j]["imports"] for j in deps[ci] + [ci]), analyze("\n".join(import_lines[ci]))["imports"])
        bad = next((UNSUPPORTED[x] for x in sorted(imports) if x in UNSUPPORTED), None)
        if not bad and NETWORK.search(chunks[ci]):
            bad = NETWORK_NOTE
        pages[k]["run"] = {
            "code": chunks[ci],
            "setup": ([{"page": code_pages[ci] + 1, "code": "\n".join(import_lines[ci])}] if import_lines[ci] else [])
                     + [{"page": code_pages[j] + 1, "code": chunks[j]} for j in deps[ci]],
            "files": files_for(deps[ci] + [ci]),
            "unsupported": bad,
        }
        if sql and not bad:
            # Only plumbing around SQL: show and run the SQL itself.
            pages[k]["run"].update({"lang": "sql", "code": sql["sql"], "python": chunks[ci],
                                    "prelude": sql["prelude"], "conn": sql["conn"], "db": sql["db"]})
            # Show the real database, not the scratch copy the notebook makes of it.
            orig = re.search(r"""copy(?:file)?\(\s*["']([^"']+)["']\s*,\s*["']%s["']""" % re.escape(sql["db"]),
                            sql["prelude"] + "\n" + "\n".join(chunks[j] for j in deps[ci]))
            if orig:
                pages[k]["run"]["db"] = orig.group(1)

    for d in dataset_catalog(nb_dir):
        DATASET_IDS.update({n: d["id"] for n in [d["name"]] + d["aliases"]})
        if d["kind"] == "sqlite":
            IDE_DATABASES.add(d["name"])
    if sum(1 for p in pages if (p.get("run") or {}).get("lang") == "sql") > 1:   # a lecture about SQLite
        for p in pages:
            p["sqlite_lecture"] = True
    add_browsing(pages, nb_dir, os.path.join(out_dir, "..", "assets", "browse"), os.path.basename(nb_path))

    title = lecture_title_for(nb_path)
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if re.match(r"page-\d+\.html$", f):
            os.remove(os.path.join(out_dir, f))
    slug = os.path.basename(os.path.normpath(out_dir))
    for i, p in enumerate(pages, 1):
        with open(os.path.join(out_dir, f"page-{i:02d}.html"), "w", encoding="utf-8") as fh:
            fh.write(page_html(i, len(pages), p, title, slug, meetings))
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as fh:
        fh.write(lecture_index_html(pages, title, meetings, 0 if slug == "review" else n_exercises))

    n_cells = sum(1 for c in cells if c["cell_type"] == "code" and src(c).strip() and not is_colab_setup(src(c)))
    assert len(code_pages) == n_cells, "every code cell should land on exactly one page"
    stats = {
        "pages": len(pages), "minutes": elapsed, "slides_end": slides_end, "exercises": n_exercises, "code": len(code_pages),
        "with_setup": sum(1 for d in deps if d),
        "sql": sum(1 for k in code_pages if pages[k]["run"].get("lang") == "sql"),
        "unsupported": sum(1 for k in code_pages if pages[k]["run"]["unsupported"]),
    }
    return title, stats


def plain(fragment):
    """The words of a piece of HTML."""
    fragment = re.sub(r"(?s)<(script|style|annotation)\b.*?</\1>|<!--.*?-->|<a class=\"btn.*?</a>", " ", fragment)
    fragment = re.sub(r"</?(?:p|div|li|ul|ol|h\d|pre|table|t[rdh]|thead|tbody|br|blockquote|figure|section)\b[^>]*>", " ", fragment)
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", fragment)).split())


def write_search(out, lectures):
    """assets/search.json, for search.js: the text and code of every slide, read from the finished pages, so
    it has only what the pages themselves show (not the exercise solutions, which only the server has)."""
    slides = []
    for k, (slug, title, *_) in enumerate(lectures):
        folder = os.path.join(out, slug)
        names = sorted(f for f in os.listdir(folder) if re.match(r"page-\d+\.html$", f))
        for name in names:
            page = open(os.path.join(folder, name), encoding="utf-8").read()
            head = html.unescape(re.search(r"<title>(.*?)</title>", page, re.S).group(1))
            head = head[:-len(" · " + title)] if head.endswith(" · " + title) else head
            text = plain(re.search(r'<article class="text">(.*?)</article>', page, re.S).group(1))
            text = text[len(head):].strip() if text.startswith(head) else text
            code = re.search(r'<script type="application/json" id="original">(.*?)</script>', page, re.S)
            code = " ".join(json.loads(code.group(1))["code"].split()) if code else ""
            slides.append([f"{slug}/{name}", k, head, text, code])
        if not names:  # everything on one page (the syllabus): each section is a result
            page = open(os.path.join(folder, "index.html"), encoding="utf-8").read()
            body = re.search(r'<article class="text">(.*?)</article>', page, re.S).group(1)
            for sid, head, text in re.findall(r'(?s)<h[12] id="([^"]+)">(.*?)</h[12]>(.*?)(?=<h[12] id=|$)', body):
                text = re.sub(r'(?s)<ul class="assistants">.*?</ul>', " ", text)
                slides.append([f"{slug}/index.html#{sid}", k, plain(head), plain(text), ""])
    with open(os.path.join(out, "assets", "search.json"), "w", encoding="utf-8") as fh:
        json.dump({"lectures": [l[1] for l in lectures], "slides": slides}, fh, ensure_ascii=False, separators=(",", ":"))


def copy_assets(web_root, needs_cal_housing=False, source=""):
    assets = os.path.join(web_root, "assets")
    os.makedirs(assets, exist_ok=True)
    vendor.install(assets)
    # sklearn's fetch_california_housing() can't download inside a browser; the runner
    # gives it this copy instead (the file that function saves in ~/scikit_learn_data).
    if needs_cal_housing:
        os.makedirs(os.path.join(assets, "data"), exist_ok=True)
        shutil.copy(os.path.join(HERE, "cal_housing_py3.pkz"), os.path.join(assets, "data", "cal_housing_py3.pkz"))
    # The pictures, and the course's datasets page if it has one (see localize)
    folder = os.path.abspath(source if os.path.isdir(source) else os.path.dirname(source) or ".")
    for name, at in ((os.path.join(folder, "images"), os.path.join(assets, "images")),
                     (os.path.join(folder, "..", "datasets"), os.path.join(web_root, "datasets"))):
        if os.path.isdir(name):
            shutil.rmtree(at, ignore_errors=True)
            shutil.copytree(name, at, ignore=shutil.ignore_patterns(".*"))
    for name in ("pages.css", "pages.js", "runner.js", "account.js", "solutions.js", "graph.js", "browse.js", "browse.py", "ide.js", "chat.js", "edit.js", "search.js", "turtle.js", "turtle.py"):
        shutil.copy(os.path.join(HERE, name), os.path.join(assets, name))
    # Answers to the Cypher queries on the slides, shown while the Neo4j server is off (graph.js)
    answers = os.path.join(source if os.path.isdir(source) else os.path.dirname(source), "neo4j-saved.json")
    if os.path.exists(answers):
        shutil.copy(answers, os.path.join(assets, "neo4j-saved.json"))
    # The service worker must sit above the lecture folders so its scope covers them.
    shutil.copy(os.path.join(HERE, "nb2pages-sw.js"), os.path.join(web_root, "nb2pages-sw.js"))


def main():
    args = sys.argv[1:]
    course = "Lectures"
    if "--course" in args:
        i = args.index("--course")
        course = args[i + 1]
        del args[i:i + 2]
    if "--assistants" in args:
        i = args.index("--assistants")
        ASSISTANTS.update(json.load(open(args[i + 1], encoding="utf-8")))
        del args[i:i + 2]
    subtitle = ""
    if "--subtitle" in args:
        i = args.index("--subtitle")
        subtitle = args[i + 1]
        del args[i:i + 2]
    see_also = []
    while "--see-also" in args:
        i = args.index("--see-also")
        label, _, url = args[i + 1].rpartition("=")
        if not label or not url:
            sys.exit('--see-also needs "Label=URL"')
        see_also.append((label, url))
        del args[i:i + 2]
    if len(args) != 2:
        sys.exit(__doc__)
    source, out = args
    if os.path.isdir(source):
        lectures = []
        shutil.rmtree(os.path.join(out, "assets", "browse"), ignore_errors=True)
        find_neighbors(source, [f for f in os.listdir(source) if f.endswith(".ipynb")])
        for f in sorted(os.listdir(source)):
            if re.match(r"((lecture|reading)-\d+.*|syllabus|review|project)\.ipynb$", f):
                slug = re.match(r"(lecture|reading)-\d+|syllabus|review|project", f).group(0)
                title, st = build_lecture(os.path.join(source, f), os.path.join(out, slug))
                lectures.append((slug, title, st["pages"], st["minutes"]))
                SLIDES_END[slug] = st.get("slides_end")
                EXERCISES[slug] = 0 if slug == "review" else st.get("exercises", 0)
                print(f"{slug}: {st['pages']} pages, {st['code']} code, {st['sql']} as SQL"
                      f" ({st['with_setup']} reuse earlier code, {st['unsupported']} can't run in a browser)")
        schedule = schedule_for(source)
        readings = {re.match(r"reading-\d+", e["file"]).group(0): e["after"] for e in manifest_for(source) if e.get("after")}
        with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as fh:
            fh.write(course_index_html(course, lectures, see_also, subtitle, schedule, readings,
                                       datasets=os.path.isdir(os.path.join(source, "..", "datasets"))))
        wanted = {l[0] for l in lectures}
        for d in os.listdir(out):
            if re.fullmatch(r"(lecture|reading)-\d+", d) and d not in wanted:
                shutil.rmtree(os.path.join(out, d))  # a lecture that no longer exists
        nbs = [open(os.path.join(source, f), encoding="utf-8").read() for f in os.listdir(source) if f.endswith(".ipynb")]
        copy_assets(out, any("fetch_california_housing" in t for t in nbs), source=source)
        write_search(out, lectures)
    else:
        title, st = build_lecture(source, out)
        copy_assets(os.path.dirname(os.path.normpath(out)), "fetch_california_housing" in open(source, encoding="utf-8").read(), source=source)
        print(f"{title}: {st}")


if __name__ == "__main__":
    main()
