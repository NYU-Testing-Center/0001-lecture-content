// Signed-in badge for the hosted lecture site: shows the Google photo of whoever is
// signed in, with their name, email and a Sign out link in a small menu.
// It asks the server's /_me endpoint (Google userinfo, behind the sign-in proxy);
// anywhere else (a local file, a codespace preview) that fails and nothing is shown.
(function () {
  if (!/^https?:$/.test(location.protocol)) return;

  var css = [
    ".acct{position:relative;display:inline-flex;align-items:center;font-size:16px;line-height:1}",
    ".acct.floating{position:fixed;top:12px;right:14px;z-index:50}",
    ".acct-btn{width:32px;height:32px;padding:0;border:2px solid #fff;border-radius:50%;overflow:hidden;cursor:pointer;",
    "background:#3a0460;color:#fff;font:600 15px/28px -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
    "box-shadow:0 1px 3px rgba(0,0,0,.25)}",
    ".acct.floating .acct-btn{border-color:#e4dcec}",
    ".acct-btn img{width:100%;height:100%;object-fit:cover;display:block}",
    ".acct-btn:focus-visible{outline:3px solid #f5c518;outline-offset:2px}",
    ".acct-menu{position:absolute;top:40px;right:0;min-width:230px;padding:12px 14px;background:#fff;color:#241c2c;",
    "border:1px solid #e4dcec;border-radius:10px;box-shadow:0 6px 24px rgba(36,28,44,.18);text-align:left}",
    ".acct-menu[hidden]{display:none}",
    ".acct-name{font-weight:700;font-size:15px;margin-bottom:3px}",
    ".acct-email{color:#6b6478;font-size:13px;margin-bottom:10px;word-break:break-all}",
    ".acct-menu a{color:#57068c;font-size:14px;font-weight:600;text-decoration:none}",
    ".acct-menu a:hover{text-decoration:underline}"
  ].join("");

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function render(info) {
    var style = el("style");
    style.textContent = css;
    document.head.appendChild(style);

    var name = info.name || info.given_name || info.email.split("@")[0];
    var wrap = el("div", "acct");
    var btn = el("button", "acct-btn");
    btn.type = "button";
    btn.title = "Signed in as " + info.email;
    btn.setAttribute("aria-label", "Account: " + info.email);
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");

    var initial = (name.trim()[0] || "?").toUpperCase();
    if (info.picture) {
      var img = document.createElement("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";   // Google photo links refuse some referrers
      img.src = info.picture;
      img.onerror = function () { btn.textContent = initial; };
      btn.appendChild(img);
    } else {
      btn.textContent = initial;
    }

    var menu = el("div", "acct-menu");
    menu.hidden = true;
    menu.appendChild(el("div", "acct-name", name));
    menu.appendChild(el("div", "acct-email", info.email));
    var out = el("a", null, "Sign out");
    out.href = "/oauth2/sign_out";
    menu.appendChild(out);

    function setOpen(open) {
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    }
    btn.addEventListener("click", function (e) { e.stopPropagation(); setOpen(menu.hidden); });
    document.addEventListener("click", function (e) { if (!wrap.contains(e.target)) setOpen(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });

    wrap.appendChild(btn);
    wrap.appendChild(menu);

    var header = document.querySelector("body > header");
    if (header) {
      header.appendChild(wrap);          // lecture pages: right end of the purple bar
    } else {
      wrap.className += " floating";     // contents pages: top-right corner
      document.body.appendChild(wrap);
    }
  }

  function json(url) {
    return fetch(url, { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
  }

  // Name and photo from /_me; if Google can't be reached, fall back to the proxy's
  // own record of the email (shown with an initial instead of a photo).
  json("/_me")
    .catch(function () { return json("/oauth2/userinfo"); })
    .then(function (info) { if (info && info.email) render(info); })
    .catch(function () {});
})();
