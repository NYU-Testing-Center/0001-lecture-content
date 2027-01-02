// "Ask a chatbot about this slide" and "Give feedback", in the row between Previous and Next. The questions go to our own
// server (/chat/), which adds the text of the slides and passes them to NYU's AI service. Nothing is shown where
// that server isn't there (a local preview, or someone who isn't signed in).
(function () {
  var row = document.querySelector("nav.top"), page = document.body.dataset.page;
  if (!row || !page || !/^https?:$/.test(location.protocol)) return;
  var KEY = "nb2pages:chat:" + page, talk = [], panel = null, waiting = false, canAsk = false;
  try { talk = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch (e) {}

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
  function post(what, body) {
    return fetch("/chat/" + what, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .catch(function () { throw new Error("The server can't be reached. Check your connection, or reload the page to sign in again."); })
      .then(function (a) { if (a.error) throw new Error(a.error); return a; });
  }

  // Simple Markdown, built from text nodes, so an answer can never put its own HTML on the page
  function inline(text, box) {
    text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/).forEach(function (part) {
      if (/^`.+`$/.test(part)) box.appendChild(el("code", "", part.slice(1, -1)));
      else if (/^\*\*.+\*\*$/.test(part)) inline(part.slice(2, -2), box.appendChild(el("strong")));
      else if (/^\*.+\*$/.test(part)) box.appendChild(el("em", "", part.slice(1, -1)));
      else if (part) box.appendChild(document.createTextNode(part));
    });
  }
  function markdown(text, box) {
    text.split(/^[ \t]*```[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|$(?![\s\S]))/m).forEach(function (part, i) {
      if (i % 2) {
        var lines = part.replace(/\s+$/, "").split("\n");
        var by = Math.min.apply(0, lines.filter(function (l) { return l.trim(); }).map(function (l) { return /^ */.exec(l)[0].length; }).concat(99));
        box.appendChild(el("pre")).appendChild(el("code", "", lines.map(function (l) { return l.slice(by); }).join("\n")));
        return;
      }
      var list = null, p = null;
      part.split("\n").forEach(function (line) {
        var item = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)/.exec(line);
        if (!line.trim()) { p = null; return; }
        if (item) {
          var tag = item[1] ? "ol" : "ul";
          if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); if (item[1]) list.start = +item[1]; box.appendChild(list); }
          inline(item[2], list.appendChild(el("li")));
          p = null;
        } else if (list && !p && /^\s{2,}/.test(line)) {
          var li = list.lastChild; li.appendChild(document.createTextNode(" ")); inline(line.trim(), li);
        } else {
          list = null;
          if (p) p.appendChild(document.createElement("br")); else p = box.appendChild(el("p"));
          inline(line.replace(/^#+\s+/, ""), p);
        }
      });
    });
  }

  // The student's own code and what it printed, so they can ask "why doesn't this work?"
  function work() {
    var out = {};
    var editor = window.monaco && monaco.editor.getEditors && monaco.editor.getEditors()[0];
    if (editor) out.code = editor.getValue();
    else {
      var cypher = Array.prototype.map.call(document.querySelectorAll(".cypher textarea"), function (t) { return t.value; });
      if (cypher.length) out.code = cypher.join("\n\n");
    }
    var shown = document.getElementById("output"), text = document.getElementById("out");
    if (shown && !shown.hidden && !shown.classList.contains("idle") && text) out.output = text.innerText.slice(-4000);
    return out;
  }

  function build() {
    panel = el("aside", "chat");
    panel.setAttribute("aria-label", "Ask a chatbot about this slide, or give feedback");
    var head = el("div", "chat-head"), tabs = {}, views = {};
    ["ask", "feedback"].forEach(function (k) {
      tabs[k] = button("", k === "ask" ? "Ask" : "Feedback", function () { panel.show(k); });
      if (k === "ask" && !canAsk) tabs[k].hidden = true;
      head.appendChild(tabs[k]);
      views[k] = el("div", "chat-view");
    });
    head.appendChild(el("span", "spacer"));
    var close = button("chat-close", "\u00d7", function () { panel.shut(); });
    close.setAttribute("aria-label", "Close");
    head.appendChild(close);
    panel.appendChild(head); panel.appendChild(views.ask); panel.appendChild(views.feedback);

    // ---- Ask
    var log = el("div", "chat-log"), form = el("form"), box = el("textarea"), send = el("button", "send", "Send");
    log.setAttribute("aria-live", "polite");
    box.rows = 2; box.maxLength = 4000; box.placeholder = "Ask a question about this slide"; box.setAttribute("aria-label", "Your question");
    send.type = "submit";
    form.appendChild(box); form.appendChild(send);
    var foot = el("p", "chat-note", "AI can make mistakes. Your questions aren't saved, and your instructor doesn't see them. ");
    var again = button("link", "Start over", function () { if (waiting) return; talk = []; keep(); draw(); box.focus(); });
    foot.appendChild(again);
    [log, form, foot].forEach(function (e) { views.ask.appendChild(e); });
    function keep() { try { sessionStorage.setItem(KEY, JSON.stringify(talk.slice(-20))); } catch (e) {} }
    function draw(problem) {
      log.textContent = "";
      if (!talk.length) log.appendChild(el("p", "chat-hello", "I can explain this slide, give another example, or help you find what's wrong with your code. For exercises, I give hints instead of the answer."));
      talk.forEach(function (m) {
        var b = log.appendChild(el("div", "msg " + m.role));
        if (m.role === "assistant") markdown(m.text, b); else b.textContent = m.text;
      });
      if (waiting) log.appendChild(el("div", "msg assistant thinking", "Thinking\u2026"));
      if (problem) log.appendChild(el("div", "chat-problem", problem));
      again.hidden = !talk.length;
      var last = log.lastChild;
      log.scrollTop = last.classList.contains("assistant") && !waiting ? Math.max(0, last.offsetTop - log.offsetTop - 60) : log.scrollHeight;
    }
    function go() {
      var text = box.value.trim();
      if (!text || waiting) return;
      box.value = ""; waiting = true; send.disabled = true;
      talk.push({ role: "user", text: text }); draw();
      var body = work(); body.page = page; body.messages = talk.slice(-11);
      post("ask", body).then(function (a) { waiting = false; talk.push({ role: "assistant", text: a.text }); keep(); draw(); })
        .catch(function (e) { waiting = false; talk.pop(); if (!box.value) box.value = text; draw(e.message); })
        .then(function () { send.disabled = false; });
    }
    form.addEventListener("submit", function (e) { e.preventDefault(); go(); });
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } });

    // ---- Feedback
    var fform = el("form", "chat-feedback"), ftext = el("textarea"), check = el("input"), label = el("label"), fsend = el("button", "send", "Send feedback"), said = el("p", "chat-said");
    fform.appendChild(el("p", "", "Is something on this slide wrong, unclear or missing? Your instructor reads all of the feedback."));
    ftext.rows = 6; ftext.maxLength = 5000; ftext.setAttribute("aria-label", "Your feedback");
    check.type = "checkbox"; label.appendChild(check); label.appendChild(document.createTextNode(" Don't include my name"));
    fsend.type = "submit"; said.setAttribute("role", "status");
    [ftext, label, fsend, said].forEach(function (e) { fform.appendChild(e); });
    fform.addEventListener("submit", function (e) {
      e.preventDefault();
      var text = ftext.value.trim();
      if (!text || fsend.disabled) return;
      fsend.disabled = true; said.className = "chat-said"; said.textContent = "Sending\u2026";
      post("feedback", { page: page, text: text, anonymous: check.checked })
        .then(function () { ftext.value = ""; said.textContent = "Thank you! Your feedback was sent."; })
        .catch(function (err) { said.className = "chat-said chat-problem"; said.textContent = err.message; })
        .then(function () { fsend.disabled = false; });
    });
    views.feedback.appendChild(fform);
    if (instructor) {
      var a = el("a", "", "Download all of the feedback"); a.href = "/chat/feedback.csv";
      var p = el("p", "chat-note"); p.appendChild(a); p.appendChild(document.createTextNode(" (instructor only)")); views.feedback.appendChild(p);
    }

    panel.show = function (k) {
      panel.hidden = false; document.body.classList.add("chatting");
      Object.keys(views).forEach(function (n) { views[n].hidden = n !== k; tabs[n].setAttribute("aria-pressed", n === k ? "true" : "false"); });
      if (k === "ask") { draw(); box.focus(); } else ftext.focus();
    };
    panel.shut = function () { panel.hidden = true; document.body.classList.remove("chatting"); if (opener) opener.focus(); };
    // Typing here must not change the slide, and Escape closes this panel, not full screen
    panel.addEventListener("keydown", function (e) { e.stopPropagation(); if (e.key === "Escape") panel.shut(); });
    document.body.appendChild(panel);
  }

  var instructor = false, opener = null;
  fetch("/chat/status", { credentials: "same-origin", cache: "no-store", redirect: "error" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (s) {
      canAsk = s.ask; instructor = s.instructor;
      var box = el("div", "chat-open");
      function add(k, text) { box.appendChild(button("btn", text, function (e) { opener = e.currentTarget; if (!panel) build(); panel.show(k); })); }
      if (canAsk) add("ask", "Ask a chatbot about this slide");
      add("feedback", "Give feedback");
      row.insertBefore(box, row.lastElementChild);
    }).catch(function () {});
})();
