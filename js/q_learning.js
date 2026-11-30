// =====================================================================
// Q-learning for 2048
//
// Everything here learns from the REAL game (the GameManager on screen):
// the real tile spawns, the real score, the real game over. Nothing plays
// a pretend game on the side. One "iteration" is one whole real game.
//
// How it works
// ------------
// Q(s, a) = the score the bot expects to still earn if it plays move a on
// board s. After every real move it is nudged towards
//
//     reward + gamma * max over a' of Q(s', a')
//
// where reward is how much the real game's score went up and s' is the
// board the real game gave back (0 if the game ended).
//
// A plain Q-table can't hold 2048: there are far too many boards. So Q is
// stored as a few lookup tables over small patterns of tiles (the "n-tuple"
// trick). To score a move, the board that move leaves behind is read
// through every pattern (in all 8 rotations/mirrors) and the values found
// are added up. Learning changes only the entries that were used, so boards
// that share patterns share what was learned.
//
// Working out "the board this move leaves behind" needs one move applied to
// a throwaway copy (QLearning.slide below). That is only used to score the
// 4 choices; what actually happens always comes from the real game.
//
// Directions follow the game: 0 up, 1 right, 2 down, 3 left.
// =====================================================================

var QLearning = {};

// ----- settings (edit these) -----------------------------------------

QLearning.settings = {
  alpha:         0.1,   // learning rate: how far each update moves Q to its target
  gamma:         1.0,   // 1 = a point later is worth as much as one now
  epsilonStart:  1.0,  // chance of a random move in the first iteration ...
  epsilonEnd:    0.0001,  // ... shrinking to this ...
  epsilonDecay:  0.99,  // ... by this factor every iteration
  maxExponent:   15     // tiles above 2^15 count as 2^15 inside the patterns
};

// Iterations that always get a saved copy of the learning (one play button each)
QLearning.fixedMilestones = [1, 25, 50, 100];

// Every iteration that gets a saved copy in a run of `total` iterations:
// the fixed ones, plus every tenth of the way (total/10, 2*total/10, ...,
// total). An iteration that is already in the list isn't added twice.
// e.g. 5000 -> 1, 25, 50, 100, 500, 1000, 1500, ..., 4500, 5000
QLearning.milestonesFor = function (total) {
  var list = QLearning.fixedMilestones.slice();

  for (var k = 1; k <= 10; k++) {
    var m = Math.round(total * k / 10);
    if (m >= 1 && list.indexOf(m) === -1) list.push(m);
  }

  return list.sort(function (a, b) { return a - b; });
};

// Tile positions of each pattern: 0-15, left to right, top to bottom
// (4-cell patterns: in a few dozen games they learn clearly faster than
// bigger 6-cell ones, which need thousands of games to pay off)
QLearning.patterns = [
  [0, 1, 2, 3],     // a row
  [4, 5, 6, 7],     // the next row
  [0, 1, 4, 5],     // a 2x2 square in the corner
  [1, 2, 5, 6]      // a 2x2 square beside it
];

// ----- boards ----------------------------------------------------------
// A board is an array of 16 exponents (0 = empty, 1 = 2, 2 = 4, ...),
// row by row: board[row * 4 + col].

// Read the real game's grid. (game.grid.cells is indexed [x][y] = [col][row].)
QLearning.readBoard = function (game) {
  var board = new Array(16);

  for (var row = 0; row < 4; row++) {
    for (var col = 0; col < 4; col++) {
      var tile = game.grid.cells[col][row];
      board[row * 4 + col] = tile ? Math.round(Math.log(tile.value) / Math.LN2) : 0;
    }
  }

  return board;
};

// Slide the 4 values of one line towards its start. Returns the points made.
// `out` receives the new line.
QLearning.slideLine = function (line, out) {
  var n = 0, last = 0, points = 0;
  out[0] = out[1] = out[2] = out[3] = 0;

  for (var i = 0; i < 4; i++) {
    var value = line[i];
    if (!value) continue;

    if (last === value) {          // merges once, then can't merge again
      out[n - 1] = value + 1;
      points += Math.pow(2, value + 1);
      last = 0;
    } else {
      out[n++] = value;
      last = value;
    }
  }

  return points;
};

// Apply move `direction` to a copy of the board (no new tile).
// Returns {board, points, moved}.
QLearning.slide = function (board, direction) {
  var result = new Array(16);
  var line = [0, 0, 0, 0], out = [0, 0, 0, 0];
  var points = 0, moved = false;

  for (var k = 0; k < 4; k++) {
    // Cell numbers of line k, ordered from the side the tiles slide towards
    var cells = QLearning.lineCells[direction][k];

    for (var i = 0; i < 4; i++) line[i] = board[cells[i]];
    points += QLearning.slideLine(line, out);

    for (i = 0; i < 4; i++) {
      result[cells[i]] = out[i];
      if (out[i] !== line[i]) moved = true;
    }
  }

  return { board: result, points: points, moved: moved };
};

