"""The data behind a slide, for its "Browse the database" panel (browse.js).

Used in two places. When the site is built, snapshot() runs the earlier code a slide depends on and
saves what the slide starts from. In the browser, the runner (runner.js) calls before() and after()
around each Run, so the panel can show what the code did to the data.

A source is one database or file: {"name", "kind", "tables" or "text"}. Kinds: sqlite, mongo, table (a
CSV file), text, graph.
"""
import csv
import filecmp
import io
import json
import os
import re
import sqlite3
import time

MAX_ROWS = 1000      # per table; the panel says how many there are in all
MAX_TEXT = 200_000   # characters of a text file
MAX_LINES = 300      # of a CSV file as plain text
MAX_CELL = 400       # characters in one cell
SLOW = 1.5           # seconds; in the browser, a view that takes longer isn't shown


def cell(v):
    if isinstance(v, bytes):
        return "(%d bytes)" % len(v)
    if isinstance(v, float) and v != v:
        return None
    if v is None or isinstance(v, (int, float)):
        return v
    v = str(v)
    return v if len(v) <= MAX_CELL else v[:MAX_CELL] + "…"


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def sqlite_tables(conn):
    """Every table and view that this connection sees."""
    factory, conn.row_factory = conn.row_factory, None
    out = []
    try:
        found = conn.execute("select name, type from sqlite_master where type in ('table', 'view') and name not like 'sqlite\\_%' escape '\\' "
                             "union all select name, type from sqlite_temp_master where type in ('table', 'view') and name not like 'sqlite\\_%' escape '\\'").fetchall()
        for name, kind in sorted(found, key=lambda t: t[1] == "view"):
            try:
                conn.execute(f"pragma table_info({quoted(name)})")
            except sqlite3.Error:   # a view that doesn't work, such as one in northwind.db
                continue
            links = {r[3].lower(): r[2] + (f"({r[4]})" if r[4] else "") for r in conn.execute(f"pragma foreign_key_list({quoted(name)})")}
            t = {"name": name, "columns": [dict({"name": c[1], "type": c[2]}, **({"key": 1} if c[5] else {}),
                                                **({"to": links[c[1].lower()]} if c[1].lower() in links else {}))
                                           for c in conn.execute(f"pragma table_info({quoted(name)})")]}
            if kind == "view":
                t["view"] = 1
            stop = time.time() + SLOW
            conn.set_progress_handler(lambda: time.time() > stop, 20000)
            try:
                t["rows"] = [[cell(v) for v in r] for r in conn.execute(f"select * from {quoted(name)} limit {MAX_ROWS}")]
                t["total"] = len(t["rows"])
                if len(t["rows"]) == MAX_ROWS:
                    t["total"] = conn.execute(f"select count(*) from {quoted(name)}").fetchone()[0]
            except sqlite3.Error as e:
                t.setdefault("rows", [])
                t["total"] = None
                if not t["rows"]:
                    t["note"] = "This view takes a while to work out, so it isn't shown here." if "interrupt" in str(e) else str(e)
            finally:
                conn.set_progress_handler(None, 0)
            out.append(t)
    finally:
        conn.row_factory = factory
    return out


def database_file(conn):
    """The file a connection has open, "" for one in memory, None if it has been closed."""
    try:
        return next((r[2] or "" for r in conn.execute("pragma database_list") if r[1] == "main"), "")
    except sqlite3.Error:
        return None


