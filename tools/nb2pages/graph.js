// Cypher in the lecture pages: each ```cypher block becomes a box with a Run button, and the
// answer is shown as a graph and a table. The database is Neo4j on Courant. It turns
// itself off after three hours, and starts again when the instructor opens one of these slides or
// anyone runs a query. If it can't be reached, the queries show answers saved earlier
// (assets/neo4j-saved.json). An element with data-neo4j="switch" becomes the on/off switch.
(function () {
  if (!/^https?:$/.test(location.protocol)) return;
  var blocks = Array.prototype.slice.call(document.querySelectorAll("article.text pre code.language-cypher"));
  var switchBox = document.querySelector('[data-neo4j="switch"]');
  if (!blocks.length && !switchBox) return;

  var COLORS = { Person: "#57068c", Movie: "#0b6a70", Genre: "#a85d00" };
  var EXTRA = ["#1f5fa8", "#a3195b", "#3f6b1f", "#7a4a2b"];
  var SVG = "http://www.w3.org/2000/svg";
  var saved = fetch("../assets/neo4j-saved.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function svg(tag, attrs, text) {
    var e = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function ask(what, body) {
    var opts = { credentials: "same-origin", cache: "no-store", redirect: "error" };
    if (body) { opts.method = "POST"; opts.headers = { "Content-Type": "application/json" }; opts.body = JSON.stringify(body); }
    return fetch("/neo4j/" + what, opts).then(function (r) {
      return r.json().catch(function () { throw new Error("no relay"); });
    });
  }

  // ---- Drawing -------------------------------------------------------------------
  function caption(n) {
    var p = n.properties;
    return String(p.name || p.title || p[Object.keys(p)[0]] || n.labels[0] || "");
  }
  function wrap(text) {   // at most three short lines inside a circle
    var lines = [""];
    text.split(/\s+/).forEach(function (w) {
      var last = lines[lines.length - 1];
      if (last && (last + " " + w).length > 10) lines.push(w);
      else lines[lines.length - 1] = last ? last + " " + w : w;
    });
    if (lines.length > 3) { lines = lines.slice(0, 3); lines[2] += "…"; }
    return lines.map(function (l) { return l.length > 13 ? l.slice(0, 12) + "…" : l; });
  }
  function describe(o) {
    var name = o.labels ? o.labels.join(":") : o.type;
    var props = Object.keys(o.properties).map(function (k) { return k + ": " + JSON.stringify(o.properties[k]); });
    return ":" + name + (props.length ? " {" + props.join(", ") + "}" : "");
  }

  // Springs along the relationships, repulsion between all nodes, a weak pull to the middle. It is
  // tried from several starting points, and the picture with the fewest crossings and overlaps wins.
  function settle(nodes, links, random) {
    var n = nodes.length, size = 60 * Math.sqrt(n), steps = 420;
    nodes.forEach(function (a) { a.x = (random() - 0.5) * size * 2.4; a.y = (random() - 0.5) * size * 1.4; });
    for (var step = 0; step < steps; step++) {
      var left = 1 - step / steps, heat = 30 * left * left + 0.4, apart = left < 0.6 ? 1 : 0;   // nodes may pass through each other at first
      nodes.forEach(function (a) { a.fx = -a.x * 0.012; a.fy = -a.y * 0.03; });
      for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++) {
        var a = nodes[i], b = nodes[j], dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, d = Math.max(8, Math.sqrt(dx * dx + dy * dy));
        var f = Math.min(12, 15000 / (d * d)) + (d < 88 ? (88 - d) * 0.5 * apart : 0);
        a.fx += f * dx / d; a.fy += f * dy / d; b.fx -= f * dx / d; b.fy -= f * dy / d;
      }
      links.forEach(function (l) {
        var dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - 140) * 0.09;
        l.a.fx += f * dx / d; l.a.fy += f * dy / d; l.b.fx -= f * dx / d; l.b.fy -= f * dy / d;
      });
      nodes.forEach(function (a) {
        var d = Math.sqrt(a.fx * a.fx + a.fy * a.fy) || 1, k = Math.min(d, heat) / d;
        a.x += a.fx * k; a.y += a.fy * k;
      });
    }
  }
  function messiness(nodes, links) {
    var bad = 0;
    function side(p, q, r) { return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); }
    links.forEach(function (l, i) {
      for (var j = i + 1; j < links.length; j++) {
        var m = links[j];
        if (l.a === m.a || l.a === m.b || l.b === m.a || l.b === m.b) continue;
        if (side(l.a, l.b, m.a) * side(l.a, l.b, m.b) < 0 && side(m.a, m.b, l.a) * side(m.a, m.b, l.b) < 0) bad += 1;
      }
      var dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d2 = dx * dx + dy * dy || 1;
      bad += Math.sqrt(d2) / 2000;
      nodes.forEach(function (c) {   // an arrow running behind another node
        if (c === l.a || c === l.b) return;
        var t = Math.max(0, Math.min(1, ((c.x - l.a.x) * dx + (c.y - l.a.y) * dy) / d2));
        if (Math.hypot(l.a.x + t * dx - c.x, l.a.y + t * dy - c.y) < 36) bad += 2;
      });
    });
    for (var i = 0; i < nodes.length; i++) for (var k = i + 1; k < nodes.length; k++)
      if (Math.hypot(nodes[i].x - nodes[k].x, nodes[i].y - nodes[k].y) < 70) bad += 3;
    return bad;
  }
  function layout(nodes, links) {
    var seed = 7, best = Infinity, keep = null;
    function random() { seed = seed * 16807 % 2147483647; return seed / 2147483647; }   // the same picture every time
    var tries = nodes.length < 2 ? 1 : nodes.length <= 30 ? 500 : nodes.length <= 80 ? 30 : 2;
    for (var t = 0; t < tries && best > 0.2 * links.length; t++) {
      settle(nodes, links, random);
      var m = messiness(nodes, links);
      if (m < best) { best = m; keep = nodes.map(function (a) { return [a.x, a.y]; }); }
    }
    nodes.forEach(function (a, i) { a.x = keep[i][0]; a.y = keep[i][1]; });
    return best;
  }

  function draw(result, box) {
    var R = 33, byId = {}, colors = {}, extra = 0;
    var nodes = result.nodes.map(function (n) {
      var label = n.labels[0] || "";
      if (!colors[label]) colors[label] = COLORS[label] || EXTRA[extra++ % EXTRA.length];
      return (byId[n.id] = { data: n, color: colors[label] });
    });
    var links = result.relationships.filter(function (r) { return byId[r.from] && byId[r.to]; })
      .map(function (r) { return { data: r, a: byId[r.from], b: byId[r.to] }; });
    layout(nodes, links);

    var xs = nodes.map(function (a) { return a.x; }), ys = nodes.map(function (a) { return a.y; });
    var x0 = Math.min.apply(0, xs) - R - 12, y0 = Math.min.apply(0, ys) - R - 12;
    var w = Math.max.apply(0, xs) + R + 12 - x0, h = Math.max.apply(0, ys) + R + 12 - y0;
    if (w < 620) { x0 -= (620 - w) / 2; w = 620; }   // don't blow up a small graph
    var pic = svg("svg", { viewBox: [x0, y0, w, h].join(" "), role: "img", "aria-label": "Graph with " + nodes.length + " nodes and " + links.length + " relationships" });
    var id = "arrow" + Math.random().toString(36).slice(2);
    var defs = svg("defs"), marker = svg("marker", { id: id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto" });
    marker.appendChild(svg("path", { d: "M0 0L10 5L0 10z", fill: "#6b6478" }));
    defs.appendChild(marker); pic.appendChild(defs);

    var info = el("div", "graph-info", "Point at a node or an arrow to see its properties. You can drag the nodes.");
    function tell(e, o) {
      e.addEventListener("pointerenter", function () { info.textContent = describe(o); });
      e.addEventListener("click", function () { info.textContent = describe(o); });
    }
    links.forEach(function (l) {
      l.g = svg("g", { "class": "rel" });
      l.hit = svg("line", { stroke: "transparent", "stroke-width": 16 });
      l.line = svg("line", { stroke: "#6b6478", "stroke-width": 1.8, "marker-end": "url(#" + id + ")" });
      l.text = svg("text", { "text-anchor": "middle", "font-size": 10.5, fill: "#4a4357" }, l.data.type);
      [l.line, l.text, l.hit].forEach(function (e) { l.g.appendChild(e); });
      tell(l.g, l.data); pic.appendChild(l.g);
    });
    nodes.forEach(function (a) {
      a.g = svg("g", { "class": "node" });
      a.g.appendChild(svg("circle", { r: R, fill: a.color }));
      var lines = wrap(caption(a.data));
      lines.forEach(function (t, i) {
        a.g.appendChild(svg("text", { "text-anchor": "middle", "font-size": 11, fill: "#fff", y: 4 + (i - (lines.length - 1) / 2) * 12.5 }, t));
      });
      tell(a.g, a.data); pic.appendChild(a.g);
      a.g.addEventListener("pointerdown", function (e) {
        e.preventDefault(); a.g.setPointerCapture(e.pointerId);
        function move(ev) {
          var p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(pic.getScreenCTM().inverse());
          a.x = Math.max(x0 + R, Math.min(x0 + w - R, p.x)); a.y = Math.max(y0 + R, Math.min(y0 + h - R, p.y)); place();
        }
        a.g.addEventListener("pointermove", move);
        ["pointerup", "pointercancel"].forEach(function (t) {
          a.g.addEventListener(t, function () { a.g.removeEventListener("pointermove", move); }, { once: true });
        });
      });
    });
    function place() {
      links.forEach(function (l) {
        var dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / d, uy = dy / d;
        var p = { x1: l.a.x + ux * R, y1: l.a.y + uy * R, x2: l.b.x - ux * (R + 2), y2: l.b.y - uy * (R + 2) };
        [l.line, l.hit].forEach(function (e) { Object.keys(p).forEach(function (k) { e.setAttribute(k, p[k]); }); });
        var deg = Math.atan2(dy, dx) * 180 / Math.PI; if (deg > 90 || deg < -90) deg += 180;
        l.text.setAttribute("transform", "translate(" + (l.a.x + l.b.x) / 2 + "," + (l.a.y + l.b.y) / 2 + ") rotate(" + deg + ") translate(0,-5)");
      });
      nodes.forEach(function (a) { a.g.setAttribute("transform", "translate(" + a.x + "," + a.y + ")"); });
    }
    place();

    var legend = el("div", "graph-legend");
    Object.keys(colors).forEach(function (label) {
      var item = el("span", "", label || "(no label)"), dot = el("i");
      dot.style.background = colors[label]; item.insertBefore(dot, item.firstChild); legend.appendChild(item);
    });
    var wrapBox = el("div", "graph");
    wrapBox.appendChild(legend); wrapBox.appendChild(pic); wrapBox.appendChild(info); box.appendChild(wrapBox);
  }

  window.nb2pagesDraw = draw;   // also for browse.js

  function cell(v) {
    if (v === null) return "null";
    if (Array.isArray(v)) return v.map(cell).join(", ");
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  function table(result, box) {
    var t = el("table"), head = el("tr");
    result.columns.forEach(function (c) { head.appendChild(el("th", "", c)); });
    t.appendChild(el("thead")).appendChild(head);
    var body = t.appendChild(el("tbody"));
    result.rows.forEach(function (row) {
      var tr = el("tr");
      row.forEach(function (v) { tr.appendChild(el("td", v === null ? "null" : typeof v === "number" ? "num" : "", cell(v))); });
      body.appendChild(tr);
    });
    var scroll = el("div", "rows"); scroll.appendChild(t); box.appendChild(scroll);
    var n = result.rows.length;
    box.appendChild(el("div", "graph-info", n + (n === 1 ? " row" : " rows") + (result.more ? ", and " + result.more + " more" : "")));
  }

  function show(answer, box) {
    box.textContent = "";
    (answer.results || []).forEach(function (r) {
      var changes = Object.keys(r.changes).filter(function (k) { return r.changes[k]; })
        .map(function (k) { return k.replace("relationship_", "relationships_").replace(/_/g, " ") + ": " + r.changes[k]; });
      if (changes.length) box.appendChild(el("div", "changes", changes.join(" · ")));
      if (r.nodes.length) {
        draw(r, box);
        var more = el("details"); more.appendChild(el("summary", "", "Show as a table")); table(r, more); box.appendChild(more);
      } else if (r.columns.length) table(r, box);
    });
    if (answer.error) box.appendChild(el("div", "cypher-error", answer.error));
  }

  // ---- A query box ----------------------------------------------------------------
  blocks.forEach(function (code) {
    var original = code.textContent.replace(/\n$/, "");
    var panel = el("section", "cypher"), bar = el("div", "code-bar"), run = el("button", "run", "\u25B6 Run"), reset = el("button", "", "Reset");
    var note = el("span", "status"), text = el("textarea"), out = el("div", "cypher-out");
    run.type = reset.type = "button"; reset.disabled = true;
    text.value = original; text.spellcheck = false; text.setAttribute("aria-label", "Cypher query");
    text.setAttribute("autocapitalize", "off"); text.setAttribute("autocomplete", "off");
    [el("span", "lang", "Cypher"), run, note, el("span", "spacer"), reset].forEach(function (e) { bar.appendChild(e); });
    [bar, text, out].forEach(function (e) { panel.appendChild(e); });
    var pre = code.parentNode; pre.parentNode.replaceChild(panel, pre);

    function fit() { text.style.height = "0"; text.style.height = text.scrollHeight + 2 + "px"; reset.disabled = text.value === original; }
    text.addEventListener("input", fit); window.addEventListener("resize", fit); fit();
    reset.addEventListener("click", function () { text.value = original; fit(); text.focus(); });

    function fallback(why) {
      return saved.then(function (all) {
        var a = all[text.value.trim()];
        if (a) { show(a, out); note.textContent = why + " This answer was saved earlier."; }
        else { out.textContent = ""; note.textContent = why + " Only the original queries can be shown."; }
        note.className = "status";
      });
    }
    // a query starts the database if it is off; keep asking until it is on
    function send(cypher, until) {
      return ask("query", { cypher: cypher }).then(function (a) {
        if (a.state !== "starting" || Date.now() > until) return a;
        note.textContent = "Neo4j is starting. This takes about 15 seconds…";
        return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return send(cypher, until); });
      });
    }
    function go() {
      if (run.disabled || !text.value.trim()) return;
      run.disabled = true; note.className = "status busy"; note.textContent = "Running…";
      send(text.value, Date.now() + 90000).then(function (a) {
        if (a.state === "starting") return fallback("The database is still starting.");
        if (a.state || (!a.results && /^(Can't reach|Courant took|The database is busy|Neo4j couldn't be started)/.test(a.error || ""))) return fallback(a.error);
        show(a, out); note.className = "status " + (a.error ? "err" : "ok"); note.textContent = a.error ? "Error" : "Live from Neo4j";
      }).catch(function () { return fallback("The database is off."); }).then(function () { run.disabled = false; });
    }
    run.addEventListener("click", go);
    text.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); }
    });
  });

  // ---- The switch -------------------------------------------------------------------
  if (switchBox) {
    var toggle = el("button", "neo-switch"), label = el("span", "neo-state", "Checking…"), detail = el("p", "neo-detail");
    toggle.type = "button"; toggle.setAttribute("role", "switch"); toggle.setAttribute("aria-label", "Neo4j on Courant"); toggle.disabled = true;
    toggle.appendChild(el("i"));
    var row = el("div", "neo-row"); row.appendChild(toggle); row.appendChild(label);
    switchBox.textContent = ""; switchBox.className = "neo"; switchBox.appendChild(row); switchBox.appendChild(detail);
    var state = null, timer = null;

    var render = function (s) {
      clearTimeout(timer);
      if (s.error && !s.state) { label.textContent = s.error; detail.textContent = ""; toggle.disabled = true; timer = setTimeout(check, 15000); return; }
      state = s.state;
      toggle.setAttribute("aria-checked", state === "off" ? "false" : "true");
      toggle.classList.toggle("wait", state === "starting");
      toggle.disabled = !s.can_switch || state === "starting";
      label.textContent = { on: "Neo4j is on", off: "Neo4j is off", starting: "Starting… this takes about 15 seconds" }[state];
      detail.textContent = state === "on"
        ? "It will turn itself off at " + new Date(s.stops_at * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + "."
        : state === "off" ? "It starts by itself when someone runs a query." : "";
      timer = setTimeout(check, state === "starting" ? 1500 : 20000);
    };
    var opened = false;
    var check = function () {
      ask("status").then(function (s) { if (opened) return s; opened = true; return warm(s); }).then(render).catch(function () {
        toggle.setAttribute("aria-checked", "false");
        label.textContent = "Neo4j isn't connected"; detail.textContent = "The queries on these slides show answers that were saved earlier.";
        toggle.disabled = true;
      });
    };
    toggle.addEventListener("click", function () {
      var on = state !== "off"; toggle.disabled = true; clearTimeout(timer);
      label.textContent = on ? "Turning off…" : "Starting… this takes about 15 seconds"; toggle.classList.add("wait");
      if (!on) toggle.setAttribute("aria-checked", "true");
      ask(on ? "stop" : "start", {}).then(render).catch(check);
    });
    check();
  }

  // ---- Warming up ---------------------------------------------------------------------
  // When the instructor opens one of these slides, have the database ready for the first query.
  // The relay refuses this for ten minutes after the switch was used to turn it off.
  if (!switchBox) ask("status").then(warm).catch(function () {});
  function warm(s) {
    if (!s.can_switch || s.state !== "off") return s;
    return ask("wake", {});
  }
})();
