"""
Q-learning softbot for 2048.

How it works
------------
Q(s, a) is the "quality" of playing move a on board s: the total score the
bot expects to still earn from there. Q-learning learns it by playing games
and, after every move, nudging Q(s, a) towards

    reward + gamma * max over a' of Q(s', a')

where the reward is the points the move scored and s' is the board the bot
faces next. At the end of a game there is no next board, so the target is
just the reward.

A plain Q-table can't work for 2048: there are far too many boards to give
each one its own row. So Q is stored as a few lookup tables over small
patterns of tiles (the "n-tuple" trick, the standard way to learn 2048).
Four patterns of six cells each are looked up in the board the move
produces, in all 8 rotations/mirrors of the board, and their values are
added up. Learning changes only the entries that were used. Boards that
share patterns therefore share what was learned, which is how it
generalises to boards it has never seen.

An "iteration" in the UI is one whole game played while learning. While
training the bot is epsilon-greedy: it plays a random legal move with
probability epsilon (which shrinks every iteration) and the best-looking
move otherwise.

State (the learned tables and the history) lives in this module, so
server.py must NOT reload it the way it reloads bots.py.
"""

import copy
import random
import threading
import time

import game_rules
from game_rules import DIRECTIONS, move, empty_cells, place_tile

# ----- settings (edit these) ----------------------------------------------

ALPHA = 0.1              # learning rate: how far each update moves Q towards its target
GAMMA = 1.0              # 1 = a point later is worth as much as a point now (games are finite)
EPSILON_START = 1.0     # chance of a random move in the first iteration ...
EPSILON_END = 0.0001       # ... shrinking to this ...
EPSILON_DECAY = 0.99     # ... by this factor every iteration
MAX_EXPONENT = 15        # tiles above 2**15 count as 2**15 in the patterns

# Tile positions of each pattern, numbered 0-15 left to right, top to bottom
PATTERNS = [
    (0, 1, 2, 3, 4, 5),
    (4, 5, 6, 7, 8, 9),
    (0, 1, 2, 4, 5, 6),
    (4, 5, 6, 8, 9, 10),
]

# Iterations whose learned tables are kept so a game can be played with them
DEFAULT_MILESTONES = (10, 25, 50, 100)

# ----- features -----------------------------------------------------------

_EXPONENT = {0: 0}
for _e in range(1, 20):
    _EXPONENT[2 ** _e] = min(_e, MAX_EXPONENT)


def _symmetries():
    """The 8 ways to rotate/mirror the board, as maps from cell number to cell number."""
    cells = [(r, c) for r in range(4) for c in range(4)]
    maps = []
    for flip in (False, True):
        current = [(r, 3 - c) if flip else (r, c) for r, c in cells]
        for _ in range(4):
            maps.append([r * 4 + c for r, c in current])
            current = [(c, 3 - r) for r, c in current]  # rotate 90 degrees
    return maps


# For every pattern, the 8 lists of cells to read (one per symmetry).
# All 8 read the same table, so what is learned in one corner helps all of them.
FEATURE_CELLS = [[[sym[cell] for cell in pattern] for sym in _symmetries()]
                 for pattern in PATTERNS]
NUM_FEATURES = len(PATTERNS) * 8


def _features(board):
    """The (table number, entry number) pairs that describe this board."""
    flat = [_EXPONENT[value] for row in board for value in row]
    keys = []
    for table, symmetric_cells in enumerate(FEATURE_CELLS):
        for cells in symmetric_cells:
            index = 0
            for cell in cells:
                index = (index << 4) | flat[cell]
            keys.append((table, index))
    return keys


