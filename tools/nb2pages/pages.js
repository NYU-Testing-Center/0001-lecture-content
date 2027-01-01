// Shared script for the one-chunk-per-page lecture site.
(function () {
  var body = document.body;

  // Arrow keys / Page Up / Page Down move between pages, except while typing in the editor.
  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target;
    if (t && (t.closest && t.closest("#editor") || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
    if ((e.key === "ArrowRight" || e.key === "PageDown") && body.dataset.next) location.href = body.dataset.next;
    if ((e.key === "ArrowLeft" || e.key === "PageUp") && body.dataset.prev) location.href = body.dataset.prev;
  });

  // The time of day, and full screen (the button, or the F key), in the bar at the top of each slide.
  // Every slide is its own page, and a browser leaves full screen when the page changes. So the slides are
  // shown in a frame: the frame stays full screen while the pages inside it change.
  var full = document.documentElement.classList.contains("full");  // this page is in that frame
  var root = document.documentElement;
  var request = root.requestFullscreen || root.webkitRequestFullscreen;
  function goFull() {
    var box = document.createElement("div");
    box.className = "full-box";
    var frame = document.createElement("iframe");
    frame.id = "full-screen";
    frame.title = "Slides";
    frame.allow = "clipboard-write";
    box.appendChild(frame);
    document.body.appendChild(box);
    frame.addEventListener("load", function () { frame.contentWindow.focus(); });
    var showing = false;
    function isFull() { return document.fullscreenElement || document.webkitFullscreenElement; }
    function show() {
      if (showing) return;
      showing = true;
      box.classList.add("on");
      handOver(window);
      frame.src = location.href;
    }
    function changed() {
      if (isFull()) show();
      else if (showing) leave();
    }
    // Load the slide that was showing, with any edits to its code
    function leave() {
      var href = location.href;
      try { href = frame.contentWindow.location.href; handOver(frame.contentWindow); } catch (e) {}
      if (/^https?:/.test(href) && href !== location.href) location.href = href;
      else location.reload();
    }
    window.nb2pagesLeave = function () {
      if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else leave();
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("webkitfullscreenchange", changed);
    // Where the browser has no full screen (iPhones) or refuses it, the slides fill the window instead.
    try {
      var asked = request.call(box);
      if (asked && asked.catch) asked.catch(show);
    } catch (e) { return show(); }
    setTimeout(show, 1500);
  }
  // Keep the exercise timer (solutions.js) going when the same slide is loaded again
  function handOver(from) {
    if (!from.nb2pagesStarted) return;
    try { sessionStorage.setItem("nb2pages:timer", JSON.stringify({ page: from.document.body.dataset.page, started: from.nb2pagesStarted, at: Date.now() })); } catch (e) {}
  }
  function toggleFull() { if (full) parent.nb2pagesLeave(); else goFull(); }

  var bar = document.querySelector("body.slide > header");
  if (bar) {
    var time = document.createElement("span");
    time.className = "clock";
    time.title = "The time now";
    (function tick() {
      time.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      setTimeout(tick, 1000);
    })();
    bar.appendChild(time);
    if (full || window.parent === window) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "full-btn";
      btn.title = full ? "Leave full screen (F or Esc)" : "Full screen (F)";
      btn.setAttribute("aria-label", full ? "Leave full screen" : "Full screen");
      btn.innerHTML = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="' +
        (full ? "M7 2v5H2M13 2v5h5M7 18v-5H2M13 18v-5h5" : "M2 7V2h5M18 7V2h-5M2 13v5h5M18 13v5h-5") + '"/></svg>';
      btn.addEventListener("click", toggleFull);
      bar.appendChild(btn);
      document.addEventListener("keydown", function (e) {
        if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || !(/^f$/i.test(e.key) || full && e.key === "Escape")) return;
        var t = e.target;
        if (t && (t.closest && t.closest("#editor") || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
        toggleFull();
      });
    }
  }
  // Other sites open in a new tab, because many of them refuse to be shown in a frame
  if (full) document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (a && a.origin !== location.origin) { a.target = "_blank"; a.rel = "noopener"; }
  }, true);

  // The runnable box. solutions.js calls this too, for exercise slides that come without a box.
  window.nb2pagesBox = setUpBox;
  setUpBox();
  function setUpBox() {
  var host = document.getElementById("editor");
  if (!host || !window.require) return;

  var payload = JSON.parse(document.getElementById("original").textContent);
  var original = payload.code;
  var isSQL = payload.lang === "sql";
  // The key includes a hash of the slide's own code, so that a saved edit of an older example
  // doesn't turn up after the slide gets a new one.
  for (var hash = 5381, h = 0; h < original.length; h++) hash = (hash * 33 ^ original.charCodeAt(h)) >>> 0;
  var key = "nb2pages:" + body.dataset.page + (isSQL ? ":sql" : "") + ":" + hash.toString(36);
  var saved = null;
  // A solution copied into the box (instructor only) is never saved, so it can't turn up on a later visit.
  var mayKeep = !payload.unsaved && !/[?&]preview=/.test(location.search);  // nor in the page editor's preview (edit.js)
  var keep = mayKeep, setup = payload.setup;
  if (keep) try { saved = localStorage.getItem(key); } catch (e) {}

  // The editor is part of the site (vendor.py puts it there). Its worker needs a full address.
  var vendor = new URL("../assets/vendor/", location.href).href;
  var vs = new URL(window.MONACO_BASE, location.href).href;
  window.MonacoEnvironment = {
    getWorkerUrl: function () { return vs + "/base/worker/workerMain.js"; }
  };

  require.config({ paths: {
    vs: vs,
    "monaco-vim": vendor + "monaco-vim-0.4.2",
    "monaco-emacs": vendor + "monaco-emacs-0.3.0"
  } });
  require(["vs/editor/editor.main"], function () {
    var editor = monaco.editor.create(host, {
      value: saved !== null ? saved : original,
      language: isSQL ? "sql" : "python",
      theme: "vs",
      fontSize: full ? 23 : 18,
      lineHeight: full ? 34 : 27,
      tabSize: 4,
      insertSpaces: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      renderLineHighlight: "line",
      padding: { top: 12, bottom: 12 },
      fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace"
    });

    // Grow the editor with its content (up to 70% of the window), so short snippets stay short.
    function fit() {
      var h = Math.min(editor.getContentHeight(), Math.round(window.innerHeight * 0.7));
      host.style.height = Math.max(h, 4 * (full ? 34 : 27) + 24) + "px";
      editor.layout();
    }
    editor.onDidContentSizeChange(fit);
    fit();

    var resetBtn = document.getElementById("reset");
    function markEdited() {
      var edited = editor.getValue() !== original;
      resetBtn.disabled = !edited;
      host.classList.toggle("edited", edited);
    }
    editor.onDidChangeModelContent(function () {
      if (keep) try {
        if (editor.getValue() === original) localStorage.removeItem(key);
        else localStorage.setItem(key, editor.getValue());
      } catch (e) {}
      markEdited();
    });
    markEdited();

    resetBtn.addEventListener("click", function () {
      keep = mayKeep;
      payload.setup = setup;
      editor.setValue(original);
      editor.focus();
    });

    // Put a solution in the box. Unless it asks for the slide's setup, it is complete in itself,
    // so earlier slides' code isn't run first.
    window.nb2pagesLoad = function (run) {
      keep = false;
      payload.setup = run.setup ? setup : [];
      var have = (payload.files || []).map(function (f) { return f.path; });
      payload.files = (payload.files || []).concat((run.files || []).filter(function (f) { return have.indexOf(f.path) < 0; }));
      if (isSQL) { payload.prelude = run.prelude; payload.conn = run.conn; }
      editor.setValue(run.code);
      host.closest(".code").scrollIntoView({ behavior: "smooth", block: "start" });
      editor.focus();
    };
    if (window.nb2pagesReady) window.nb2pagesReady();

    var copyBtn = document.getElementById("copy");
    copyBtn.addEventListener("click", function () {
      navigator.clipboard.writeText(editor.getValue()).then(function () {
        copyBtn.textContent = "Copied";
        setTimeout(function () { copyBtn.textContent = "Copy to clipboard"; }, 1200);
      });
    });

    // Editing keys: standard by default; the "Keys" menu switches to Vim or Emacs, and the choice is remembered on every page.
    var keySelect = document.getElementById("keymode");
    var keyStatus = document.getElementById("keystatus");
    var keyMode = null;
    function setKeys(mode) {
      if (keyMode) { keyMode.dispose(); keyMode = null; }
      keyStatus.textContent = "";
      keyStatus.hidden = mode === "standard";
      try { localStorage.setItem("nb2pages:keymode", mode); } catch (e) {}
      if (mode === "vim") {
        require(["monaco-vim"], function (MonacoVim) {
          if (keySelect.value === "vim" && !keyMode) keyMode = MonacoVim.initVimMode(editor, keyStatus);
        });
      } else if (mode === "emacs") {
        require(["monaco-emacs"], function (MonacoEmacs) {
          if (keySelect.value !== "emacs" || keyMode) return;
          keyMode = new MonacoEmacs.EmacsExtension(editor);
          keyMode.onDidMarkChange(function (on) { keyStatus.textContent = on ? "Mark set" : ""; });
          keyMode.onDidChangeKey(function (k) { keyStatus.textContent = k; });
          keyMode.start();
        });
      }
    }
    var mode = "standard";
    try { mode = localStorage.getItem("nb2pages:keymode") || "standard"; } catch (e) {}
    if (!/^(vim|emacs|standard)$/.test(mode)) mode = "standard";
    keySelect.value = mode;
    keySelect.addEventListener("change", function () { setKeys(keySelect.value); editor.focus(); });
    setKeys(mode);

    // Shift+Enter or Cmd/Ctrl+Enter runs the code, as in Colab and Jupyter.
    // Caught in the capture phase so Vim/Emacs key handling never sees these keys.
    host.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        runner.run(editor.getValue());
      }
    }, true);
    if (runBtn) runBtn.addEventListener("click", function () { runner.run(editor.getValue()); });

    function idleTerminal() {
      if (!runBtn) return;
      if (runner.busy || (outputBox.hidden === false && !outputBox.classList.contains("idle"))) return;
      if (!isSQL && usesInput(editor.getValue())) {
        out.textContent = "";
        outputBox.hidden = false;
        outputBox.classList.add("idle");
        setTerminal(true);
        promptLine("");
        write("press \u25B6 Run (or Shift+Enter) to start the program", "hint");
      } else if (outputBox.classList.contains("idle")) {
        outputBox.hidden = true;
        outputBox.classList.remove("idle");
      }
    }
    idleTerminal();
    editor.onDidChangeModelContent(idleTerminal);
  });

  // ---- Running Python (Pyodide in a web worker) ---------------------------------
  var runBtn = document.getElementById("run");
  var stopBtn = document.getElementById("stop");
  var statusEl = document.getElementById("status");
  var outputBox = document.getElementById("output");
  var out = document.getElementById("out");
  var MAX_OUT = 200000; // characters kept in the console before truncating

  // The service worker answers input() requests; it lives one folder up (the site root).
  var swBase = new URL("../", location.href);
  var stdinUrl = null;
  var swReady = Promise.resolve();
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    swReady = navigator.serviceWorker.register(new URL("nb2pages-sw.js", swBase).href, { scope: swBase.href })
      .then(function () {
        if (navigator.serviceWorker.controller) return;
        return new Promise(function (resolve) {
          navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
          setTimeout(resolve, 3000);
        });
      })
      .then(function () {
        if (navigator.serviceWorker.controller) stdinUrl = new URL("__nb2pages_stdin__", swBase).href;
      })
      .catch(function () {});
  }

  // Programs that call input() run in a terminal-style window, so it's clear the student types there.
  function usesInput(code) { return /(^|[^\w.])input\s*\(/.test(code); }
  var terminal = false;
  function setTerminal(on) {
    terminal = on;
    outputBox.classList.toggle("terminal", on);
  }
  function promptLine(text) {
    write("$ ", "ps1");
    if (text) write(text, "cmd");
  }
  // Clicking anywhere in the terminal puts the cursor in the waiting input.
  outputBox.addEventListener("click", function () {
    var f = out.querySelector("input.stdin");
    if (f && window.getSelection().isCollapsed) f.focus();
  });

  function setStatus(text, cls) {
    statusEl.textContent = text;
    statusEl.className = "status" + (cls ? " " + cls : "");
  }

  // pandas tables (display(df)) and matplotlib figures
  function rich(m) {
    var box = document.createElement("div");
    box.className = m.type === "html" && /^<div class="sql(ok|err)"/.test(m.html) ? "plain" : "rich";
    if (m.type === "html") box.innerHTML = m.html;
    else { var img = document.createElement("img"); img.src = "data:image/png;base64," + m.png; img.alt = "Plot"; box.appendChild(img); }
    out.appendChild(box);
    if (!isSQL) outputBox.scrollTop = outputBox.scrollHeight;
  }

  // Turtle drawings (turtle.py in the worker, turtle.js here), one per run
  var picture = null;
  function turtle(steps) {
    if (!picture) {
      var box = document.createElement("div");
      box.className = "rich turtle";
      out.appendChild(box);
      // (replaceChildren: a program that is run again to answer input() starts over)
      picture = window.turtlePicture(function (canvas) { box.replaceChildren(canvas); });
    }
    picture.add(steps);
  }
  function stopTurtle() { if (picture) picture.stop(); picture = null; }

  function write(text, cls) {
    if (out.textContent.length > MAX_OUT) return;
    var span = document.createElement("span");
    if (cls) span.className = cls;
    var room = MAX_OUT - out.textContent.length;
    span.textContent = text.length > room ? text.slice(0, room) + "\n… output truncated …\n" : text;
    out.appendChild(span);
    if (!isSQL) outputBox.scrollTop = outputBox.scrollHeight;
  }

  var runner = {
    worker: null,
    code: "",
    answers: [],   // replay fallback: answers given so far in this run
    seed: 0,
    richCount: 0,  // tables/figures shown so far (replay skips these too)
    progLen: 0,    // characters of program output shown so far (not counting echoed input)
    loaded: false,
    busy: false,
    pendingInput: null,

    start: function () {
      var self = this;
      this.loaded = false;
      this.worker = new Worker(new URL("../assets/runner.js", location.href));
      this.worker.onmessage = function (e) { self.onMessage(e.data); };
      this.worker.onerror = function (e) {
        setStatus("Python failed to load (are you online?)", "err");
        runBtn.disabled = false;
        e.preventDefault && e.preventDefault();
      };
      setStatus(isSQL ? "Loading SQLite…" : "Loading Python…");
    },

    onMessage: function (m) {
      if (m.type === "ready") {
        this.loaded = true;
        runBtn.disabled = false;
        if (!this.busy) setStatus("");
        else setStatus("Running…", "busy");
      } else if (m.type === "status") {
        if (this.busy && !this.pendingInput) setStatus(m.text, "busy");
      } else if (m.type === "out") {
        this.progLen += m.text.length;
        write(m.text);
      } else if (m.type === "html" || m.type === "img") {
        this.richCount++;
        rich(m);
      } else if (m.type === "turtle") {
        turtle(JSON.parse(m.steps));
      } else if (m.type === "setup-error") {
        write("(The earlier code on page " + m.page + " that this example builds on raised an error:\n" +
              m.error.replace(/\n?$/, "\n") + ")\n", "err");
      } else if (m.type === "data") {
        if (window.nb2pagesData) window.nb2pagesData(m.data ? JSON.parse(m.data) : null);  // browse.js
      } else if (m.type === "input") {
        this.askInput(m.id);
      } else if (m.type === "need-input") {
        this.askInput(null);
      } else if (m.type === "done") {
        this.finish(m.ok ? null : m.error, m.ms, m.sqlErrors);
      }
    },

    run: function (code) {
      if (!runBtn || this.busy) return;
      var self = this;
      if (!this.worker) this.start();
      this.busy = true;
      this.code = code;
      this.answers = [];
      this.progLen = 0;
      this.richCount = 0;
      this.seed = Math.floor(Math.random() * 2147483647);
      stopTurtle();
      out.textContent = "";
      outputBox.hidden = false;
      outputBox.classList.remove("idle");
      setTerminal(!isSQL && usesInput(code));
      if (terminal) { promptLine("python3 main.py\n"); this.progLen = 0; }
      runBtn.disabled = true;
      stopBtn.hidden = false;
      setStatus(this.loaded ? "Running…" : (isSQL ? "Loading SQLite…" : "Loading Python…"), "busy");
      swReady.then(function () { self.send(); });
    },

    send: function () {
      this.worker.postMessage({
        type: "run", code: this.code, stdinUrl: stdinUrl,
        answers: this.answers, seed: this.seed, skip: this.progLen, skipRich: this.richCount,
        setup: payload.setup || [], browse: !!window.nb2pagesData,
        lang: payload.lang || "python", prelude: payload.prelude || "", conn: payload.conn || null,
        files: (payload.files || []).map(function (f) { return { path: f.path, url: new URL(f.url, location.href).href }; })
      });
    },

    askInput: function (id) {
      var self = this;
      var field = document.createElement("input");
      field.type = "text";
      field.className = "stdin";
      field.autocomplete = "off";
      field.spellcheck = false;
      field.addEventListener("input", function () { field.style.width = Math.max(field.value.length + 1, 2) + "ch"; });
      field.setAttribute("aria-label", "Input for the program");
      field.size = 24;
      out.appendChild(field);
      field.focus({ preventScroll: true });
      if (!isSQL) outputBox.scrollTop = outputBox.scrollHeight;
      setStatus("Waiting for input…", "busy");
      this.pendingInput = id || "replay";
      field.addEventListener("keydown", function (e) {
        if (e.key !== "Enter") return;
        e.preventDefault();
        var value = field.value;
        field.remove();
        write(value + "\n", "echo");
        self.pendingInput = null;
        setStatus("Running…", "busy");
        if (id && id !== "replay") {
          navigator.serviceWorker.controller.postMessage({ id: id, value: value });
        } else {
          // Replay fallback: run again from the top with every answer so far.
          self.answers.push(value);
          self.send();
        }
      });
    },

    finish: function (error, ms, sqlErrors) {
      this.busy = false;
      runBtn.disabled = false;
      stopBtn.hidden = true;
      if (error) {
        write(error.replace(/\n?$/, "\n"), "err");
        setStatus("Error", "err");
      } else {
        if (terminal) {
          if (out.textContent && !/\n$/.test(out.textContent)) write("\n");
          promptLine("");
          write(" ", "cursor");
        } else if (!out.textContent && !out.querySelector(".rich, .plain")) write("(no output)\n", "muted");
        var took = "Done in " + (ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " s");
        if (sqlErrors) setStatus(took + " \u00b7 " + sqlErrors + (sqlErrors === 1 ? " statement failed" : " statements failed"), "err");
        else setStatus(took, "ok");
      }
    },

    stop: function () {
      if (!this.busy) return;
      if (this.pendingInput && navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ id: this.pendingInput, cancel: true });
      }
      var field = out.querySelector("input.stdin");
      if (field) field.remove();
      this.pendingInput = null;
      stopTurtle();
      this.worker.terminate();
      this.worker = null;
      this.busy = false;
      write(terminal ? "^C\n" : "\n■ Stopped.\n", "err");
      if (terminal) { promptLine(""); write(" ", "cursor"); }
      stopBtn.hidden = true;
      setStatus("Stopped", "err");
      this.start(); // get a fresh Python ready for the next run
    }
  };

  if (!runBtn) return; // examples that can't run in a browser (MongoDB, turtle graphics, ...)
  stopBtn.addEventListener("click", function () { runner.stop(); });
  // Start loading Python in the background so the first Run is quick.
  // (The browser caches Pyodide after the first page, so later pages load faster.)
  runner.start();
  }
})();
