// =====================================================================
// Q-learning panel: the buttons, the speed sliders, and the loop that
// feeds the real game to QTrainer / QPlayer (js/q_learning.js).
//
//   Start Q-learning   plays real games on the board and learns from each
//                      one. Press again to pause; it carries on from the
//                      same iteration.
//   Reset              forgets everything learned.
//   N (play buttons)   plays a real game with the bot exactly as it was
//                      after N training iterations (no exploring, no
//                      learning). There is one for iterations 1, 25, 50
//                      and 100 and for every tenth of "Train until"
//                      (QLearning.milestonesFor); each is enabled once
//                      iteration N has been trained.
//   Latest             the same, with everything learned so far. Only
//                      shown when the latest iteration has no button.
//
// Speed: 1x-16x moves one tile move at a time so you can watch. "Max" does
// as many real moves as fit in ~12 ms between repaints.
// =====================================================================

function QRunner(game, panel, chart) {
  this.game    = game;
  this.panel   = panel;
  this.chart   = chart;
  this.trainer = new QTrainer(game);

  this.mode     = null;    // null, "train" or "play"
  this.runId    = 0;       // lets a stale timer know it was stopped
  this.timer    = null;
  this.player   = null;
  this.playing  = null;    // what is being played: an iteration, or "latest"

  this.moveDelay = 150;    // ms between moves at 1x (tile animation is 100ms)
  this.budget    = 12;     // ms of real moves per repaint at Max speed

  var q = function (selector) { return panel.querySelector(selector); };
  this.trainButton  = q(".q-train");
  this.resetButton  = q(".q-reset");
  this.stopAt       = q(".q-stop-at");
  this.trainSlider  = q(".q-train-speed input");
  this.playSlider   = q(".q-play-speed input");
  this.playBox      = q(".q-play-buttons");
  this.progress     = q(".q-progress");
  this.statusEl     = q(".q-status");
  this.playButtons  = {};      // iteration (or "latest") -> button
  this.buttonList   = null;    // the iterations the buttons were built for

  var self = this;
  this.trainButton.addEventListener("click", function (e) { e.preventDefault(); self.toggleTraining(); });
  this.resetButton.addEventListener("click", function (e) { e.preventDefault(); self.reset(); });
  [this.trainSlider, this.playSlider].forEach(function (slider) {
    slider.addEventListener("input", function () { self.updateSpeedLabels(); self.applyAnimationSpeed(); });
  });
  // A new "Train until" moves the every-tenth play buttons
  this.stopAt.addEventListener("input", function () { self.refresh(); });

  this.updateSpeedLabels();

  // "New Game" / R while a bot is running: stop the bot, the player takes over
  game.inputManager.on("restart", function () { if (self.mode) self.stop(); });
  this.blockHumanMoves();

  this.refresh();
}

// Slider positions -> real moves per normal move. Infinity = "Max".
QRunner.speeds = [1, 2, 4, 8, 16, Infinity];

QRunner.prototype.speedOf = function (slider) {
  return QRunner.speeds[slider.value];
};

QRunner.prototype.updateSpeedLabels = function () {
  var self = this;
  [this.trainSlider, this.playSlider].forEach(function (slider) {
    var speed = self.speedOf(slider);
    slider.parentNode.querySelector("span").textContent = speed === Infinity ? "Max" : speed + "x";
  });
};

// Tile slide/merge animations take 1/speed as long (see style/q_learning.css)
QRunner.prototype.applyAnimationSpeed = function () {
  var slider = this.mode === "play" ? this.playSlider : this.trainSlider;
  var speed = Math.min(this.speedOf(slider), 16);
  document.documentElement.style.setProperty("--animation-scale", 1 / speed);
};

