// Web worker that runs Python with Pyodide for the lecture pages.
//
// Messages in:  {type: "run", code, setup: [{page, code}], files: [{path, url}],
//                stdinUrl, answers, seed, skip, skipRich}
// Messages out: {type: "ready"} | {type: "status", text}
//               {type: "out", text} | {type: "html", html} | {type: "img", png}
//               {type: "input", id} | {type: "need-input"}
//               {type: "setup-error", page, error}
//               {type: "data", data}   what the run left in its databases, for browse.js (JSON; "" if it changed nothing)
//               {type: "done", ok, error?, ms}
//
// Every run starts clean: a new namespace, a new working folder holding fresh copies of
// the data files, and the random module seeded from the page (so a replay is identical).
// Earlier cells this code depends on ("setup") run first with their output hidden.
//
// input() has to block until the student types an answer. Two ways:
// 1. Service worker (preferred): a worker can block on a synchronous XHR; the page's
//    service worker (nb2pages-sw.js) holds that request open until the page sends the
//    answer, then returns it as the response body.
// 2. Replay (fallback, when no service worker is available, e.g. file:// pages): when
//    input() needs an answer we don't have yet, stop the run; the page asks the student,
//    then runs the program again from the top with all answers so far, skipping output
//    the student has already seen.
// Pyodide and the packages the slides use are part of the site (vendor.py puts them there).
const PYODIDE = new URL("vendor/pyodide-0.27.2/", self.location.href).href;
importScripts(PYODIDE + "pyodide.js");

let outBuf = "";
let flushTimer = null;
function flush() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (outBuf) { postMessage({ type: "out", text: outBuf }); outBuf = ""; }
}
function emit(text) {
  outBuf += text;
  if (outBuf.length > 4096) flush();
  else if (!flushTimer) flushTimer = setTimeout(flush, 30);
}

let stdinUrl = null;
let answers = [];      // replay mode: answers to feed to input(), in order
let needInput = false; // replay mode: input() ran out of answers
let skip = 0;          // replay mode: characters of output the student has already seen
let skipRich = 0;      // replay mode: tables/figures the student has already seen
let silent = false;    // running setup cells: hide their output
const decoder = new TextDecoder();

function emitProgram(text) {
  if (needInput || silent) return;
  if (skip > 0) {
    const n = Math.min(skip, text.length);
    skip -= n;
    text = text.slice(n);
  }
  if (text) emit(text);
}

// Called from Python for display() of tables and for figures.
self.nb2_html = (h) => {
  if (needInput || silent) return;
  if (skipRich > 0) { skipRich--; return; }
  flush();
  postMessage({ type: "html", html: String(h) });
};
self.nb2_img = (b64) => {
  if (needInput || silent) return;
  if (skipRich > 0) { skipRich--; return; }
  flush();
  postMessage({ type: "img", png: String(b64) });
};

// Steps of a turtle drawing, from turtle.py (a JSON list).
self.nb2_turtle = (steps) => {
  if (needInput) return;
  flush();
  postMessage({ type: "turtle", steps: String(steps) });
};

