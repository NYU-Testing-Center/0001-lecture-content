// Search all of the lectures: a button in the bar on each slide, a box on the contents pages, or press "/"
// or Ctrl+K (Command+K on a Mac). assets/search.json (write_search in nb2pages.py) has the text of every
// slide. It is loaded the first time that someone searches, and the searching happens in the browser.
(function () {
  if (!/^https?:$/.test(location.protocol)) return;
  var ROOT = new URL("..", document.currentScript.src).href, KEY = "nb2pages:search", SHOW = 60;
  var loading = null, dialog = null, box, list, said, current = -1;
  var SMALL = /^(a|an|and|are|do|does|for|how|i|in|is|it|of|on|or|the|to|use|what|with)$/;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // Lower case without accents, one character for each character, so that positions still match the original
  function fold(s) {
    return Array.prototype.map.call(s, function (c) {
      var d = c.normalize("NFD")[0].toLowerCase();
      return d.length === 1 ? d : c;
    }).join("");
  }
  function load() {
    return loading = loading || fetch(ROOT + "assets/search.json", { credentials: "same-origin" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) {
        return d.slides.map(function (s, i) {
          return { url: s[0], lecture: d.lectures[s[1]], title: s[2], text: s[3], code: s[4], at: i,
                   t: fold(s[2]), x: fold(s[3]), c: fold(s[4]), l: fold(d.lectures[s[1]]) };
        });
      }).catch(function (e) { loading = null; throw e; });
  }

  // Where a word starts in the text: at the start of a word ("join" finds "joins" but not "rejoin"), or anywhere
  function find(word, text, anywhere, from) {
    var i = text.indexOf(word, from || 0);
    while (!anywhere && i > 0 && /[a-z0-9]/.test(word[0]) && /[a-z0-9]/.test(text[i - 1])) i = text.indexOf(word, i + 1);
    return i;
  }
  function whole(word, text, i) { return !/[a-z0-9]/.test(text[i + word.length] || " "); }
  function terms(q) {
    var all = (q.match(/"[^"]+"|\S+/g) || []).map(function (w) { return w.replace(/^"|"$/g, "").trim(); }).filter(Boolean);
    var main = all.filter(function (w) { return !SMALL.test(w); });
    return main.length ? main : all;
  }
  function score(s, words, phrase, anywhere) {
    var total = 0;
    for (var k = 0; k < words.length; k++) {
      var w = words[k], best = 0, i;
      if ((i = find(w, s.t, anywhere)) >= 0) best += whole(w, s.t, i) ? 12 : 8;
      if ((i = find(w, s.x, anywhere)) >= 0) best += (whole(w, s.x, i) ? 3 : 2) + (find(w, s.x, anywhere, i + 1) >= 0 ? 1 : 0);
      if ((i = find(w, s.c, anywhere)) >= 0) best += whole(w, s.c, i) ? 3 : 2;
      if (find(w, s.l, anywhere) >= 0) best += 1;
      if (!best) return 0;
      total += best;
    }
    if (phrase.indexOf(" ") > 0) {
      if (find(phrase, s.t) >= 0) total += 15;
      if (find(phrase, s.x) >= 0 || find(phrase, s.c) >= 0) total += 6;
    }
    return total;
  }
  function search(slides, q) {
    var phrase = fold(q).replace(/\s+/g, " ").trim(), words = terms(phrase), found = [];
    phrase = phrase.replace(/"/g, "");
    [false, true].forEach(function (anywhere) {
      if (found.length || !words.length) return;
      slides.forEach(function (s) { var n = score(s, words, phrase, anywhere); if (n) found.push([n, s]); });
      found.anywhere = anywhere;
    });
    found.sort(function (a, b) { return b[0] - a[0] || a[1].at - b[1].at; });
    return { words: words, found: found.map(function (f) { return f[1]; }), anywhere: found.anywhere };
  }

  // The text with the words marked, built from text nodes
  function mark(parent, text, words, anywhere) {
    var low = fold(text), at = 0;
    while (at < text.length) {
      var next = -1, len = 0;
      words.forEach(function (w) {
        var i = find(w, low, anywhere, at);
        if (i >= 0 && (next < 0 || i < next || (i === next && w.length > len))) { next = i; len = w.length; }
      });
      if (next < 0) break;
      parent.appendChild(document.createTextNode(text.slice(at, next)));
      parent.appendChild(el("mark", "", text.slice(next, next + len)));
      at = next + len;
    }
    parent.appendChild(document.createTextNode(text.slice(at)));
    return parent;
  }
  // The part of the slide around the first word that was found in it
  function piece(s, words, anywhere) {
    var from = [[s.text, s.x, ""], [s.code, s.c, "src"]], out = null;
    from.forEach(function (f) {
      var hits = words.map(function (w) { return find(w, f[1], anywhere); }).filter(function (i) { return i >= 0; });
      if (hits.length && (!out || hits.length > out.n)) out = { n: hits.length, text: f[0], at: Math.min.apply(0, hits), cls: f[2] };
    });
    out = out || { text: s.text || s.code, at: 0, cls: s.text ? "" : "src" };
    var a = Math.max(0, out.at - 60);
    if (a) a = out.text.indexOf(" ", a) + 1 || a;
    var b = Math.min(out.text.length, a + 180);
    return { cls: out.cls, text: (a ? "\u2026 " : "") + out.text.slice(a, b) + (b < out.text.length ? "\u2026" : "") };
  }

  function choose(i) {
    var items = list.querySelectorAll("a");
    if (items[current]) items[current].classList.remove("on");
    current = Math.max(-1, Math.min(items.length - 1, i));
    if (items[current]) { items[current].classList.add("on"); items[current].scrollIntoView({ block: "nearest" }); }
    if (items[current]) box.setAttribute("aria-activedescendant", items[current].id); else box.removeAttribute("aria-activedescendant");
  }
  function update() {
    var q = box.value;
    try { sessionStorage.setItem(KEY, q); } catch (e) {}
    if (!q.trim()) { list.textContent = ""; current = -1; said.textContent = "Search the text and the code of every slide."; return; }
    if (!list.firstChild) said.textContent = "Searching\u2026";
    load().then(function (slides) {
      if (q !== box.value) return;  // more was typed while the slides were loading
      var r = search(slides, q), n = r.found.length;
      list.textContent = ""; current = -1; list.scrollTop = 0;
      r.found.slice(0, SHOW).forEach(function (s, i) {
        var a = list.appendChild(el("a")), p = piece(s, r.words, r.anywhere);
        a.href = ROOT + s.url; a.id = "found-" + i; a.setAttribute("role", "option");
        a.appendChild(el("span", "where", s.lecture));
        mark(a.appendChild(el("strong")), s.title, r.words, r.anywhere);
        mark(a.appendChild(el("span", "piece " + p.cls)), p.text, r.words, r.anywhere);
      });
      said.textContent = !n ? "Nothing found. Check the spelling, or try fewer words."
        : n > SHOW ? "The best " + SHOW + " of " + n + " results" : n === 1 ? "1 result" : n + " results";
      if (n) choose(0);
    }).catch(function () { said.textContent = "The search couldn't be loaded. Check your connection, or reload the page to sign in again."; });
  }

  function open() {
    if (!dialog) {
      dialog = el("dialog", "search");
      dialog.setAttribute("aria-label", "Search the lectures");
      var head = dialog.appendChild(el("div", "search-head"));
      box = head.appendChild(el("input")); box.type = "search"; box.placeholder = "Search all of the lectures";
      box.setAttribute("aria-label", "Search all of the lectures"); box.setAttribute("role", "combobox");
      box.setAttribute("aria-controls", "found"); box.setAttribute("aria-expanded", "true");
      box.autocomplete = "off"; box.spellcheck = false; box.setAttribute("autocapitalize", "off"); box.enterKeyHint = "go";
      var close = head.appendChild(el("button", "", "Close")); close.type = "button";
      close.addEventListener("click", function () { dialog.close(); });
      said = dialog.appendChild(el("p", "search-said")); said.setAttribute("role", "status");
      list = dialog.appendChild(el("div", "found")); list.id = "found"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Results");
      box.addEventListener("input", update);
      dialog.addEventListener("keydown", function (e) {
        e.stopPropagation();  // the arrow keys change slides otherwise
        if (e.target !== box || e.isComposing) return;
        if (e.key === "ArrowDown") { e.preventDefault(); choose(current + 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); choose(Math.max(0, current - 1)); }
        else if (e.key === "Enter" && list.children[current]) { e.preventDefault(); list.children[current].click(); }
        else if (e.key === "Escape") { e.preventDefault(); dialog.close(); }  // the first Esc would only clear the box
      });
      list.addEventListener("click", function (e) {  // a result on this same page (a section of the syllabus)
        if (e.target.closest("a") && !e.metaKey && !e.ctrlKey && !e.shiftKey) dialog.close();
      });
      dialog.addEventListener("click", function (e) { if (e.target === dialog) dialog.close(); });
      document.body.appendChild(dialog);
    }
    if (dialog.open) return;
    var before = ""; try { before = sessionStorage.getItem(KEY) || ""; } catch (e) {}
    box.value = before;
    dialog.showModal(); box.focus(); box.select(); update();
  }

  document.addEventListener("keydown", function (e) {
    var typing = e.target.closest && e.target.closest("input, textarea, select, [contenteditable], .monaco-editor");
    if ((e.key === "k" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !(typing && !e.metaKey)) ||
        (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); open(); }
  });

  var ICON = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
  var bar = document.querySelector("body.slide > header"), b = el("button", bar ? "find" : "find-box");
  b.type = "button"; b.innerHTML = ICON; b.title = "Search all of the lectures ( / )";
  b.addEventListener("click", open);
  if (bar) {
    b.setAttribute("aria-label", "Search all of the lectures");
    bar.insertBefore(b, bar.querySelector(".start"));
  } else {
    b.appendChild(el("span", "", "Search all of the lectures")); b.appendChild(el("kbd", "", "/"));
    var h1 = document.querySelector("main.toc h1"), first = document.querySelector("main.toc .subtitle") || h1;
    if (first) first.parentNode.insertBefore(b, first.nextSibling);
  }
})();