class QLearner:
    def __init__(self):
        self.tables = [{} for _ in PATTERNS]   # the learned values, one dict per pattern

    def value(self, keys):
        tables = self.tables
        return sum(tables[table].get(index, 0.0) for table, index in keys)

    def update(self, keys, error):
        """Move every table entry used by `keys` so Q changes by alpha * error in total."""
        step = ALPHA * error / len(keys)
        tables = self.tables
        for table, index in keys:
            tables[table][index] = tables[table].get(index, 0.0) + step

    def options(self, board):
        """
        Every legal move from `board`, as a list of (direction, points,
        board after the move, features of that board, Q value).
        """
        result = []
        for direction in DIRECTIONS:
            after, points, moved = move(board, direction)
            if moved:
                keys = _features(after)
                result.append((direction, points, after, keys, self.value(keys)))
        return result

    def best_move(self, board):
        """The move with the highest Q value, or None if the game is over."""
        options = self.options(board)
        if not options:
            return None
        return max(options, key=lambda option: option[4])[0]

    def snapshot(self):
        learner = QLearner()
        learner.tables = copy.deepcopy(self.tables)
        return learner

    def size(self):
        return sum(len(table) for table in self.tables)


def _new_tile(board):
    row, col = random.choice(empty_cells(board))
    return place_tile(board, row, col, 2 if random.random() < 0.9 else 4)


def play_episode(learner, epsilon):
    """
    Play one whole game, learning after every move.
    Returns {"score", "moves", "max_tile"}.
    """
    board = _new_tile(_new_tile([[0] * 4 for _ in range(4)]))
    score = 0
    moves = 0

    options = learner.options(board)
    while options:
        # Choose a move: usually the best one, sometimes a random one to explore
        if random.random() < epsilon:
            direction, points, after, keys, q = random.choice(options)
        else:
            direction, points, after, keys, q = max(options, key=lambda option: option[4])

        score += points
        moves += 1
        board = _new_tile(after)
        options = learner.options(board)

        # Q-learning update. Whatever move we actually make next, the target
        # uses the best Q available on the next board (0 if the game is over).
        best_next = max((option[4] for option in options), default=0.0)
        learner.update(keys, points + GAMMA * best_next - q)

    return {"score": score, "moves": moves, "max_tile": game_rules.max_tile(board)}


# ----- training state kept between requests -------------------------------

class Trainer:
    """
    Holds the learner, the history array and the saved snapshots.

    history[i] describes iteration i + 1:
        {"iteration", "score", "max_tile", "moves", "epsilon", "seconds"}
    snapshots[n] is a copy of the learner as it was after iteration n,
    kept only for the milestone iterations (and refreshed for the latest).
    """

    def __init__(self):
        self.lock = threading.Lock()
        self.reset()

    def reset(self, milestones=DEFAULT_MILESTONES):
        self.learner = QLearner()
        self.history = []
        self.milestones = sorted(set(int(m) for m in milestones))
        self.snapshots = {}

    def epsilon(self, iteration):
        return max(EPSILON_END, EPSILON_START * EPSILON_DECAY ** (iteration - 1))

    def train_one_iteration(self):
        with self.lock:
            iteration = len(self.history) + 1
            epsilon = self.epsilon(iteration)
            start = time.perf_counter()
            result = play_episode(self.learner, epsilon)
            entry = {
                "iteration": iteration,
                "score": result["score"],
                "max_tile": result["max_tile"],
                "moves": result["moves"],
                "epsilon": round(epsilon, 4),
                "seconds": round(time.perf_counter() - start, 3),
            }
            self.history.append(entry)
            if iteration in self.milestones:
                self.snapshots[iteration] = self.learner.snapshot()
            return entry

    def learner_for(self, iteration=None):
        """The learner to play with: the saved one for that iteration, or the latest."""
        if iteration is None:
            return self.learner
        return self.snapshots.get(int(iteration))

    def choose_move(self, board, iteration=None):
        """Greedy move (no exploring) from the given iteration's snapshot, or the latest."""
        learner = self.learner_for(iteration)
        if learner is None:
            raise LookupError("Iteration %s hasn't been trained yet" % iteration)
        return learner.best_move(board)

    def status(self):
        return {
            "history": self.history,
            "milestones": self.milestones,
            "snapshots": sorted(self.snapshots),
            "table_entries": self.learner.size(),
        }


TRAINER = Trainer()


def latest_bot(board):
    """The Q-learning softbot as a plain bots.py function: plays with the latest learning."""
    if not TRAINER.history:
        return None
    return TRAINER.choose_move(board)