QLearning.lineCells = (function () {
  var lines = [[], [], [], []];

  for (var k = 0; k < 4; k++) {
    lines[0].push([k, 4 + k, 8 + k, 12 + k]);         // up: columns, top first
    lines[1].push([4 * k + 3, 4 * k + 2, 4 * k + 1, 4 * k]); // right: rows, right first
    lines[2].push([12 + k, 8 + k, 4 + k, k]);         // down: columns, bottom first
    lines[3].push([4 * k, 4 * k + 1, 4 * k + 2, 4 * k + 3]); // left: rows, left first
  }

  return lines;
})();

// ----- features --------------------------------------------------------

// The 8 rotations/mirrors of the board, as lists "new cell -> old cell"
QLearning.symmetries = (function () {
  var maps = [];

  for (var flip = 0; flip < 2; flip++) {
    var current = [];
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) current.push([r, flip ? 3 - c : c]);
    }

    for (var turn = 0; turn < 4; turn++) {
      maps.push(current.map(function (p) { return p[0] * 4 + p[1]; }));
      current = current.map(function (p) { return [p[1], 3 - p[0]]; }); // rotate 90
    }
  }

  return maps;
})();

// For every pattern, the 8 lists of cells to read (one per symmetry).
// All 8 read the same table, so what's learned in one corner helps them all.
QLearning.featureCells = QLearning.patterns.map(function (pattern) {
  return QLearning.symmetries.map(function (symmetry) {
    return pattern.map(function (cell) { return symmetry[cell]; });
  });
});

QLearning.numFeatures = QLearning.patterns.length * 8;

// ----- the learner -----------------------------------------------------

function QAgent() {
  this.tables = QLearning.patterns.map(function () { return new Map(); });
}

// The (table number, entry number) pairs describing a board, as two arrays
// so no objects are created in the hot loop
QAgent.prototype.features = function (board) {
  var cap = QLearning.settings.maxExponent;
  var cells = QLearning.featureCells;
  var tables = [], indexes = [];

  for (var t = 0; t < cells.length; t++) {
    for (var s = 0; s < cells[t].length; s++) {
      var pattern = cells[t][s], index = 0;
      for (var i = 0; i < pattern.length; i++) {
        index = (index << 4) | Math.min(board[pattern[i]], cap);
      }
      tables.push(t);
      indexes.push(index);
    }
  }

  return { tables: tables, indexes: indexes };
};

QAgent.prototype.value = function (features) {
  var total = 0;
  for (var i = 0; i < features.tables.length; i++) {
    total += this.tables[features.tables[i]].get(features.indexes[i]) || 0;
  }
  return total;
};

// Change Q by alpha * error in total, spread over the entries it was read from
QAgent.prototype.update = function (features, error) {
  var step = QLearning.settings.alpha * error / features.tables.length;

  for (var i = 0; i < features.tables.length; i++) {
    var table = this.tables[features.tables[i]], index = features.indexes[i];
    table.set(index, (table.get(index) || 0) + step);
  }
};

// Every legal move from `board`:
// [{direction, points, features, q}, ...]
QAgent.prototype.options = function (board) {
  var result = [];

  for (var direction = 0; direction < 4; direction++) {
    var after = QLearning.slide(board, direction);
    if (!after.moved) continue;

    var features = this.features(after.board);
    result.push({
      direction: direction,
      points:    after.points,
      features:  features,
      q:         this.value(features)
    });
  }

  return result;
};

// The option with the highest Q (ties are broken at random)
QAgent.prototype.best = function (options) {
  var best = [], top = -Infinity;

  options.forEach(function (option) {
    if (option.q > top) { top = option.q; best = [option]; }
    else if (option.q === top) best.push(option);
  });

  return best[Math.floor(Math.random() * best.length)];
};

QAgent.prototype.clone = function () {
  var copy = new QAgent();
  copy.tables = this.tables.map(function (table) { return new Map(table); });
  return copy;
};

QAgent.prototype.size = function () {
  return this.tables.reduce(function (sum, table) { return sum + table.size; }, 0);
};

// ----- the trainer -----------------------------------------------------
//
// Owns the agent, the history array and the saved copies, and drives the
// real game one move at a time. It never waits or draws anything, so the
// page decides how fast it runs (see js/q_learning_runner.js).
//
//   history[i] describes iteration i + 1 (the array the graph and the
//   play buttons are built from):
//     {iteration, score, maxTile, moves, epsilon, won}
//   `score` is the game's final score, which is also its highest.
//
//   snapshots[n] is a copy of the agent as it was right after iteration n,
//   kept for every n in QLearning.milestonesFor(target).
//
//   target is the "Train until" iteration (the runner keeps it up to date).

