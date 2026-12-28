// Exercise solutions, for the instructor only. They are not in these pages or in this
// repository: the server keeps them in /solutions/ and refuses everyone else (403), and
// then nothing is shown. They start closed, so they stay hidden on a projector until clicked.
(function () {
  if (!/^https?:$/.test(location.protocol)) return;
  var links = document.querySelectorAll('article.text a[href*="/assessment/"]');
  var numbers = [];
  links.forEach(function (a) {
    var m = /\/assessment\/\d+#(\d+)$/.exec(a.getAttribute("href"));
    if (m && numbers.indexOf(m[1]) < 0) numbers.push(m[1]);
  });
  if (!numbers.length) return;
  var lecture = document.body.getAttribute("data-page").split("/")[0];

  fetch("/solutions/" + lecture + ".json", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (answers) {
      var article = document.querySelector("article.text");
      numbers.forEach(function (n) {
        if (!answers[n]) return;
        var box = document.createElement("details");
        box.className = "solution";
        var head = document.createElement("summary");
        head.textContent = numbers.length > 1 ? "Solution to Exercise " + n + " " : "Solution ";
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