def plain(v):
    """A MongoDB document as JSON can hold it. The _id values are different in every run, so they are left short."""
    if isinstance(v, dict):
        return {str(k): plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [plain(x) for x in v]
    if type(v).__name__ == "ObjectId":
        return "ObjectId(…)"
    return v if v is None or isinstance(v, (bool, int, float)) else str(v)


def mongo_sources(ns):
    out, seen = [], set()
    for v in list(ns.values()):
        if type(v).__name__ == "Database" and hasattr(v, "client"):
            v = v.client
        if type(v).__name__ != "MongoClient" or id(v) in seen:
            continue
        seen.add(id(v))
        for d in sorted(v.list_database_names()):
            tables = []
            for c in sorted(v[d].list_collection_names()):
                docs = [plain(x) for x in v[d][c].find().limit(MAX_ROWS)]
                tables.append({"name": c, "docs": docs, "total": v[d][c].count_documents({})})
            if any(t["total"] for t in tables):
                out.append({"name": d, "kind": "mongo", "tables": tables})
    return out


# ---- in the browser: what a Run did -------------------------------------------------
_files, _changes, _mongo = {}, {}, []


def _db_files():
    return {f: (os.stat(f).st_size, os.stat(f).st_mtime_ns) for f in os.listdir(".") if re.search(r"\.(db|sqlite3?)$", f)}


def before(ns):
    """The earlier code has run, and the slide's own code is next."""
    global _files, _changes, _mongo
    _mongo = mongo_sources(ns)
    _files = _db_files()
    _changes = {id(v): v.total_changes for v in ns.values() if isinstance(v, sqlite3.Connection)}


def _only_copied(f):
    """A new file that is still the same as one that was there before."""
    return f not in _files and any(os.path.isfile(g) and filecmp.cmp(f, g, shallow=False) for g in _files)


def after(ns):
    """JSON: the databases that this run changed or made, or "" if it only read them."""
    out, done = [], set()
    now = {f: t for f, t in _db_files().items() if t != _files.get(f) and not _only_copied(f)}
    for v in list(ns.values()):
        if not isinstance(v, sqlite3.Connection):
            continue
        path = database_file(v)
        name = os.path.basename(path or "")
        if path is None or (name and name in done) or not (name in now or v.total_changes > _changes.get(id(v), 0)):
            continue
        done.add(name)
        out.append({"name": name or "in memory", "kind": "sqlite", "tables": sqlite_tables(v)})
    for f in sorted(now):
        if f not in done:
            conn = sqlite3.connect(f)
            out.append({"name": f, "kind": "sqlite", "tables": sqlite_tables(conn)})
            conn.close()
    mongo = mongo_sources(ns)
    if mongo != _mongo:
        out += mongo or [{"name": "test", "kind": "mongo", "tables": []}]
    return json.dumps(out, ensure_ascii=False, allow_nan=False) if out else ""


# ---- when the site is built: what a slide starts from ---------------------------------
COPY = re.compile(r"""copy(?:file)?\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']""")
MAKES = re.compile(r"\bcreate\s+(?:temp\w*\s+)?(?:table|view)|\.to_sql\(|\.insert_(?:one|many)\(", re.I)
DB = re.compile(r"""["']([\w./-]+\.(?:db|sqlite3?))["']""")


def file_source(path, name):
    ext = name.rsplit(".", 1)[-1].lower()
    if ext in ("csv", "tsv"):
        with open(path, encoding="utf-8-sig", errors="replace", newline="") as fh:
            lines = fh.read().splitlines()
            rows = [r for r in csv.reader(lines, delimiter="\t" if ext == "tsv" else ",") if r]
        head, rows = rows[0], rows[1:]
        n = max([len(head)] + [len(r) for r in rows[:MAX_ROWS]])
        head += [""] * (n - len(head))
        raw = "\n".join(lines[:MAX_LINES] + ([f"… ({len(lines) - MAX_LINES:,} more lines)"] if len(lines) > MAX_LINES else []))
        return {"name": name, "kind": "table", "raw": raw, "tables": [{"name": name, "columns": [{"name": h} for h in head], "total": len(rows),
                                                           "rows": [[cell(v) for v in r] + [""] * (n - len(r)) for r in rows[:MAX_ROWS]]}]}
    if ext == "dta":
        import pandas as pd
        df = pd.read_stata(path)
        rows = json.loads(df.head(MAX_ROWS).to_json(orient="values"))
        return {"name": name, "kind": "table", "tables": [{"name": name, "columns": [{"name": str(c)} for c in df.columns], "total": len(df), "rows": rows}]}
    if ext in ("txt", "json", "xml"):
        with open(path, encoding="utf-8", errors="replace") as fh:
            text = fh.read(MAX_TEXT + 1)
        return {"name": name, "kind": "text", "text": text[:MAX_TEXT] + ("\n…" if len(text) > MAX_TEXT else "")}
    return None


def _quietly(code, ns):
    import contextlib
    code = re.sub(r"(?m)^(\s*)[%!].*$", r"\1pass", code)
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        try:
            exec(compile(code, "<slide>", "exec"), ns)
        except Exception:   # some slides show an error on purpose
            pass


def _sql(script, conn):
    buf = ""
    for line in script.splitlines(True):
        buf += line
        if sqlite3.complete_statement(buf):
            try:
                conn.execute(buf).fetchall()
            except sqlite3.Error:
                pass
            buf = ""


def snapshot(run, nb_dir):
    """What a slide's code works on: {"when": "before" or "after" its own code, "sources": [...]}, or None.

    run is what page_html() gives the page (code, setup, files, and prelude and conn for SQL).
    """
    import random
    import shutil
    import tempfile
    own, setup = run["code"], [s["code"] for s in run["setup"]]
    everything = "\n".join(setup + [run.get("prelude") or "", own])
    data = [f["path"] for f in run["files"] if not DB.fullmatch('"%s"' % f["path"])]
    named = [f for f in data if re.search(r"""["']%s["']""" % re.escape(f), own)]
    uses_mongo = "pymongo" in everything
    sources, when = [], "before"
    global SLOW
    SLOW = 60            # nobody is waiting here, and the pages must come out the same on a slow computer
    if uses_mongo or "sqlite3" in everything:
        here, tmp = os.getcwd(), tempfile.mkdtemp()
        ns = {"__name__": "__main__", "display": lambda *a, **k: None}
        try:
            for f in run["files"]:
                os.makedirs(os.path.dirname(os.path.join(tmp, f["path"])), exist_ok=True)
                shutil.copy(os.path.join(nb_dir, f["path"]), os.path.join(tmp, f["path"]))
            os.chdir(tmp)
            random.seed(1)
            for code in setup + [run.get("prelude") or ""]:
                _quietly(code, ns)
            sources = _databases(run, ns, everything)
            if not any(t["total"] != 0 for s in sources for t in s["tables"]) or MAKES.search(own):
                # the slide itself makes the data, or some of it
                if run.get("lang") == "sql":
                    _sql(own, ns[run["conn"]])
                else:
                    _quietly(own, ns)
                later = _databases(run, ns, everything)
                if {(s["name"], t["name"]) for s in later for t in s["tables"]} - {(s["name"], t["name"]) for s in sources for t in s["tables"]}:
                    sources, when = later, "after"
                elif not any(t["total"] for s in sources for t in s["tables"]) and later:
                    sources, when = later, "after"
        finally:
            for v in ns.values():
                if isinstance(v, sqlite3.Connection):
                    v.close()
            os.chdir(here)
            shutil.rmtree(tmp, ignore_errors=True)
    for f in named if sources else named or data:
        s = file_source(os.path.join(nb_dir, f), f)
        if s:
            sources.append(s)
    return {"when": when, "sources": sources} if sources else None


def _databases(run, ns, everything):
    own = (run.get("prelude") or "") + "\n" + run["code"]
    original = {b: a for a, b in COPY.findall(everything)}   # a scratch copy goes by the name of the real database
    made_here = set(map(os.path.basename, DB.findall(own))) - {os.path.basename(b) for _, b in COPY.findall(own)}
    out, seen = [], set()

    def add(conn, file):
        name = os.path.basename(file)
        if name not in made_here:
            name = os.path.basename(original.get(name, name))
        if name in seen:
            return
        tables = sqlite_tables(conn)
        if tables:
            seen.add(name)
            out.append({"name": name or "in memory", "kind": "sqlite", "tables": tables})

    for k, v in list(ns.items()):
        if isinstance(v, sqlite3.Connection) and (k == run.get("conn") or re.search(r"\b%s\b" % re.escape(k), own)):
            path = database_file(v)
            if path is not None:
                add(v, path)
    for f in DB.findall(own):
        if os.path.isfile(f):
            conn = sqlite3.connect(f)
            add(conn, f)
            conn.close()
    return out + mongo_sources(ns)


def graph_source(answer):
    """The whole Neo4j graph (the saved answer to MATCH (n) RETURN n): the picture, and a table for each label."""
    r = answer["results"][0]
    name = {n["id"]: n["properties"].get("name") or n["properties"].get("title") for n in r["nodes"]}
    tables = []
    for label in sorted({n["labels"][0] for n in r["nodes"]}):
        nodes = [n["properties"] for n in r["nodes"] if n["labels"][0] == label]
        cols = list(dict.fromkeys(k for n in nodes for k in n))
        cols.sort(key=lambda c: c not in ("name", "title"))
        tables.append({"name": label, "columns": [{"name": c} for c in cols], "total": len(nodes), "rows": [[n.get(c) for c in cols] for n in nodes]})
    for kind in sorted({x["type"] for x in r["relationships"]}):
        rels = [x for x in r["relationships"] if x["type"] == kind]
        props = list(dict.fromkeys(k for x in rels for k in x["properties"]))
        tables.append({"name": kind, "columns": [{"name": "from"}, {"name": "to"}] + [{"name": p} for p in props], "total": len(rels),
                       "rows": [[name[x["from"]], name[x["to"]]] + [x["properties"].get(p) for p in props] for x in rels]})
    return {"name": "Neo4j", "kind": "graph", "tables": tables, "graph": {"nodes": r["nodes"], "relationships": r["relationships"]}}
