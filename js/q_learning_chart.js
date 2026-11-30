// =====================================================================
// Learning graph: the score of every iteration (QTrainer.history), a
// moving average to show the trend, and a marker at each milestone
// iteration (the ones with a play button). Drawn on a <canvas>, no libraries.
// Hover a point to see that iteration's numbers.
// =====================================================================

function QChart(wrap, dataTable) {
  this.canvas  = wrap.querySelector("canvas");
  this.tooltip = wrap.querySelector(".q-tooltip");
  this.ctx     = this.canvas.getContext("2d");
  this.table   = dataTable;      // <tbody> of the "show data" table

  this.history    = [];
  this.xMax       = 100;         // the graph always has room up to this iteration
  this.milestones = [];
  this.window     = 100;         // moving average over this many iterations
  this.hover      = null;        // index into history under the mouse
  this.points     = [];          // where each dot was drawn, for hover
  this.pending    = false;
  this.rows       = 0;

  this.pad = { left: 52, right: 14, top: 22, bottom: 34 };

  var self = this;
  this.canvas.addEventListener("mousemove", function (event) { self.onMove(event); });
  this.canvas.addEventListener("mouseleave", function () { self.setHover(null); });
  window.addEventListener("resize", function () { self.requestDraw(); });

  this.requestDraw();
}

QChart.colors = {
  dot:    "rgba(0, 0, 0, 0.35)",        // see-through black: crowded areas get darker
  dotHi:  "#000",
  line:   "#f67c5f",                    // the game's accent orange
  grid:   "#eee4da",
  axis:   "#bbada0",
  text:   "#776e65"
};

// history: QTrainer.history. xMax: how far the x axis reaches at least.
QChart.prototype.update = function (history, xMax, milestones) {
  this.history    = history;
  this.xMax       = Math.max(xMax, history.length, 10);
  this.milestones = milestones || [];
  this.syncTable();
  this.requestDraw();
};

// Redraw at most once per frame, however many iterations just finished
QChart.prototype.requestDraw = function () {
  if (this.pending) return;
  var self = this;
  this.pending = true;
  window.requestAnimationFrame(function () {
    self.pending = false;
    self.draw();
  });
};

// Round a maximum up to a tidy axis end and pick tick spacing
QChart.niceScale = function (max) {
  if (max <= 0) return { max: 1000, step: 250 };
  var rough = max / 4;
  var power = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
  var steps = [1, 2, 2.5, 5, 10];
  var step = power * 10;
  for (var i = 0; i < steps.length; i++) {
    if (steps[i] * power >= rough) { step = steps[i] * power; break; }
  }
  return { max: Math.ceil(max / step) * step, step: step };
};

QChart.prototype.movingAverage = function () {
  var scores = this.history.map(function (h) { return h.score; });
  var size = this.window;

  return scores.map(function (_, i) {
    var from = Math.max(0, i - size + 1), sum = 0;
    for (var j = from; j <= i; j++) sum += scores[j];
    return sum / (i - from + 1);
  });
};