const HELPERS = `
import sys, os, io, re, base64, shutil, builtins, importlib.util
import js
from pyodide.code import eval_code_async, find_imports

def _nb2_clean(src):
    # IPython magics (%matplotlib inline, %pip ...) and shell lines (!ls) aren't Python.
    return re.sub(r"(?m)^(\\s*)[%!].*$", r"\\1pass", src)

def _nb2_display(*objs, **kw):
    for o in objs:
        sys.stdout.flush()
        h = getattr(o, "_repr_html_", None)
        if callable(h):
            try:
                html = h()
            except Exception:
                html = None
            if html:
                js.nb2_html(html)
                continue
        print(repr(o))
builtins.display = _nb2_display

def _nb2_figs():
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    for n in plt.get_fignums():
        buf = io.BytesIO()
        plt.figure(n).savefig(buf, format="png", bbox_inches="tight", dpi=100)
        js.nb2_img(base64.b64encode(buf.getvalue()).decode())
    plt.close("all")

_nb2_mpl_ready = False
def _nb2_prepare_mpl():
    global _nb2_mpl_ready
    if _nb2_mpl_ready or importlib.util.find_spec("matplotlib") is None:
        return
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.show = lambda *a, **k: _nb2_figs()
    _nb2_mpl_ready = True

# Let the turtle finish drawing before the program waits (sleep, input) or ends.
def _nb2_turtle_finish():
    m = sys.modules.get("turtle")
    if m is not None:
        m._finish()

def _nb2_prepare_turtle():
    import time
    if hasattr(time.sleep, "_nb2_original"):
        return
    def wrap(f):
        def g(*args, **kw):
            _nb2_turtle_finish()
            return f(*args, **kw)
        g._nb2_original = f
        return g
    time.sleep = wrap(time.sleep)
    builtins.input = wrap(builtins.input)

PIP_NAMES = {"sklearn": "scikit-learn", "bs4": "beautifulsoup4", "PIL": "pillow", "yaml": "pyyaml"}
def _nb2_missing(src):
    try:
        names = find_imports(_nb2_clean(src))
    except Exception:
        return []
    return sorted({n for n in names if n not in sys.modules and importlib.util.find_spec(n) is None})

_nb2_run_no = 0
def _nb2_fresh_dir():
    global _nb2_run_no
    home = "/home/pyodide"
    os.chdir(home)
    for d in os.listdir(home):
        if d.startswith("run"):
            shutil.rmtree(os.path.join(home, d), ignore_errors=True)
    _nb2_run_no += 1
    d = os.path.join(home, "run%d" % _nb2_run_no)
    os.makedirs(d)
    os.chdir(d)
    # Let a program import a module that it writes, and forget the modules of earlier runs
    if "" not in sys.path:
        sys.path.insert(0, "")
    for name, m in list(sys.modules.items()):
        if str(getattr(m, "__file__", None) or "").startswith(home + "/run"):
            del sys.modules[name]
    importlib.invalidate_caches()
    return d

# ---- SQL pages: run a script statement by statement, like the sqlite3 shell ----
import html as _nb2_h
MAX_ROWS = 1000

def _nb2_cell(v):
    if v is None:
        return '<td class="null">NULL</td>'
    if isinstance(v, (int, float)):
        return '<td>%s</td>' % _nb2_h.escape(repr(v) if isinstance(v, float) else str(v))
    if isinstance(v, bytes):
        return '<td class="null">(%d bytes)</td>' % len(v)
    return '<td class="txt">%s</td>' % _nb2_h.escape(str(v))

def _nb2_ms(seconds):
    ms = seconds * 1000
    return "less than 0.1 ms" if ms < 0.1 else "%.1f ms" % ms if ms < 100 else "%.0f ms" % ms

def _nb2_table(cur, clock, t0):
    cols = [d[0] for d in cur.description]
    rows = cur.fetchmany(MAX_ROWS + 1)
    more = len(rows) > MAX_ROWS
    rows = rows[:MAX_ROWS]
    if more:
        rest = sum(1 for _ in cur)
        total = MAX_ROWS + 1 + rest
    else:
        total = len(rows)
    took = clock() - t0
    head = "".join("<th>%s</th>" % _nb2_h.escape(str(c)) for c in cols)
    body = "".join("<tr>" + "".join(_nb2_cell(v) for v in r) + "</tr>" for r in rows)
    note = "%d row%s" % (total, "" if total == 1 else "s")
    if more:
        note += " (showing the first %d)" % MAX_ROWS
    note += " · " + _nb2_ms(took)
    return '<table class="sql"><thead><tr>%s</tr></thead><tbody>%s</tbody></table><p>%s</p>' % (head, body, note)

def _nb2_strip_comments(stmt):
    stmt = re.sub("/[*].*?[*]/", "", stmt, flags=re.S)
    return re.sub("--.*", "", stmt).strip()

def _nb2_sql(script, conn):
    import sqlite3
    from time import perf_counter as clock
    stmts, buf, line = [], "", 1
    for piece in re.findall("[^;]*;|[^;]+$", script):  # a ; in a string, comment or trigger doesn't end it
        buf += piece
        if sqlite3.complete_statement(buf):
            stmts.append((line, buf))
            line += buf.count("\\n")
            buf = ""
    if buf.strip():
        stmts.append((line, buf))
    # start each one at its first line of code, for the line number in an error
    for k, (start, stmt) in enumerate(stmts):
        code = re.sub("(?s:/[*].*?[*]/)|--.*", lambda m: "\\n" * m[0].count("\\n"), stmt)
        stmts[k] = (start + code[:len(code) - len(code.lstrip())].count("\\n"), stmt)
    errors = 0
    for start, stmt in stmts:
        if not _nb2_strip_comments(stmt).rstrip(";").strip():
            continue
        first = next((l for l in stmt.splitlines() if l.strip() and not l.strip().startswith("--")), "")
        t0 = clock()
        try:
            cur = conn.execute(stmt)
        except sqlite3.Error as e:
            errors += 1
            js.nb2_html('<div class="sqlerr">Error in the statement on line %d: %s<code>%s</code></div>'
                        % (start, _nb2_h.escape(str(e)), _nb2_h.escape(first.strip()[:120])))
            continue
        if cur.description:
            js.nb2_html(_nb2_table(cur, clock, t0))
        else:
            verb = _nb2_strip_comments(stmt).split(None, 1)[0].upper()
            if verb in ("INSERT", "UPDATE", "DELETE", "REPLACE") and cur.rowcount >= 0:
                msg = "%s: %d row%s changed" % (verb, cur.rowcount, "" if cur.rowcount == 1 else "s")
            else:
                msg = "%s: done" % " ".join(_nb2_strip_comments(stmt).split()[:3]).upper().rstrip(";")
            js.nb2_html('<div class="sqlok">%s</div>' % _nb2_h.escape(msg))
    conn.commit()
    return errors

async def _nb2_exec(src, ns, show_last):
    try:
        res = await eval_code_async(_nb2_clean(src), ns, return_mode="last_expr", filename="<exec>")
    finally:
        _nb2_turtle_finish()
    if show_last and res is not None:
        _nb2_display(res)
    _nb2_figs()
`;

