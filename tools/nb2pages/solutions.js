// Exercise solutions, for the instructor only. They are not in these pages or in this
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
