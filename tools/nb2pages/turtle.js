// Draws what turtle.py sends, step by step, on a canvas in the page's output.
// turtlePicture(place) -> {add(steps), stop()}; place(element) puts the canvas on the page.
window.turtlePicture = function (place) {
  var queue = [], items = [], turtles = {}, W = 600, H = 450, bg = "white", tracer = 1;
  var canvas = null, ctx, paper, pen, dirty = false, frame = 0, last = 0;
  var part = null;  // the step being animated: {op, done (0..1)}

  function size() {
    var r = Math.max(2, window.devicePixelRatio || 1);
    [canvas, paper].forEach(function (c) { c.width = W * r; c.height = H * r; });
    canvas.style.width = W + "px";
    canvas.style.aspectRatio = W + " / " + H;
    // x to the right, y up, (0, 0) in the middle
    [ctx, pen].forEach(function (c) { c.setTransform(r, 0, 0, -r, W / 2 * r, H / 2 * r); c.lineCap = c.lineJoin = "round"; });
    dirty = true;
  }
  function init(w, h, color) {
    canvas = document.createElement("canvas");
    canvas.className = "turtle";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Turtle drawing");
    paper = document.createElement("canvas");
    ctx = canvas.getContext("2d"); pen = paper.getContext("2d");
    W = w; H = h; bg = color; items = []; turtles = {}; tracer = 1;
    size();
    place(canvas);
  }

  function line(c, x0, y0, x1, y1, color, width) {
    c.strokeStyle = color; c.lineWidth = width;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  }
  function polygon(c, pts) {
    c.beginPath();
    pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
    c.closePath();
  }
  // The turtle's shapes point up, like the ones in Python's turtle module.
  var SHAPES = {
    arrow: [[-10, 0], [10, 0], [0, 10]],
    circle: null,
    classic: [[0, 0], [-5, -9], [0, -7], [5, -9]],
    square: [[10, -10], [10, 10], [-10, 10], [-10, -10]],
    triangle: [[10, -5.77], [0, 11.55], [-10, -5.77]],
    turtle: [[0, 16], [-2, 14], [-1, 10], [-4, 7], [-7, 9], [-9, 8], [-6, 5], [-7, 1], [-5, -3], [-8, -6], [-6, -8], [-4, -5],
             [0, -7], [4, -5], [6, -8], [8, -6], [5, -3], [7, 1], [6, 5], [9, 8], [7, 9], [4, 7], [1, 10], [2, 14]]
  };
  function sprite(c, t) {
    if (t.shape === "blank") return;
    c.save();
    c.translate(t.x, t.y);
    c.rotate((t.h - 90) * Math.PI / 180);
    c.scale(t.sx, t.sy);
    if (t.shape === "circle") { c.beginPath(); c.arc(0, 0, 10, 0, 2 * Math.PI); } else polygon(c, SHAPES[t.shape]);
    c.restore();
    c.fillStyle = t.fill; c.fill();
    c.strokeStyle = t.pen; c.lineWidth = t.outline; c.stroke();
  }
  function paint(it) {
    var c = pen;
    if (it.type === "line") line(c, it.x0, it.y0, it.x1, it.y1, it.color, it.width);
    else if (it.type === "fill" && it.pts) { polygon(c, it.pts); c.fillStyle = it.color; c.fill("evenodd"); }
    else if (it.type === "dot") { c.beginPath(); c.arc(it.x, it.y, it.d / 2, 0, 2 * Math.PI); c.fillStyle = it.color; c.fill(); }
    else if (it.type === "stamp") sprite(c, it.turtle);
    else if (it.type === "text") {
      c.save(); c.translate(it.x, it.y); c.scale(1, -1);
      c.font = it.font; c.textAlign = it.align; c.textBaseline = "bottom"; c.fillStyle = it.color;
      var lines = it.text.split("\n");
      lines.forEach(function (s, i) { c.fillText(s, 0, (i + 1 - lines.length) * it.size * 1.2); });
      c.restore();
    }
  }
  function add(it) { items.push(it); if (!dirty) paint(it); }
  function repaint() {
    pen.fillStyle = bg; pen.fillRect(-W / 2, -H / 2, W, H);
    items.forEach(paint);
    dirty = false;
  }

  // Carry out one step completely.
  function apply(op) {
    var t = turtles[op[1]];
    switch (op[0]) {
      case "init": init(op[1], op[2], op[3]); break;
      case "size": W = op[1]; H = op[2]; size(); break;
      case "bg": bg = op[1]; dirty = true; break;
      case "tracer": tracer = op[1]; break;
      case "clearall": items = []; turtles = {}; bg = "white"; tracer = 1; dirty = true; break;
      case "clear": items = items.filter(function (i) { return i.id !== op[1]; }); dirty = true; break;
      case "state":
        turtles[op[1]] = { x: op[2], y: op[3], h: op[4], pen: op[5], fill: op[6], shape: op[7], sx: op[8], sy: op[9],
                           outline: op[10], visible: op[11] };
        break;
      case "move":
        if (op[6]) add({ type: "line", id: op[1], x0: op[2], y0: op[3], x1: op[4], y1: op[5], color: op[6], width: op[7] });
        if (t) { t.x = op[4]; t.y = op[5]; }
        break;
      case "turn": if (t) t.h = op[2] + op[3]; break;
      case "beginfill": add({ type: "fill", id: op[1] }); break;
      case "endfill":
        // The filled shape goes under the lines drawn since begin_fill().
        for (var i = items.length - 1; i >= 0; i--) {
          if (items[i].type === "fill" && items[i].id === op[1] && !items[i].pts) {
            items[i].color = op[2]; items[i].pts = op[3];
            if (!dirty) items.slice(i).forEach(paint);
            break;
          }
        }
        break;
      case "dot": add({ type: "dot", id: op[1], x: op[2], y: op[3], d: op[4], color: op[5] }); break;
      case "stamp": if (t) add({ type: "stamp", id: op[1], n: op[2], turtle: Object.assign({}, t) }); break;
      case "unstamp": items = items.filter(function (i) { return i.n !== op[2]; }); dirty = true; break;
      case "write":
        var px = op[8] * 4 / 3;
        add({ type: "text", id: op[1], x: op[2], y: op[3], text: op[4], color: op[5], align: op[6], size: px,
              font: (/italic/.test(op[9]) ? "italic " : "") + (/bold/.test(op[9]) ? "bold " : "") + px + "px '" + op[7].replace(/['\\]/g, "") + "', sans-serif" });
        break;
    }
  }
  function seconds(op) {
    if (op[0] === "move" && op[8]) return Math.hypot(op[4] - op[2], op[5] - op[3]) / op[8];
    if (op[0] === "turn" && op[4]) return Math.abs(op[3]) / (1.5 * op[4]);
    return 0;
  }

  function draw() {
    if (!canvas) return;
    if (dirty) repaint();
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(paper, 0, 0); ctx.restore();
    var moving = null;
    if (part) {
      var op = part.op, t = turtles[op[1]];
      if (op[0] === "move") {
        var x = op[2] + (op[4] - op[2]) * part.done, y = op[3] + (op[5] - op[3]) * part.done;
        if (op[6]) line(ctx, op[2], op[3], x, y, op[6], op[7]);
        if (t) moving = [t, Object.assign({}, t, { x: x, y: y })];
      } else if (t) moving = [t, Object.assign({}, t, { h: op[2] + op[3] * part.done })];
    }
    Object.keys(turtles).forEach(function (k) {
      var t = turtles[k];
      if (t.visible) sprite(ctx, moving && moving[0] === t ? moving[1] : t);
    });
  }

  function step(now) {
    frame = 0;
    var left = Math.min((now - last) / 1000, 0.1), started = performance.now(), show = true;
    last = now;
    // Fell behind (a hidden tab, say): catch up.
    if (queue.length > 5000) left = 1;
    while (queue.length) {
      var op = queue[0], s = seconds(op), done = part ? part.done : 0, need = s * (1 - done);
      if (need > left) { part = { op: op, done: done + left / s }; break; }
      left -= need;
      part = null;
      queue.shift();
      apply(op);
      if (op[0] === "update") { show = true; break; }
      if (!tracer) show = false;
      if (performance.now() - started > 30) break;
    }
    if (tracer || show || !queue.length) draw();
    if (queue.length) wake();
  }
  function wake() {
    if (frame) return;
    frame = requestAnimationFrame(step);
  }
  return {
    add: function (steps) {
      if (!queue.length) last = performance.now();
      // No spread: a long list would be too many arguments
      steps.forEach(function (s) { queue.push(s); });
      wake();
    },
    stop: function () { queue = []; part = null; if (frame) cancelAnimationFrame(frame); frame = 0; }
  };
};
