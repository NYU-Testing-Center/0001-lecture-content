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
  window.addEventListener("pageshow", function (e) { if (e.persisted) started = Date.now(); });
  function showTimer() {
    var timer = document.createElement("div");
    timer.className = "exercise-timer";
    timer.setAttribute("role", "timer");
    timer.title = "Time since this slide was loaded (only you can see this)";
    function tick() {
      var s = Math.floor((Date.now() - started) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
      timer.textContent = (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s % 60 < 10 ? "0" : "") + s % 60;
    }
    tick();
    setInterval(tick, 250);
    document.body.appendChild(timer);
  }

  var lecture = document.body.getAttribute("data-page").split("/")[0];

  fetch("/solutions/" + lecture + ".json", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (answers) {
      showTimer();
      var article = document.querySelector("article.text");
      numbers.forEach(function (n) {
        if (!answers[n]) return;
        var box = document.createElement("details");
        box.className = "solution";
        var head = document.createElement("summary");
        head.textContent = "Solution ";
        var note = document.createElement("span");
        note.textContent = "(only you can see this)";
        head.appendChild(note);
        var body = document.createElement("div");
        body.innerHTML = answers[n].html;
        box.appendChild(head);
        box.appendChild(body);
        article.appendChild(box);
      });
    })
    .catch(function () {});
})();
