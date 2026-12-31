"""Turn notebook cells that only use Python to run SQL into plain SQL.

Many database cells look like

    import sqlite3
    import pandas as pd
    conn = sqlite3.connect("movies2.db")
    query = '''select director, avg(budget) from movie group by director'''
    display(pd.read_sql_query(query, conn))

The Python is only plumbing. to_sql() returns the SQL those cells run, in order, plus a
short Python "prelude" that sets up the database the same way (imports, scratch copies,
the connect call), so the page can show an SQL editor and run the SQL directly.
It returns None for any cell that does something else in Python (loops, string building,
pandas work on the results, ...); those stay Python.
"""
import ast
import re
import textwrap

READ_FUNCS = {"read_sql_query", "read_sql"}
PLUMBING_COMMENT = re.compile(r"pandas|python|\bpd\b|\bconn|connect|import|module|function|commit|display|cursor|execsql|allrows|variable|scratch|copy", re.I)


def _const_str(node, strings):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Name) and node.id in strings:
        return strings[node.id]
    return None


def _name(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return None


def _helper_kind(fn):
    """A small def that just executes (execSQL) or selects (allrowsSelect) its query argument."""
    if not isinstance(fn, ast.FunctionDef) or len(fn.args.args) != 2:
        return None
    params = [a.arg for a in fn.args.args]
    src = ast.dump(fn)
    if any(isinstance(n, (ast.Return,)) and n.value is not None for n in ast.walk(fn)):
        return None
    executes = [n for n in ast.walk(fn) if isinstance(n, ast.Call) and _name(n.func) == "execute"]
    if not executes:
        return None
    q = executes[0].args[0] if executes[0].args else None
    if not isinstance(q, ast.Name) or q.id not in params:
        return None
    for n in ast.walk(fn):  # only execute / commit / print rows / for loops over the cursor
        if isinstance(n, ast.Call) and _name(n.func) not in {"execute", "commit", "print", "fetchall"}:
            return None
    kind = "select" if any(isinstance(n, ast.For) for n in ast.walk(fn)) else "exec"
    return kind, params.index(q.id)


def _comment_above(lines, lineno):
    """Contiguous # comment lines right above line `lineno` (1-based), as SQL -- comments."""
    out = []
    i = lineno - 2
    while i >= 0 and lines[i].strip().startswith("#"):
        out.insert(0, lines[i].strip().lstrip("#").strip())
        i -= 1
    if any(PLUMBING_COMMENT.search(c) for c in out):
        return []
    return ["-- " + c for c in out if c]


def to_sql(code, outer_conns=None):
    """outer_conns: connection variables earlier cells opened, {name: database file}."""
    outer_conns = outer_conns or {}
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return None
    lines = code.split("\n")
    strings = {}       # query variables -> their SQL
    pending = {}       # df variable -> SQL whose result it holds
    helpers = {}       # execSQL -> ("exec", query arg index)
    conn = db = None
    prelude, items = [], []

    def add(sql, stmt, shows):
        sql = textwrap.dedent(sql).strip()
        if not sql:
            items.append("-- Write your query here\n")  # an exercise's empty query = """ """
            return True
        if all(not l.strip() or l.strip().startswith("--") for l in sql.split("\n")):
            items.append(sql + "\n")  # only a comment, e.g. -- Create your view here
            return True
        if not sql.rstrip().endswith(";"):
            sql = sql.rstrip() + ";"
        items.append("\n".join(_comment_above(lines, stmt.lineno) + [sql]))
        return True

    def is_conn(node):
        nonlocal conn, db
        n = _name(node) if isinstance(node, ast.Name) else None
        if n is None:
            return False
        if conn is None and n in outer_conns:
            conn, db = n, outer_conns[n]
        return n == conn

    def sql_call(call):
        """(sql, shows_result) for a call that runs SQL on conn, else None."""
        if not isinstance(call, ast.Call):
            return None
        f = _name(call.func)
        if f in READ_FUNCS and len(call.args) == 2 and all(k.arg == "index_col" for k in call.keywords) \
                and is_conn(call.args[1]):
            q = _const_str(call.args[0], strings)
            return (q, True) if q is not None else None
        if f in ("execute", "executescript") and isinstance(call.func, ast.Attribute) and is_conn(call.func.value) \
                and len(call.args) == 1:
            q = _const_str(call.args[0], strings)
            return (q, False) if q is not None else None
        if f in helpers and len(call.args) == 2:
            kind, qi = helpers[f]
            if not is_conn(call.args[1 - qi]):
                return None
            q = _const_str(call.args[qi], strings)
            return (q, kind == "select") if q is not None else None
        return None

    for stmt in tree.body:
        seg = ast.get_source_segment(code, stmt)
        if isinstance(stmt, (ast.Import, ast.ImportFrom)):
            mods = [a.name for a in stmt.names] if isinstance(stmt, ast.Import) else [stmt.module or ""]
            if any(m.split(".")[0] not in {"sqlite3", "pandas", "os", "shutil"} for m in mods):
                return None
            if not any(m.startswith("pandas") for m in mods):
                prelude.append(seg)
            continue
        if isinstance(stmt, ast.FunctionDef):
            k = _helper_kind(stmt)
            if not k:
                return None
            helpers[stmt.name] = k
            continue
        if isinstance(stmt, ast.Try) and len(stmt.body) == 1 and isinstance(stmt.body[0], ast.Expr) \
                and sql_call(stmt.body[0].value) and not stmt.orelse and not stmt.finalbody \
                and all(isinstance(x, ast.Expr) and isinstance(x.value, ast.Call) and _name(x.value.func) == "print"
                        for h in stmt.handlers for x in h.body):
            # try: execSQL(conn, "insert ... that breaks a constraint") except IntegrityError as err: print(err)
            # The SQL runner reports a failing statement and carries on, so this is just the statement.
            q, shows = sql_call(stmt.body[0].value)
            add(q, stmt, shows)
            continue
        if isinstance(stmt, ast.Try):  # try: os.remove("x.db") except: print(...)
            body_ok = all(isinstance(s, ast.Pass) or isinstance(s, ast.Expr) and isinstance(s.value, ast.Call) and _name(s.value.func) in {"remove", "print"}
                          for s in stmt.body + [h for x in stmt.handlers for h in x.body])
            if not body_ok:
                return None
            prelude.append(seg)
            continue
        if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
            target, val = stmt.targets[0].id, stmt.value
            if isinstance(val, ast.Call) and _name(val.func) == "connect" and len(val.args) == 1 \
                    and isinstance(val.args[0], ast.Constant) and isinstance(val.args[0].value, str):
                if conn is not None and val.args[0].value != db:
                    return None
                conn, db = target, val.args[0].value
                prelude.append(seg)
                continue
            if isinstance(val, ast.Constant) and isinstance(val.value, str):
                strings[target] = val.value
                continue
            r = sql_call(val)
            if r and r[1]:
                pending[target] = (r[0], stmt)
                continue
            return None
        if isinstance(stmt, ast.Expr):
            val = stmt.value
            if isinstance(val, ast.Call) and _name(val.func) in ("copyfile", "copy") and all(isinstance(a, ast.Constant) for a in val.args):
                prelude.append(seg)
                continue
            if isinstance(val, ast.Call) and _name(val.func) in ("commit", "close") and _name(getattr(val.func, "value", None)) == conn:
                continue
            if isinstance(val, ast.Call) and _name(val.func) == "print" and not val.args:
                continue  # print() for a blank line between results
            if isinstance(val, ast.Call) and _name(val.func) == "remove":
                prelude.append(seg)
                continue
            inner = val
            if isinstance(val, ast.Call) and _name(val.func) in ("display", "print") and len(val.args) == 1 and not val.keywords:
                inner = val.args[0]
            if isinstance(inner, ast.Name) and inner.id in pending:
                q, at = pending.pop(inner.id)
                add(q, at, True)
                continue
            if isinstance(inner, ast.Call) and _name(inner.func) == "head" and isinstance(inner.func, ast.Attribute):
                return None
            r = sql_call(inner)
            if r:
                add(r[0], stmt, r[1])
                continue
            return None
        return None
    if conn is None or not items or pending:
        return None
    return {"sql": "\n\n".join(items), "prelude": "\n".join(prelude), "conn": conn, "db": db}