let py = null;
let fileCache = new Map(); // url -> Uint8Array, so a dataset downloads once per page visit

const ready = loadPyodide({ indexURL: PYODIDE }).then(async (p) => {
  py = p;
  py.setStdout({ write: (buf) => { emitProgram(decoder.decode(buf, { stream: true })); return buf.length; } });
  py.setStderr({ write: (buf) => { emitProgram(decoder.decode(buf, { stream: true })); return buf.length; } });
  py.setStdin({
    stdin: () => {
      flush();
      if (silent) return "\n";
      if (!stdinUrl) {
        if (answers.length) return answers.shift() + "\n";
        needInput = true;
        throw new Error("waiting for input");
      }
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      postMessage({ type: "input", id });
      const xhr = new XMLHttpRequest();
      xhr.open("GET", stdinUrl + "?id=" + id, false); // blocks this worker until the student answers
      xhr.send(null);
      if (xhr.status !== 200) throw new Error("input() could not reach the page (status " + xhr.status + ").");
      return xhr.responseText + "\n";
    },
  });
  await py.runPythonAsync(HELPERS, { filename: "<nb2pages>" });
  postMessage({ type: "ready" });
  return py;
});

// Drop Pyodide's own frames from tracebacks so students see only their code.
function tidyError(msg) {
  // ... and those of our turtle module: its lines and the code shown under them
  msg = String(msg).replace(/^  File "\/home\/pyodide\/nb2lib\/.*\n(    .*\n)*/gm, "");
  const lines = String(msg).split("\n");
  const first = lines.findIndex((l) => l.includes('File "<exec>"'));
  if (lines[0].startsWith("Traceback") && first > 0) return [lines[0], ...lines.slice(first)].join("\n");
  return String(msg);
}

function status(text) { postMessage({ type: "status", text }); }

// Python's turtle module needs a desktop window. Ours (turtle.py) draws on the page.
async function ensureTurtle(allCode) {
  if (!/^\s*(from|import)\s[^#\n]*\bturtle\b/m.test(allCode)) return;
  const file = "/home/pyodide/nb2lib/turtle.py";
  if (!py.FS.analyzePath(file).exists) {
    const r = await fetch(new URL("turtle.py", self.location.href));
    if (!r.ok) throw new Error("Could not load the turtle module (" + r.status + ")");
    py.FS.mkdirTree("/home/pyodide/nb2lib");
    py.FS.writeFile(file, await r.text());
    py.runPython("import sys, importlib; sys.path.insert(0, '/home/pyodide/nb2lib'); importlib.invalidate_caches(); _nb2_prepare_turtle()");
  }
  // Every run starts with an empty screen.
  py.runPython("import sys; sys.modules.pop('turtle', None)");
}

async function ensurePackages(allCode) {
  await ensureTurtle(allCode);
  // Packages in the site's copy of Pyodide (numpy, pandas, matplotlib, scikit-learn, seaborn, ...)
  allCode = allCode.replace(/^(\s*)[%!].*$/gm, "$1pass");
  await py.loadPackagesFromImports(allCode, {
    messageCallback: (m) => { const x = /Loading (.+)/.exec(m); if (x) status("Loading " + x[1].split(",")[0] + "…"); },
    errorCallback: () => {},
  });
  // Packages a library needs only for some features, which the imports don't reveal.
  const implicit = [
    [/\.read_(xml|html)\(|\.to_xml\(/, "lxml"],                              // pandas XML/HTML
    [/as_frame\s*=\s*True|\.to_frame\(|pd\./, "pandas"],                     // sklearn's as_frame
    [/\.(plot|hist|boxplot)\(|\.plot\./, "matplotlib"],                       // pandas plotting
    [/method\s*=\s*["'](spearman|kendall)|interpolate\(\s*method/, "scipy"],  // pandas stats
    [/\.read_excel\(|\.to_excel\(/, "openpyxl"],
  ];
  for (const [re, pkg] of implicit) {
    if (re.test(allCode)) {
      status("Loading " + pkg + "…");
      await py.loadPackage(pkg, { errorCallback: () => {} });
    }
  }
  // seaborn's regplot(logistic=True) / lowess=True quietly need statsmodels.
  if (/\b(logistic|lowess|robust)\s*=\s*True/.test(allCode) && /seaborn|sns\./.test(allCode)) {
    status("Loading statsmodels…");
    await py.loadPackage("statsmodels", { errorCallback: () => {} });
    // seaborn decides whether statsmodels is available when it is first imported.
    py.runPython("import sys\nm = sys.modules.get('seaborn.regression')\nif m is not None: m._has_statsmodels = True\ndel m");
  }
  const missing = py.globals.get("_nb2_missing")(allCode).toJs();
  if (missing.length) {
    if (missing.includes("pymongo")) {
      status("Loading mongomock…");
      await py.loadPackage("mongomock", { errorCallback: () => {} });
    }
    // Anything else was added by a student: try PyPI. No slide needs this.
    const others = missing.filter((n) => n !== "pymongo");
    if (others.length) await py.loadPackage("micropip");
    const micropip = others.length ? py.pyimport("micropip") : null;
    const names = py.runPython("PIP_NAMES");
    for (const name of others) {
      status("Installing " + name + "…");
      try { await micropip.install(names.get(name) || name); } catch (e) { /* the import error will explain */ }
    }
    // A MongoDB server can't run in a browser. mongomock keeps a small one in memory instead.
    if (missing.includes("pymongo")) {
      py.runPython(`
import sys, types
try:
    import mongomock
    _m = types.ModuleType("pymongo")
    _m.MongoClient = mongomock.MongoClient
    _m.ASCENDING, _m.DESCENDING = 1, -1
    sys.modules["pymongo"] = _m
except ImportError:
    pass
`);
    }
  }
  if (/fetch_california_housing/.test(allCode) && !py.FS.analyzePath("/home/pyodide/scikit_learn_data/cal_housing_py3.pkz").exists) {
    status("Downloading the California housing data…");
    const r = await fetch(new URL("data/cal_housing_py3.pkz", self.location.href));
    if (r.ok) {
      py.FS.mkdirTree("/home/pyodide/scikit_learn_data");
      py.FS.writeFile("/home/pyodide/scikit_learn_data/cal_housing_py3.pkz", new Uint8Array(await r.arrayBuffer()));
    }
  }
  if (/matplotlib|seaborn|\.(plot|hist|boxplot)\(|\.plot\.|plt\./.test(allCode)) py.runPython("_nb2_prepare_mpl()");
}

async function stageFiles(dir, files) {
  for (const f of files) {
    let bytes = fileCache.get(f.url);
    if (!bytes) {
      status("Downloading " + f.path + "…");
      const r = await fetch(f.url);
      if (!r.ok) throw new Error("Could not download " + f.path + " (" + r.status + ")");
      bytes = new Uint8Array(await r.arrayBuffer());
      fileCache.set(f.url, bytes);
    }
    const target = dir + "/" + f.path;
    const parent = target.slice(0, target.lastIndexOf("/"));
    py.FS.mkdirTree(parent);
    py.FS.writeFile(target, bytes); // a fresh copy every run, so earlier runs can't change it
  }
}

// The slide's "Browse the database" panel shows what a run did to the data (browse.py).
let browse = null;
async function watchData(allCode) {
  if (!/sqlite3|pymongo/.test(allCode)) return false;
  if (!browse) {
    const r = await fetch(new URL("browse.py", self.location.href));
    if (!r.ok) return false;
    await py.loadPackage("sqlite3", { errorCallback: () => {} });   // browse.py needs it, also on the MongoDB slides
    browse = py.globals.get("dict")();
    py.runPython(await r.text(), { globals: browse, filename: "<browse>" });
  }
  return true;
}
function sendData(ns) {
  try { postMessage({ type: "data", data: browse.get("after")(ns) }); } catch (err) { console.error(err); /* the run itself went fine */ }
}

function setSilent(on) {
  silent = on;
  if (py) py.runPython("import sys; sys._nb2_silent = " + (on ? "True" : "False"));
}

onmessage = async (e) => {
  const msg = e.data;
  if (msg.type !== "run") return;
  stdinUrl = msg.stdinUrl || null;
  answers = (msg.answers || []).slice();
  skip = msg.skip || 0;
  skipRich = msg.skipRich || 0;
  needInput = false;
  setSilent(false);
  await ready;
  const t0 = performance.now();
  const setup = msg.setup || [];
  let ns = null, watching = false;
  try {
    await ensurePackages(setup.map((s) => s.code).concat(msg.lang === "sql" ? ["import sqlite3", msg.prelude || ""] : [msg.code]).join("\n"));
    const dir = py.runPython("_nb2_fresh_dir()");
    await stageFiles(dir, msg.files || []);
    if (msg.browse) watching = await watchData(setup.map((s) => s.code).concat(msg.prelude || "", msg.code).join("\n")).catch((err) => { console.error(err); return false; });
    status("Running…");
    // Each run starts from a clean namespace, like restarting the kernel.
    ns = py.globals.get("dict")();
    ns.set("__name__", "__main__");
    py.runPython("import random as _r; _r.seed(" + (msg.seed | 0) + "); del _r", { globals: ns });
    const runIn = py.runPython("_nb2_exec");

    setSilent(true);
    for (const s of setup) {
      try { await runIn(s.code, ns, false); }
      catch (err) { postMessage({ type: "setup-error", page: s.page, error: tidyError(err.message || err) }); }
      py.runPython("import sys; m = sys.modules.get('matplotlib.pyplot'); m and m.close('all')");
    }
    setSilent(false);

    if (msg.lang === "sql") {
      // The Python that only opens the database (connect, scratch copies) runs unseen first.
      setSilent(true);
      if (msg.prelude) await runIn(msg.prelude, ns, false);
      setSilent(false);
      const conn = ns.get(msg.conn);
      if (!conn) throw new Error("The database connection '" + msg.conn + "' wasn't set up.");
      if (watching) browse.get("before")(ns);
      const errs = py.globals.get("_nb2_sql")(msg.code, conn);
      flush();
      if (watching) sendData(ns);
      postMessage({ type: "done", ok: true, sqlErrors: errs, ms: performance.now() - t0 });
      return;
    }
    if (watching) browse.get("before")(ns);
    await runIn(msg.code, ns, true);
    emit(decoder.decode());
    flush();
    if (watching) sendData(ns);
    postMessage({ type: "done", ok: true, ms: performance.now() - t0 });
  } catch (err) {
    setSilent(false);
    if (needInput) { flush(); postMessage({ type: "need-input" }); return; }
    emit(decoder.decode());
    flush();
    if (watching && ns) sendData(ns);
    postMessage({ type: "done", ok: false, error: tidyError(err.message || err), ms: performance.now() - t0 });
  } finally {
    if (ns) ns.destroy();
  }
};
