// "Modify this page": the instructor tells an AI what to change, sees the changed page, and publishes it. For the
// instructor only: the server refuses everyone else, and then nothing is shown. Nothing changes on the site before
// "Publish". The server part (/edit/) isn't in this repository.
(function () {
  if (!/^https?:$/.test(location.protocol) || window.frameElement) return;   // not in full screen, in front of a class
  var draftId = (/[?&]preview=([\w-]+)/.exec(location.search) || [])[1] || null;
  var KEY = "nb2pages:edit", state = null, panel = null, log, box, send, bar, busy = "", opener;
  var results = [];   // what the code printed, for the AI's next answer
  var fresh = function () { return { talk: [], draft: null }; };
  // The conversation is kept while going from a page to its preview and back
  try { state = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch (e) {}
  var place = function (path) { return path.replace(/\/(page-\d+|index)\.html$/, "/"); };
  if (!state || state.place !== place(location.pathname) || (draftId && !(state.draft && state.draft.id === draftId))) state = fresh();

  function keep() {
    state.place = place(location.pathname);
    try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }
  function forget() { state = fresh(); try { sessionStorage.removeItem(KEY); } catch (e) {} }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function button(cls, text, go) {
    var b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", go);
    return b;
  }
  function call(what, body) {
    return fetch("/edit/" + what, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error",
      headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json(); })
      .catch(function () { throw new Error("The server can't be reached, or took too long. Nothing was published. Try again, or reload the page to sign in again."); })
      .then(function (a) { if (a.error) throw new Error(a.error); return a; });
  }

  // ---- What changed: removed lines in red, new ones in green, and the changed part of a line darker
  function diff(before, after) {
    var a = before ? before.replace(/\n$/, "").split("\n") : [], b = after ? after.replace(/\n$/, "").split("\n") : [], out = el("div", "edit-diff"), s = 0, e = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    var x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), n = x.length, m = y.length, rows = [], i, j;
    if (n * m < 250000) {
      var t = [];   // longest common run of lines
      for (i = n; i >= 0; i--) { t[i] = []; for (j = m; j >= 0; j--) t[i][j] = i === n || j === m ? 0 : x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]); }
      for (i = j = 0; i < n || j < m;) {
        if (i < n && j < m && x[i] === y[j]) { rows.push([" ", x[i]]); i++; j++; }
        else if (i < n && (j === m || t[i + 1][j] >= t[i][j + 1])) rows.push(["-", x[i++]]);
        else rows.push(["+", y[j++]]);
      }
    } else rows = x.map(function (l) { return ["-", l]; }).concat(y.map(function (l) { return ["+", l]; }));
    function line(kind, text, other) {
      var tag = out.appendChild(el(kind === "-" ? "del" : kind === "+" ? "ins" : "span"));
      if (other !== undefined && text && other) {
        for (var p = 0; p < text.length && p < other.length && text[p] === other[p];) p++;
        for (var q = 0; q < text.length - p && q < other.length - p && text[text.length - 1 - q] === other[other.length - 1 - q];) q++;
        tag.appendChild(document.createTextNode(text.slice(0, p)));
        tag.appendChild(el("b", "", text.slice(p, text.length - q)));
        tag.appendChild(document.createTextNode(text.slice(text.length - q)));
      } else tag.textContent = text || " ";
      out.appendChild(document.createTextNode("\n"));
    }
    if (s) line(" ", a[s - 1]);
    for (i = 0; i < rows.length; i++) {
      var k = i, d = [], g = [];
      while (k < rows.length && rows[k][0] === "-") d.push(rows[k++][1]);
      while (k < rows.length && rows[k][0] === "+") g.push(rows[k++][1]);
      if (k > i) {
        var pair = d.length === g.length;
        d.forEach(function (l, z) { line("-", l, pair ? g[z] : undefined); });
        g.forEach(function (l, z) { line("+", l, pair ? d[z] : undefined); });
        i = k - 1;
      } else if (i < 2 || i > rows.length - 3 || rows[i - 1][0] !== " " || rows[i + 1][0] !== " ") line(" ", rows[i][1]);
    }
    if (e) line(" ", a[a.length - e]);
    return out;
  }

  // ---- Running a slide's code, in the same Python that students use, unseen
  var worker = null;
  function runSlide(url) {
    return fetch(url, { credentials: "same-origin", cache: "no-store" }).then(function (r) { return r.text(); }).then(function (page) {
      var data = new DOMParser().parseFromString(page, "text/html").getElementById("original");
      if (!data) return null;
      var p = JSON.parse(data.textContent);
      if (p.unsupported) return null;
      return new Promise(function (done) {
        var got = { text: "", rich: [], error: null }, late;
        if (!worker) worker = new Worker(new URL(asset("runner.js")));
        function end() { clearTimeout(late); worker.onmessage = null; done(got); }
        late = setTimeout(function () { worker.terminate(); worker = null; got.error = "It was still running after 90 seconds."; done(got); }, 90000);
        worker.onerror = function () { got.error = "Python failed to load."; worker = null; end(); };
        worker.onmessage = function (e) {
          var m = e.data;
          if (m.type === "out") got.text = (got.text + m.text).slice(0, 100000);
          else if (m.type === "html") got.rich.push({ html: m.html });
          else if (m.type === "img") got.rich.push({ png: m.png });
          else if (m.type === "turtle") got.turtle = (got.turtle || "") + m.steps;
          else if (m.type === "setup-error") { got.error = "The earlier code on slide " + m.page + " failed:\n" + m.error; }
          else if (m.type === "need-input" || m.type === "input") { got.input = true; end(); }
          else if (m.type === "done") { if (!m.ok) got.error = m.error; else if (m.sqlErrors) got.sqlErrors = m.sqlErrors; end(); }
        };
        worker.postMessage({ type: "run", code: p.code, stdinUrl: null, answers: [], seed: 20270101, skip: 0, skipRich: 0, setup: p.setup || [],
          browse: false, lang: p.lang || "python", prelude: p.prelude || "", conn: p.conn || null,
          files: (p.files || []).map(function (f) { return { path: f.path, url: new URL(f.url, new URL(url, location.href)).href }; }) });
      });
    });
  }
  function asset(name) { return new URL("assets/" + name, document.querySelector('script[src$="assets/edit.js"]').src.replace(/assets\/edit\.js$/, "")).href; }
  function words(r) { return r.text + r.rich.map(function (x) { return x.html ? "\n" + new DOMParser().parseFromString(x.html, "text/html").body.textContent.replace(/\s+/g, " ") : "\n[a plot]"; }).join("") + (r.error ? "\n" + r.error : ""); }
  function same(r) { return JSON.stringify([r.text, r.rich, r.error, r.turtle]).replace(/[\d.]+ m?s(?=\W)/g, ""); }   // not how long a query took
  function shown(r) {
    var o = el("div", "edit-out");
    o.appendChild(document.createTextNode(r.text));
    r.rich.forEach(function (x) {
      if (x.png) { var i = o.appendChild(el("img")); i.src = "data:image/png;base64," + x.png; i.alt = "Plot"; }
      else o.appendChild(el("div")).innerHTML = x.html;      // pandas tables, from the page's own code, as on the slide
    });
    if (r.turtle) o.appendChild(el("div", "", "[a turtle drawing: press Run on the slide to see it]"));
    if (r.error) o.appendChild(el("div", "chat-problem", r.error));
    if (!o.textContent && !o.querySelector("img")) o.textContent = "(no output)";
    return o;
  }
  function file(n) { return "page-" + (n < 10 ? "0" : "") + n + ".html"; }
  function runAll(card) {
    var list = state.draft.run, said = card.appendChild(el("p", "chat-hello")), chain = Promise.resolve(), bad = false, id = draftId;
    results = [];
    list.forEach(function (one, k) {
      chain = chain.then(function () {
        said.textContent = "Running " + (k + 1) + " of " + list.length + "\u2026";
        var name = "Slide " + one.now + (one.title ? ": " + one.title : ""), item = el("div");
        if (one.cannot) { card.insertBefore(el("p", "", name + " can't run in a browser, so I didn't test it."), said); return; }
        return runSlide(file(one.now) + "?preview=" + id).then(function (now) {
          return (one.before ? runSlide(file(one.before)) : Promise.resolve(null)).then(function (was) {
            if (!now) return;
            item.appendChild(el("p", "", "")).appendChild(el("strong", "", name));
            var failed = now.error || now.sqlErrors, before = was && (was.error || was.sqlErrors);
            if (now.input) item.appendChild(el("p", "", "It asks for input. Press Run on the slide to test it."));
            else if (was && !was.input && same(was) === same(now))
              item.appendChild(el("p", before ? "" : "edit-ok", before ? "It fails, the same way as before." : "\u2713 Same output as before."));
            else {
              if (failed && !before) { bad = true; item.appendChild(el("p", "chat-problem", "It fails now.")); }
              else item.appendChild(el("p", failed ? "chat-problem" : "edit-ok", failed ? "It still fails, in a different way." : was ? "\u2713 It runs. The output changed:" : "\u2713 It runs:"));
              if (was && !was.input) { item.appendChild(el("div", "", "Before")); item.appendChild(shown(was)); item.appendChild(el("div", "", "After")); }
              item.appendChild(shown(now));
            }
            results.push(name + " printed:\n" + words(now).slice(0, 2500));
            card.insertBefore(item, said);
          });
        });
      });
    });
    chain.then(function () {
      said.remove();
      if (bad) card.appendChild(button("other link", "Ask the AI to fix it", function () { ask("The code fails now. Fix it."); }));
    }).catch(function () { said.textContent = "The code couldn't be tested. Press Run on the slide."; })
      .then(function () { if (worker) { worker.terminate(); worker = null; } });
  }

  // ---- The panel
  function build() {
    panel = el("aside", "chat editing");
    panel.setAttribute("aria-label", "Modify this page");
    var head = panel.appendChild(el("div", "chat-head"));
    head.appendChild(el("span", "edit-title", "Modify this page"));
    head.appendChild(el("span", "spacer"));
    var close = head.appendChild(button("chat-close", "\u00d7", shut));
    close.setAttribute("aria-label", "Close");
    var view = panel.appendChild(el("div", "chat-view"));
    log = view.appendChild(el("div", "chat-log"));
    log.setAttribute("aria-live", "polite");
    bar = view.appendChild(el("div", "edit-bar"));
    var form = view.appendChild(el("form"));
    box = form.appendChild(el("textarea"));
    box.rows = 3; box.maxLength = 12000; box.setAttribute("aria-label", "What to change");
    send = form.appendChild(el("button", "send", "Send"));
    send.type = "submit";
    view.appendChild(el("p", "chat-note", "Only you can see this. AI can make mistakes, so check the page before you publish it."));
    form.addEventListener("submit", function (e) { e.preventDefault(); ask(); });
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } });
    // Typing here must not change the slide
    panel.addEventListener("keydown", function (e) { e.stopPropagation(); if (e.key === "Escape") shut(); });
    document.body.appendChild(panel);
  }
  function show() {
    if (!panel) build();
    var other = document.querySelector(".chat:not(.editing) .chat-close");
    if (other) other.click();
    panel.hidden = false;
    document.body.classList.add("chatting", "editing-page");
    draw();
    box.focus({ preventScroll: true });
  }
  function shut() {
    panel.hidden = true;
    document.body.classList.remove("chatting", "editing-page");
    if (opener) opener.focus();
  }
  function draw(problem) {
    log.textContent = ""; bar.textContent = "";
    var draft = state.draft, here = draft && draft.id === draftId;
    box.placeholder = draft ? "Ask for another change" : "What should change on this page?";
    if (!state.talk.length) log.appendChild(el("p", "chat-hello", "Tell me what to change on this page: its text, tables, links, pictures already on the site, or code. I'll show you the new page, and nothing goes live until you publish it."));
    state.talk.forEach(function (m) {
      var b = log.appendChild(el("div", "msg " + m.role));
      m.text.split("`").forEach(function (t, i, all) { b.appendChild(i % 2 && i < all.length - 1 ? el("code", "", t) : document.createTextNode((i % 2 ? "`" : "") + t)); });
    });
    if (here) {
      var card = log.appendChild(el("div", "edit-card"));
      card.appendChild(el("h4", "", "What changes"));
      draft.changes.forEach(function (c) {
        var p = card.appendChild(el("p"));
        var words = (c.slide ? "Slide " + c.slide + (c.title ? ": " + c.title : "") : c.title) + (!c.before ? " (new)" : !c.after ? " (deleted)" : c.kind === "code" ? " (code)" : "");
        if (c.slide && c.after && !location.pathname.endsWith(file(c.slide))) { var a = p.appendChild(el("a", "", words)); a.href = file(c.slide) + "?preview=" + draft.id; }
        else p.textContent = words;
        card.appendChild(diff(c.before, c.after));
      });
      if (draft.run.length) { card = log.appendChild(el("div", "edit-card")); card.appendChild(el("h4", "", "Testing the code")); runAll(card); }
      if (draft.elsewhere.length) {
        card = log.appendChild(el("div", "edit-card"));
        card.appendChild(el("h4", "", "The old wording is also on other pages"));
        var ul = card.appendChild(el("ul"));
        draft.elsewhere.forEach(function (x) { var li = ul.appendChild(el("li")), a = li.appendChild(el("a", "", x.title)); a.href = x.url; a.target = "_blank"; li.appendChild(document.createTextNode(" (\u201c" + x.phrase + "\u201d)")); });
      }
    }
    if (busy) log.appendChild(el("div", "msg assistant thinking", busy));
    if (problem) log.appendChild(el("div", "chat-problem", problem));
    if (!busy && !here && (problem || state.talk.length && state.sent !== state.talk.length)) {
      var pass = log.appendChild(el("p", "edit-pass"));
      pass.appendChild(button("other", "Send to Claude", passOn));
      pass.appendChild(el("span", "", "for what can\u2019t be changed here, such as how the site works"));
    }
    send.disabled = !!busy;
    if (!busy && here) {
      bar.appendChild(button("send", "Publish", publish));
      bar.appendChild(button("other", "Discard", function () { forget(); location.href = location.pathname; }));
    } else if (!busy && draft) {
      bar.appendChild(button("send", "Show the draft", function () { location.href = draft.preview; }));
      bar.appendChild(button("other", "Discard the draft", function () { forget(); draw(); }));
    } else if (!busy) undoButton();
    bar.hidden = !bar.childNodes.length;
    var first = log.querySelector(".edit-card");
    log.scrollTop = first && !busy && !problem ? Math.max(0, first.offsetTop - log.offsetTop - 120) : log.scrollHeight;
  }
  function ask(text) {
    text = text || box.value.trim();
    if (!text || busy) return;
    box.value = ""; busy = "Working on it\u2026 (up to a minute)";
    state.talk.push({ role: "user", text: text });
    draw();
    var messages = state.talk.slice(-13).map(function (m) { return { role: m.role, text: m.text }; });
    if (results.length) messages[messages.length - 1].text += "\n\n[What the code printed in the last test, for information:]\n" + results.join("\n\n").slice(0, 8000);
    call("ask", { page: location.pathname, messages: messages, draft: state.draft ? state.draft.id : null }).then(function (a) {
      busy = "";
      state.talk.push({ role: "assistant", text: a.text });
      if (a.draft && a.preview) {
        state.draft = { id: a.draft, preview: a.preview, changes: a.changes, run: a.run, elsewhere: a.elsewhere };
        state.open = true; keep();
        location.href = a.preview;
        return;
      }
      if (!a.draft) state.draft = null;
      keep();
      if (!state.draft && draftId) { location.href = location.pathname; return; }   // the changes cancelled out
      draw();
    }).catch(function (e) { busy = ""; state.talk.pop(); if (!box.value) box.value = text; draw(e.message); });
  }

  // For Claude Code, which can also change the site's software: the server keeps the conversation until then
  function passOn() {
    var more = box.value.trim(), talk = state.talk.map(function (m) { return { role: m.role, text: m.text }; });
    if (more) talk.push({ role: "user", text: more });
    if (busy) return;
    busy = "Sending\u2026"; draw();
    call("send", { page: location.pathname, messages: talk }).then(function () {
      busy = "";
      if (more) { state.talk.push({ role: "user", text: more }); box.value = ""; }
      state.talk.push({ role: "assistant", text: "Saved for Claude. Next time you write to Claude Code, ask it to check the requests from the lecture site." });
      state.sent = state.talk.length;
      keep(); draw();
    }).catch(function (e) { busy = ""; draw(e.message); });
  }

  // ---- Publish and undo. Then wait until the site has been rebuilt, and show the real page
  // This page, and the search index, which has the text of every slide (the change may be on another page)
  function live() {
    return Promise.all([location.pathname, asset("search.json")].map(function (u) {
      return fetch(u, { credentials: "same-origin", cache: "no-store" }).then(function (r) { return r.ok ? r.text() : Promise.reject(r.status); });
    })).then(function (t) { return t.join(""); }).catch(function () { return ""; });
  }
  function change(what, body, words) {
    var before;
    busy = words; draw();
    return live().then(function (t) { before = t; return call(what, body); }).then(function () {
      forget();
      busy = "Saved. The site is being rebuilt, which takes about a minute. You can leave this page."; draw();
      var started = Date.now();
      (function look() {
        setTimeout(function () {
          live().then(function (t) {
            if (t && before && t !== before) {
              try { sessionStorage.setItem(KEY + ":said", what === "publish" ? "The new version is live." : "The change was undone, and the site is up to date."); } catch (e) {}
              location.href = location.pathname;
            } else if (Date.now() - started > 180000) { busy = ""; draw("It was saved, but I can't see the change on the site yet. Reload the page to check. If it still isn't there, look at the Actions tab of the repository on GitHub."); }
            else look();
          });
        }, 5000);
      })();
    }).catch(function (e) { busy = ""; draw(e.message); });
  }
  function publish() { if (!busy) change("publish", { draft: draftId }, "Publishing\u2026"); }
  function undoButton() {
    var mine = bar;
    call("last").then(function (it) {
      if (!it.sha || busy || mine.childNodes.length || state.draft) return;
      var b = button("other", "Undo the last published change", function () {
        mine.textContent = "";
        mine.appendChild(el("span", "", "Undo the change to " + it.what + (it.request ? " (\u201c" + it.request.slice(0, 160) + "\u201d)" : "") + "?"));
        mine.appendChild(button("send", "Undo it", function () { change("undo", { sha: it.sha }, "Undoing\u2026"); }));
        mine.appendChild(button("other", "Cancel", function () { draw(); }));
      });
      b.title = it.what + ", " + new Date(it.when * 1000).toLocaleString();
      mine.appendChild(b); mine.hidden = false;
    }).catch(function () {});
  }

  // ---- Start
  if (draftId) {   // moving to another slide stays in the draft
    ["next", "prev"].forEach(function (k) { var v = document.body.dataset[k]; if (v && /^page-/.test(v)) document.body.dataset[k] = v + "?preview=" + draftId; });
    document.querySelectorAll('nav a[href^="page-"]').forEach(function (a) { a.href = a.getAttribute("href") + "?preview=" + draftId; });
    document.body.insertBefore(el("div", "edit-draft", "Draft: only you can see this version"), document.body.firstChild);
  }
  fetch("/edit/status", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (s) {
      if (!s.ok) return;
      opener = button("btn edit-open", "Modify this page", show);
      opener.title = "Only you can see this button";
      var row = document.querySelector("nav.top"), spot = row && el("div", "chat-open");
      if (row) { opener.classList.add("in-row"); spot.appendChild(opener); row.insertBefore(spot, row.lastElementChild); }
      else document.body.appendChild(opener);
      var said = null;
      try { said = sessionStorage.getItem(KEY + ":said"); sessionStorage.removeItem(KEY + ":said"); } catch (e) {}
      if (draftId && state.draft) show();
      else if (said) { show(); log.appendChild(el("div", "msg assistant edit-ok", said)); }
    }).catch(function () {});
})();