QChart.prototype.draw = function () {
  var canvas = this.canvas, ctx = this.ctx, c = QChart.colors;

  // Match the canvas to its size on screen (sharp on high-density screens)
  var width  = canvas.clientWidth;
  var height = canvas.clientHeight;
  var ratio  = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width  = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  var pad = this.pad;
  var plotW = width - pad.left - pad.right;
  var plotH = height - pad.top - pad.bottom;
  var history = this.history;

  var top = history.reduce(function (m, h) { return Math.max(m, h.score); }, 0);
  var scale = QChart.niceScale(top);

  var self = this;
  function x(iteration) { return pad.left + (iteration - 1) / (self.xMax - 1) * plotW; }
  function y(score) { return pad.top + plotH - score / scale.max * plotH; }

  ctx.font = "12px 'Clear Sans', 'Helvetica Neue', Arial, sans-serif";
  ctx.lineWidth = 1;

  // Horizontal grid + y labels
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (var v = 0; v <= scale.max + 1e-9; v += scale.step) {
    var gy = Math.round(y(v)) + 0.5;
    ctx.strokeStyle = v === 0 ? c.axis : c.grid;
    ctx.beginPath(); ctx.moveTo(pad.left, gy); ctx.lineTo(width - pad.right, gy); ctx.stroke();
    ctx.fillStyle = c.text;
    ctx.fillText(v.toLocaleString(), pad.left - 8, gy);
  }

  // x labels: iteration 1, every milestone and the end of the axis,
  // skipping any that would overlap a label already placed
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = c.text;
  var labelY = pad.top + plotH + 8;
  var placed = [];
  function placeLabel(m) {
    var text = m.toLocaleString(), textHalf = ctx.measureText(text).width / 2, half = textHalf + 4;
    var lx = Math.min(x(m), width - textHalf - 1);   // don't run off the right edge
    var free = placed.every(function (p) { return lx + half < p.from || lx - half > p.to; });
    if (!free) return;
    placed.push({ from: lx - half, to: lx + half });
    ctx.fillText(text, lx, labelY);
  }
  placeLabel(this.xMax);   // the end first, so it always shows
  [1].concat(this.milestones.filter(function (m) { return m < self.xMax; })).forEach(placeLabel);
  ctx.fillText("Iteration", pad.left + plotW / 2, pad.top + plotH + 21);

  // Milestone markers: a thin vertical line, solid once that iteration is done
  this.milestones.forEach(function (m) {
    if (m > self.xMax) return;
    var reached = history.length >= m;
    var mx = Math.round(x(m)) + 0.5;
    ctx.strokeStyle = reached ? c.axis : c.grid;
    ctx.beginPath(); ctx.moveTo(mx, pad.top); ctx.lineTo(mx, pad.top + plotH); ctx.stroke();
  });

  // Each iteration's score. The dots shrink as the iterations get closer
  // together on the axis, so thousands of games don't merge into a blob.
  var spacing = plotW / Math.max(1, this.xMax - 1);   // pixels between iterations
  var radius = spacing >= 8 ? 3 : spacing >= 2 ? 2 : 1.5;
  this.points = [];
  ctx.fillStyle = c.dot;
  history.forEach(function (h) {
    var px = x(h.iteration), py = y(h.score);
    self.points.push({ x: px, y: py });
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  });

  // The trend
  if (history.length > 1) {
    var average = this.movingAverage();
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    average.forEach(function (a, i) {
      var px = x(history[i].iteration), py = y(a);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // The dot under the mouse, bigger and solid, on top of everything
  var hovered = this.points[this.hover];
  if (hovered) {
    ctx.beginPath();
    ctx.arc(hovered.x, hovered.y, radius + 2, 0, Math.PI * 2);
    ctx.fillStyle = c.dotHi;
    ctx.fill();
  }

  if (!history.length) {
    ctx.fillStyle = c.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Press \"Start Q-learning\" and every finished game shows up here",
                 pad.left + plotW / 2, pad.top + plotH / 2);
  }
};

// ----- hover -----------------------------------------------------------

QChart.prototype.onMove = function (event) {
  var rect = this.canvas.getBoundingClientRect();
  var mx = event.clientX - rect.left, my = event.clientY - rect.top;
  var best = null, bestDistance = 14;   // pixels: bigger than the dot, easy to hit

  this.points.forEach(function (p, i) {
    var d = Math.sqrt((p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my));
    if (d < bestDistance) { bestDistance = d; best = i; }
  });

  this.setHover(best);
};

QChart.prototype.setHover = function (index) {
  if (index === this.hover) return;
  this.hover = index;
  this.requestDraw();

  var tip = this.tooltip;
  if (index === null) {
    tip.style.display = "none";
    return;
  }

  var h = this.history[index], p = this.points[index];
  tip.textContent = "Iteration " + h.iteration + ": score " + h.score.toLocaleString() +
                    ", best tile " + h.maxTile + ", " + h.moves + " moves";
  tip.style.display = "block";

  // Keep the tooltip inside the graph
  var left = Math.min(p.x + 10, this.canvas.clientWidth - tip.offsetWidth - 4);
  tip.style.left = Math.max(4, left) + "px";
  tip.style.top  = Math.max(0, p.y - tip.offsetHeight - 10) + "px";
};

// ----- "show data" table (same numbers as the graph) --------------------

QChart.prototype.syncTable = function () {
  var tbody = this.table;
  if (!tbody) return;

  if (this.history.length < this.rows) {       // the learning was reset
    tbody.innerHTML = "";
    this.rows = 0;
  }

  for (; this.rows < this.history.length; this.rows++) {
    var h = this.history[this.rows];
    var tr = document.createElement("tr");
    [h.iteration, h.score, h.maxTile, h.moves, h.epsilon].forEach(function (value) {
      var td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
};
