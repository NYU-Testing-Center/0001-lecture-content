// Exercise solutions and a timer, for the instructor only. The solutions are not in these pages or in this
// repository: the server keeps them in /solutions/ and refuses everyone else (403), and
// then nothing is shown. They start closed, so they stay hidden on a projector until clicked.
(function () {
  if (!/^https?:$/.test(location.protocol)) return;
  var numbers = [];
  document.querySelectorAll("article.text [data-exercise]").forEach(function (el) {
    var id = el.getAttribute("data-exercise");
    if (numbers.indexOf(id) < 0) numbers.push(id);
  });
  if (!numbers.length) return;
  // Time since the slide was loaded (also when the browser brings the page back with Back or Next)
  var started = Date.now();
  try {  // going in or out of full screen loads the slide again: carry on from the same time (pages.js)
    var before = JSON.parse(sessionStorage.getItem("nb2pages:timer") || "null");
    sessionStorage.removeItem("nb2pages:timer");
    if (before && before.page === document.body.dataset.page && Date.now() - before.at < 10000) started = before.started;
  } catch (e) {}
  window.nb2pagesStarted = started;
  window.addEventListener("pageshow", function (e) { if (e.persisted) window.nb2pagesStarted = started = Date.now(); });
  function showTimer() {
    var timer = document.createElement("div");
    timer.className = "exercise-timer";
    timer.setAttribute("role", "timer");
    timer.title = "Time since this slide was loaded (instructor only)";
    function tick() {
      var s = Math.floor((Date.now() - started) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
      timer.textContent = (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s % 60 < 10 ? "0" : "") + s % 60;
    }
    tick();
    setInterval(tick, 250);
    document.body.appendChild(timer);
  }

  // How many students have clicked Save & Grade on this exercise. The server asks PrairieLearn and sends back
  // only the numbers, and only to the instructor. Until it answers, nothing is shown.
  function showCount() {
    var link = document.querySelector('article.text a[href*="/assessment/"]');
    var m = link && /course_instance\/(\d+)\/assessment\/(\d+)/.exec(link.href);
    if (!m) return;
    var url = "/progress/" + m[1] + "/" + m[2] + "?q=" + encodeURIComponent(numbers[0]);
    var box = null;
    function ask() {
      if (document.hidden) return setTimeout(ask, 2000);
      fetch(url, { credentials: "same-origin", cache: "no-store", redirect: "error" })
        .then(function (r) { return r.json(); })
        .then(function (n) {
          if (typeof n.today !== "number") throw new Error(n.error);
          if (!box) {
            box = document.createElement("div");
            box.className = "exercise-count";
            document.body.appendChild(box);
          }
          box.classList.remove("old");
          box.textContent = n.today + " submitted";
          box.title = "Students who clicked Save & Grade on this exercise today: " + n.today + ". On any day: " + n.all + ". (instructor only)";
        })
        .catch(function (e) {
          if (!box) return;
          box.classList.add("old");
          box.title = "Not up to date: " + (e.message || "no answer");
        })
        .then(function () { setTimeout(ask, box ? 5000 : 30000); });
    }
    ask();
  }

  var lecture = document.body.getAttribute("data-page").split("/")[0];

  // "python", "sql", or null on a slide without a runnable box
  function boxLang() {
    var o = document.getElementById("original");
    return o ? JSON.parse(o.textContent).lang || "python" : null;
  }
  // Put the solution in the slide's runnable box; make a box first if the slide has none.
  function copyDown(run) {
    if (window.nb2pagesLoad) return window.nb2pagesLoad(run[boxLang()]);
    window.nb2pagesReady = function () { window.nb2pagesReady = null; window.nb2pagesLoad(run[boxLang()]); };
    if (boxLang()) return;  // the editor is still loading
    var made = document.createElement("div");
    made.innerHTML =
      '<section class="code"><div class="code-bar"><span class="lang">Python</span>' +
      '<button type="button" id="run" class="run" title="Run this code (Shift+Enter)" disabled>&#9654; Run</button>' +
      '<button type="button" id="stop" class="stop" hidden>&#9632; Stop</button><span id="status" class="status"></span>' +
      '<span class="spacer"></span><label class="keys" title="Editing keys">Keys <select id="keymode">' +
      '<option value="standard">Standard</option><option value="vim">Vim</option><option value="emacs">Emacs</option></select></label>' +
      '<button type="button" id="copy">Copy to clipboard</button>' +
      '<button type="button" id="reset" title="Undo your edits and restore the solution">Reset</button></div>' +
      '<div id="editor"></div><div id="keystatus" class="keystatus" aria-live="polite"></div></section>' +
      '<div id="output" class="output" hidden><div class="term-bar" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span>' +
      '<span class="term-title">Terminal &mdash; python3 main.py</span></div><div id="out" class="out"></div></div>';
    var data = document.createElement("script");
    data.type = "application/json";
    data.id = "original";
    data.textContent = JSON.stringify({ code: run.python.code, files: run.python.files, setup: [], unsaved: true });
    made.appendChild(data);
    document.querySelector("article.text").after(made);
    window.nb2pagesBox();
  }

  fetch("/solutions/" + lecture + ".json", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (answers) {
      if (lecture !== "review") { showTimer(); showCount(); }  // review questions are worked through together
      var article = document.querySelector("article.text");
      numbers.forEach(function (n) {
        if (!answers[n]) return;
        var box = document.createElement("details");
        box.className = "solution";
        var head = document.createElement("summary");
        head.textContent = "Solution ";
        var note = document.createElement("span");
        note.textContent = "(instructor only)";
        head.appendChild(note);
        var body = document.createElement("div");
        body.innerHTML = answers[n].html;
        var run = answers[n].run;
        if (run && (!boxLang() || run[boxLang()])) {
          var copy = document.createElement("button");
          copy.type = "button";
          copy.className = "copy-down";
          copy.textContent = "Copy to the runnable box \u2193";
          copy.addEventListener("click", function () { copyDown(run); });
          body.insertBefore(copy, body.firstChild);
        }
        box.appendChild(head);
        box.appendChild(body);
        article.appendChild(box);
      });
    })
    .catch(function () {});
})();
