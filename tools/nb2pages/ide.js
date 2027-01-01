// The instructor's link from a slide that uses SQLite to the same database in the database IDE (CloudBeaver, at /db/).
// The server answers /db/_status only for the instructor, so nobody else sees the link.
(function () {
  var place = document.querySelector("p.ide");
  if (!place) return;
  fetch("/db/_status", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function () {
      (place.dataset.db || "").split(",").forEach(function (name) {
        var a = document.createElement("a");
        a.className = "btn";
        a.href = "/db/" + (name ? "?db=" + encodeURIComponent(name) : "");
        a.target = "database-ide";   // one tab, used again by the next slide
        a.textContent = name ? "Open " + name + " in the database IDE" : "Open the database IDE";
        a.title = "Only you can see this link";
        place.appendChild(a);
      });
      place.hidden = false;
    }).catch(function () {});
})();
