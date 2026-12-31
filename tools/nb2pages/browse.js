// "Browse the database": the tables, collections or files that a slide's code uses, without going back to
// earlier slides. nb2pages.py puts the closed panel on the page and the data in assets/browse/ (browse.py).
// After a Run that changes the data, the panel shows what the code left (pages.js calls nb2pagesData).
(function () {
  var panel = document.querySelector("details.browse");
  if (!panel) return;
  var body = panel.querySelector(".browse-body"), start = null, live = null, asked = null, picked = null;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function count(n, one, many) { return n.toLocaleString("en-US") + " " + (n === 1 ? one : many || one + "s"); }

  function table(t) {
    var out = el("div"), scroll = el("div", "rows"), tab = el("table"), head = el("tr"), body = el("tbody");
    t.columns.forEach(function (c) {
      var th = el("th", "", c.name), about = [c.type, c.key ? "primary key" : "", c.to ? "\u2192 " + c.to : ""].filter(Boolean).join(", ");
      if (about) th.appendChild(el("small", "", about));
      head.appendChild(th);
    });
    t.rows.forEach(function (r) {
      var tr = el("tr");
      r.forEach(function (v) {
        var number = typeof v === "number" || typeof v === "string" && /^-?[\d,]*\.?\d+$/.test(v);
        tr.appendChild(el("td", v === null ? "null" : number ? "num" : String(v).length > 45 ? "long" : "", v === null ? "NULL" : String(v)));
      });
      body.appendChild(tr);
    });
    tab.appendChild(el("thead")).appendChild(head); tab.appendChild(body);
    scroll.tabIndex = 0; scroll.appendChild(tab); out.appendChild(scroll);
    var n = t.rows.length;
    out.appendChild(el("p", "browse-note", t.note || (t.total === null ? "The first " + count(n, "row")
      : t.total > n ? "The first " + n.toLocaleString("en-US") + " of " + count(t.total, "row") : count(t.total, "row"))));
    return out;
  }
  function plain(text) { var p = el("pre", "rows", text); p.tabIndex = 0; return p; }
  function show(v) {   // a value in a document, the way Python prints it
    if (v === null) return "None";
    if (v === true) return "True";
    if (v === false) return "False";
    if (Array.isArray(v)) return "[" + v.map(show).join(", ") + "]";
    if (typeof v === "object") return "{" + Object.keys(v).map(function (k) { return show(k) + ": " + show(v[k]); }).join(", ") + "}";
    if (typeof v === "string") return /^ObjectId\(/.test(v) ? v : v.indexOf("'") >= 0 && v.indexOf('"') < 0 ? '"' + v + '"' : "'" + v.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
    return String(v);
  }
  function documents(t) {
    var out = el("div"), scroll = el("div", "rows");
    scroll.tabIndex = 0;
    t.docs.forEach(function (d) { scroll.appendChild(el("div", "doc", show(d))); });
    out.appendChild(scroll);
    out.appendChild(el("p", "browse-note", (t.total > t.docs.length ? "The first " + t.docs.length + " of " : "") + count(t.total, "document")));
    return out;
  }

  // Start with the table that the slide mentions first
  function mentioned(tabs) {
    var code = document.getElementById("original"), text = document.querySelector("article.text").textContent;
    if (code) { code = JSON.parse(code.textContent); text = (code.lang === "sql" ? code.code + " " : "") + text + " " + code.code; }
    var best = 0, at = Infinity;
    tabs.forEach(function (t, i) {
      var m = new RegExp("(^|\\W)" + t.name.replace(/^.*: /, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\w)", "i").exec(text);
      if (m && m.index < at) { best = i; at = m.index; }
    });
    return best;
  }

  function render() {
    var data = live || start;
    if (!data) return;
    var tabs = [], many = data.sources.length > 1;
    data.sources.forEach(function (s) {
      if (s.kind === "text") tabs.push({ name: s.name, make: function () { return plain(s.text); } });
      if (s.kind === "graph" && window.nb2pagesDraw) tabs.push({ name: "The whole graph", make: function () { var b = el("div"); window.nb2pagesDraw(s.graph, b); return b; } });
      (s.tables || []).forEach(function (t) {
        var name = many && s.kind !== "table" ? s.name + ": " + t.name : t.name;
        tabs.push({ name: name, extra: t.view ? "view" : t.total === null ? "" : t.total.toLocaleString("en-US"),
          make: function () { return t.docs ? documents(t) : table(t); } });
      });
      if (s.raw) tabs.push({ name: many ? s.name + " as plain text" : "Plain text", make: function () { return plain(s.raw); } });
    });
    body.textContent = "";
    if (live || data.when === "after") {
      var when = el("p", "browse-when", live ? "After the last run of the code below." : "After this slide's code runs.");
      if (live && start) {
        var back = el("button", "", "Show the original data");
        back.type = "button";
        back.addEventListener("click", function () { live = null; panel.classList.remove("changed"); render(); });
        when.appendChild(back);
      }
      body.appendChild(when);
    }
    var bar = el("div", "browse-tabs"), place = el("div"), buttons = [];
    bar.setAttribute("role", "tablist");
    function pick(i) {
      picked = tabs[i].name;
      buttons.forEach(function (b, k) { b.setAttribute("aria-selected", k === i ? "true" : "false"); b.tabIndex = k === i ? 0 : -1; });
      place.textContent = "";
      place.appendChild(tabs[i].make());
    }
    tabs.forEach(function (t, i) {
      var b = el("button", "", t.name);
      b.type = "button"; b.setAttribute("role", "tab");
      if (t.extra) b.appendChild(el("span", "", t.extra));
      b.addEventListener("click", function () { pick(i); });
      b.addEventListener("keydown", function (e) {   // don't let the arrows change the slide
        var to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -1;
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault(); e.stopPropagation();
        if (tabs[to]) { pick(to); buttons[to].focus(); }
      });
      buttons.push(b); bar.appendChild(b);
    });
    if (tabs.length > 1 || tabs[0] && tabs[0].name !== panel.dataset.name) body.appendChild(bar);
    body.appendChild(place);
    if (!tabs.length) { place.appendChild(el("p", "browse-note", "It is empty now.")); return; }
    var again = tabs.findIndex(function (t) { return t.name === picked; });
    pick(again < 0 ? mentioned(tabs) : again);
  }

  function load() {
    asked = asked || fetch(panel.dataset.src).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { start = d; }).catch(function (e) { asked = null; throw e; });
    return asked;
  }
  function open() {
    if (!panel.open) return;
    if (!start && !live) body.textContent = "Loading…";
    load().then(render, function () {
      if (live) render(); else body.textContent = "The data couldn't be loaded. Close this and open it again.";
    });
  }
  panel.addEventListener("toggle", open);
  // Up, down, Page Up and Page Down scroll the rows; keep them (and left and right) from changing the slide
  body.addEventListener("keydown", function (e) {
    if (e.target.classList.contains("rows") && /^(Arrow|Page)/.test(e.key)) e.stopPropagation();
  });

  // What the last run left behind; null if it changed nothing
  function isFile(s) { return s.kind === "table" || s.kind === "text"; }
  function same(a, b) {
    function key(list) { return JSON.stringify(list.filter(function (s) { return !isFile(s); }).map(function (s) { return s.tables; })); }
    return key(a) === key(b);
  }
  var last = 0;
  window.nb2pagesData = function (sources) {
    var run = ++last;
    load().catch(function () {}).then(function () {
      if (run !== last) return;
      if (start && sources && same(sources, start.sources)) sources = null;
      live = sources ? { sources: sources.concat(start ? start.sources.filter(isFile) : []) } : null;
      panel.classList.toggle("changed", !!live);
      if (panel.open) render();
    });
  };
  open();
})();