// A key press or swipe in the middle of a bot's game would change the real
// board behind its back, so ignore them while a bot is running
QRunner.prototype.blockHumanMoves = function () {
  var self = this;
  var moveKeys = [37, 38, 39, 40, 65, 68, 72, 74, 75, 76, 83, 87];

  window.addEventListener("keydown", function (event) {
    if (self.mode && moveKeys.indexOf(event.which) !== -1) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  var board = document.querySelector(".game-container");
  ["touchstart", "touchmove", "touchend"].forEach(function (type) {
    board.addEventListener(type, function (event) {
      if (self.mode) event.stopImmediatePropagation();
    }, true);
  });
};

// ----- buttons -----------------------------------------------------------

// One play button per iteration in `list`, then "Latest". Only rebuilt
// when the list changes (a new "Train until", or a reset).
QRunner.prototype.buildPlayButtons = function (list) {
  if (this.buttonList && this.buttonList.join() === list.join()) return;
  this.buttonList = list;

  var self = this;
  this.playBox.innerHTML = "";
  this.playButtons = {};

  function add(label, iteration) {
    var button = document.createElement("a");
    button.className = "q-play-button disabled";
    button.textContent = label;
    button.addEventListener("click", function (event) {
      event.preventDefault();
      self.play(iteration);
    });
    self.playBox.appendChild(button);
    self.playButtons[iteration === null ? "latest" : iteration] = button;
    return button;
  }

  list.forEach(function (n) { add(n.toLocaleString(), n); });
  add("Latest", null).classList.add("q-play-latest");
};

// Everything on the panel that depends on how far the learning has got.
// This is where the history array decides which play buttons work.
QRunner.prototype.refresh = function () {
  var trainer = this.trainer;
  var done = trainer.history.length;
  var stopAt = this.targetIteration();

  trainer.target = stopAt;
  var milestones = trainer.milestones();
  this.buildPlayButtons(milestones);

  milestones.forEach(function (n) {
    var button = this.playButtons[n];
    var ready = !!trainer.agentFor(n);
    button.classList.toggle("disabled", !ready);
    button.classList.toggle("active", this.playing === n);
    button.title = ready ? "Play a real game with the bot as it was after " + n + " iterations"
                         : "Train until iteration " + n + " first (" + done + " done)";
  }, this);

  // "Latest" only when the latest iteration doesn't have a button of its own
  var latest = this.playButtons.latest;
  latest.style.display = done && milestones.indexOf(done) === -1 ? "" : "none";
  latest.classList.toggle("disabled", !done);
  latest.classList.toggle("active", this.playing === "latest");
  latest.title = "Play a real game with everything learned so far (" + done + " iterations)";

  this.progress.textContent = "Iteration " + done + " of " + stopAt;
  this.trainButton.textContent =
    this.mode === "train" ? "Pause" : (done ? "Continue Q-learning" : "Start Q-learning");
  this.trainButton.classList.toggle("active", this.mode === "train");
  this.resetButton.classList.toggle("disabled", !done || this.mode === "train");

  this.chart.update(trainer.history, stopAt, milestones);
};

QRunner.prototype.targetIteration = function () {
  var n = parseInt(this.stopAt.value, 10);
  return n >= 1 ? n : 100;
};

QRunner.prototype.setStatus = function (text) {
  this.statusEl.textContent = text || "";
};

// ----- control ------------------------------------------------------------

QRunner.prototype.stop = function (message) {
  if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  this.runId++;

  // A training game that was cut off doesn't count; the next one starts fresh
  if (this.mode === "train") this.trainer.options = null;

  this.mode = null;
  this.player = null;
  this.playing = null;

  this.setStatus(typeof message === "string" ? message : "");
  this.refresh();
};

QRunner.prototype.toggleTraining = function () {
  if (this.mode === "train") {
    this.stop("Paused after " + this.trainer.history.length + " iterations.");
    return;
  }

  var done = this.trainer.history.length;
  if (done >= this.targetIteration()) {
    this.setStatus("Already at iteration " + done + ". Raise \"Train until\" to keep learning.");
    return;
  }

  this.stop();
  this.mode = "train";
  this.trainer.options = null;
  this.applyAnimationSpeed();
  this.setStatus("Learning on the real game...");
  this.refresh();
  this.schedule(0);
};

QRunner.prototype.reset = function () {
  if (this.mode === "train" || !this.trainer.history.length) return;

  this.stop();
  this.trainer.reset();
  this.game.restart();
  this.setStatus("Learning reset.");
  this.refresh();
};

// Play a real game with the bot as it was at `iteration` (null = latest)
QRunner.prototype.play = function (iteration) {
  var agent = this.trainer.agentFor(iteration);
  if (!agent) {
    this.setStatus("Train until iteration " + iteration + " first.");
    return;
  }

  this.stop();
  this.game.restart();
  this.game.keepPlaying = false;

  this.mode    = "play";
  this.player  = new QPlayer(this.game, agent);
  this.playing = iteration === null ? "latest" : iteration;
  this.label   = iteration === null ? "Latest bot (iteration " + this.trainer.history.length + ")"
                                    : "Iteration " + iteration + " bot";
  this.applyAnimationSpeed();
  this.setStatus("Playing: " + this.label);
  this.refresh();
  this.schedule(0);
};

// ----- the loop -----------------------------------------------------------

QRunner.prototype.schedule = function (delay) {
  var self = this, runId = this.runId;
  this.timer = setTimeout(function () {
    self.timer = null;
    if (runId === self.runId) self.tick();
  }, delay);
};

QRunner.prototype.tick = function () {
  var slider = this.mode === "play" ? this.playSlider : this.trainSlider;
  var speed  = this.speedOf(slider);

  if (speed === Infinity) this.tickMax();
  else this.tickWatch(speed);
};

// 1x-16x: one move per tick, drawn normally
QRunner.prototype.tickWatch = function (speed) {
  var finished = this.stepOnce();
  if (this.mode === null) return;

  // A little longer pause after a game so the "Game over" can be seen
  this.schedule(finished ? 400 / speed + 100 : this.moveDelay / speed);
};

// Max: as many real moves as fit in the budget, painted once at the end
QRunner.prototype.tickMax = function () {
  var game = this.game;
  var runId = this.runId;
  var limit = performance.now() + (document.hidden ? 800 : this.budget);

  // Same real game and same game.move(), just without drawing every move
  game.actuate = function () {};
  try {
    do {
      this.stepOnce(true);
    } while (this.mode !== null && runId === this.runId && performance.now() < limit);
  } finally {
    delete game.actuate;   // back to the real one
  }

  game.actuate();          // paint where the game is now
  if (this.mode === null || runId !== this.runId) return;

  this.refresh();
  this.schedule(0);
};

// One real move of whatever is running. Returns true if a game just ended.
QRunner.prototype.stepOnce = function (quiet) {
  try {
    return this.mode === "train" ? this.stepTraining(quiet) : this.stepPlaying();
  } catch (error) {
    console.error(error);
    this.stop("Stopped: " + error.message);
    return true;
  }
};

QRunner.prototype.stepTraining = function (quiet) {
  var trainer = this.trainer;

  // About to start a new game: stop here if the target was reached
  if (!trainer.options && trainer.history.length >= this.targetIteration()) {
    this.stop("Done: " + trainer.history.length + " iterations. Pick an iteration to play, or raise \"Train until\".");
    return true;
  }

  if (!trainer.step()) return false;

  var entry = trainer.finish();
  this.rememberBest();
  this.setStatus("Iteration " + entry.iteration + ": score " + entry.score.toLocaleString() +
                 ", best tile " + entry.maxTile);

  if (!quiet) this.refresh();

  if (trainer.history.length >= this.targetIteration()) {
    this.stop("Done: " + trainer.history.length + " iterations. Pick an iteration to play, or raise \"Train until\".");
  }
  return true;
};

QRunner.prototype.stepPlaying = function () {
  if (!this.player.step()) return false;

  var game = this.game;
  this.rememberBest();

  var result = this.label + " finished: score " + game.score.toLocaleString() +
               ", best tile " + QRunner.maxTile(game) + (game.won ? " (reached 2048!)" : "");
  this.stop(result);
  return true;
};

QRunner.maxTile = function (game) {
  return Math.pow(2, Math.max.apply(null, QLearning.readBoard(game)));
};

// The game's BEST box normally updates while painting each move; Max speed
// skips most paints, so make sure a finished game is never missed
QRunner.prototype.rememberBest = function () {
  var storage = this.game.storageManager;
  if (storage.getBestScore() < this.game.score) storage.setBestScore(this.game.score);
};