function QTrainer(game) {
  this.game   = game;
  this.target = 100;
  this.reset();
}

QTrainer.prototype.reset = function () {
  this.agent     = new QAgent();
  this.history   = [];
  this.snapshots = {};
  this.options   = null;   // the legal moves on the real board right now
  this.moves     = 0;
  this.epsilon   = 0;
  this.stalled   = 0;
};

QTrainer.prototype.epsilonFor = function (iteration) {
  var s = QLearning.settings;
  return Math.max(s.epsilonEnd, s.epsilonStart * Math.pow(s.epsilonDecay, iteration - 1));
};

// Start a fresh real game for the next iteration
QTrainer.prototype.begin = function () {
  this.game.restart();
  this.game.keepPlaying = false;
  this.epsilon = this.epsilonFor(this.history.length + 1);
  this.moves   = 0;
  this.stalled = 0;
  this.options = this.agent.options(QLearning.readBoard(this.game));
};

// Make one real move, learning from it. Returns true when the game is over
// (and then finish() must be called).
QTrainer.prototype.step = function () {
  var game = this.game, agent = this.agent, s = QLearning.settings;

  if (!this.options) this.begin();
  if (!this.options.length || game.isGameTerminated()) return true;

  // Explore now and then, otherwise play the move that looks best
  var chosen = Math.random() < this.epsilon
    ? this.options[Math.floor(Math.random() * this.options.length)]
    : agent.best(this.options);

  // The real game makes the move, adds its own random tile, scores it
  var before = game.score;
  var boardBefore = QLearning.readBoard(game).join();
  game.move(chosen.direction);

  var board = QLearning.readBoard(game);
  if (board.join() === boardBefore) {
    // Our idea of a legal move disagrees with the real game. Shouldn't
    // happen; don't loop forever if it does.
    if (++this.stalled >= 50) throw new Error("Real game keeps ignoring the chosen move");
    return false;
  }
  this.stalled = 0;
  this.moves++;

  var reward  = game.score - before;
  var ended   = game.isGameTerminated();
  var next    = ended ? [] : this.agent.options(board);
  var bestNext = next.length ? Math.max.apply(null, next.map(function (o) { return o.q; })) : 0;

  // Q-learning update: move Q(s, a) towards reward + gamma * max Q(s', a')
  agent.update(chosen.features, reward + s.gamma * bestNext - chosen.q);

  this.options = next;
  return ended || !next.length;
};

// Record the finished real game as the next iteration
QTrainer.prototype.finish = function () {
  var game = this.game;
  var entry = {
    iteration: this.history.length + 1,
    score:     game.score,
    maxTile:   Math.pow(2, Math.max.apply(null, QLearning.readBoard(game))),
    moves:     this.moves,
    epsilon:   Math.round(this.epsilon * 10000) / 10000,
    won:       game.won
  };

  this.history.push(entry);
  if (QLearning.milestonesFor(this.target).indexOf(entry.iteration) !== -1) {
    this.snapshots[entry.iteration] = this.agent.clone();
  }

  this.options = null;   // the next step() starts a new game
  return entry;
};

// The iterations that get a play button, smallest first: the milestones for
// the current target that are saved or still to come. If "Train until" is
// changed halfway, a tenth that was already passed without being saved has
// no copy to play, so it gets no button; copies saved for an earlier
// target are kept but get no button either.
QTrainer.prototype.milestones = function () {
  var done = this.history.length, snapshots = this.snapshots;

  return QLearning.milestonesFor(this.target).filter(function (m) {
    return m > done || !!snapshots[m];
  });
};

// The agent to play with: the copy saved at iteration n, or the latest
QTrainer.prototype.agentFor = function (iteration) {
  if (iteration == null) return this.history.length ? this.agent : null;
  return this.snapshots[iteration] || null;
};

// ----- playing with what was learned ------------------------------------

// Plays one real move at a time with a fixed agent: no exploring, no learning.
function QPlayer(game, agent) {
  this.game  = game;
  this.agent = agent;
  this.moves = 0;
}

// Returns true when the game is over
QPlayer.prototype.step = function () {
  var game = this.game;
  if (game.isGameTerminated()) return true;

  var options = this.agent.options(QLearning.readBoard(game));
  if (!options.length) return true;

  game.move(this.agent.best(options).direction);
  this.moves++;
  return game.isGameTerminated();
};
