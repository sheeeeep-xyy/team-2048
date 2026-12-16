/*
 * game.js — 2048 纯逻辑模块（零依赖）
 * UMD：浏览器挂 window.Game2048；Node 走 module.exports。
 * 全程不碰 DOM / localStorage；随机源 rng 可注入以便确定性测试。
 *
 * 棋盘：长度 16 的一维数组，行优先（index = row*4 + col），0 表示空格。
 * 状态：{ board, score, won, keepPlaying, over, history, rng }
 *   history 为撤销快照栈（上限 10），快照含 { board, score, won, keepPlaying, over }。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Game2048 = factory();
  }
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  var SIZE = 4;
  var CELLS = SIZE * SIZE;
  var HISTORY_LIMIT = 10;
  var DIRS = ['left', 'right', 'up', 'down'];

  /* ---------- 基础工具 ---------- */

  function cloneBoard(board) {
    return board.slice();
  }

  function emptyCells(board) {
    var out = [];
    for (var i = 0; i < board.length; i++) {
      if (board[i] === 0) out.push(i);
    }
    return out;
  }

  function hasWon(board) {
    for (var i = 0; i < board.length; i++) {
      if (board[i] >= 2048) return true;
    }
    return false;
  }

  function hasMoves(board) {
    var r, c, v;
    for (r = 0; r < SIZE; r++) {
      for (c = 0; c < SIZE; c++) {
        v = board[r * SIZE + c];
        if (v === 0) return true;
        if (c + 1 < SIZE && board[r * SIZE + c + 1] === v) return true;
        if (r + 1 < SIZE && board[(r + 1) * SIZE + c] === v) return true;
      }
    }
    return false;
  }

  /* ---------- 生成新块 ---------- */
  /* rng 调用顺序（确定性测试依赖）：第 1 次挑空格下标，第 2 次定值（<0.9 出 2，否则出 4）。 */

  function spawnTile(board, rng) {
    if (typeof rng !== 'function') rng = Math.random;
    var empties = emptyCells(board);
    if (empties.length === 0) return null;
    var pick = Math.floor(rng() * empties.length);
    if (pick < 0) pick = 0;
    if (pick >= empties.length) pick = empties.length - 1;
    var index = empties[pick];
    var value = rng() < 0.9 ? 2 : 4;
    var next = cloneBoard(board);
    next[index] = value;
    return { board: next, index: index, value: value };
  }

  /* ---------- 一行左滑合并（核心） ---------- */
  /* 三步：① 压实（去 0 保序）→ ② 成对扫描合并（输出块不再参与本轮比较，
   * 保证同一滑块一次移动最多合并一次，杜绝 [4,4,8]→16 连锁）→ ③ 补 0。
   * transitions 的 from/to 为「行内下标」，由 moveBoard 翻译为棋盘 index。 */

  function slideLine(line) {
    var compact = [];
    var origins = [];
    var i, v;
    for (i = 0; i < line.length; i++) {
      if (line[i] !== 0) {
        compact.push(line[i]);
        origins.push(i);
      }
    }
    var out = [];
    var transitions = [];
    var gained = 0;
    i = 0;
    while (i < compact.length) {
      var to = out.length;
      if (i + 1 < compact.length && compact[i] === compact[i + 1]) {
        v = compact[i] * 2;
        out.push(v);
        gained += v;
        transitions.push({ from: [origins[i], origins[i + 1]], to: to, value: v, merged: true });
        i += 2;
      } else {
        out.push(compact[i]);
        transitions.push({ from: [origins[i]], to: to, value: compact[i], merged: false });
        i += 1;
      }
    }
    while (out.length < SIZE) out.push(0);
    return { line: out, gained: gained, transitions: transitions };
  }

  /* ---------- 按方向抽取 4 条线的棋盘坐标映射 ---------- */

  function lineIndices(dir) {
    var lines = [];
    for (var i = 0; i < SIZE; i++) {
      var line = [];
      for (var j = 0; j < SIZE; j++) {
        var idx;
        if (dir === 'left') idx = i * SIZE + j;
        else if (dir === 'right') idx = i * SIZE + (SIZE - 1 - j);
        else if (dir === 'up') idx = j * SIZE + i;
        else if (dir === 'down') idx = (SIZE - 1 - j) * SIZE + i;
        else throw new Error('unknown direction: ' + dir);
        line.push(idx);
      }
      lines.push(line);
    }
    return lines;
  }

  /* ---------- 纯棋盘移动（不含生成/计分状态） ---------- */

  function moveBoard(board, dir) {
    var next = cloneBoard(board);
    var gained = 0;
    var transitions = [];
    var lines = lineIndices(dir);
    for (var k = 0; k < lines.length; k++) {
      var idxs = lines[k];
      var line = idxs.map(function (bi) { return board[bi]; });
      var res = slideLine(line);
      gained += res.gained;
      for (var p = 0; p < idxs.length; p++) next[idxs[p]] = res.line[p];
      for (var t = 0; t < res.transitions.length; t++) {
        var tr = res.transitions[t];
        transitions.push({
          from: tr.from.map(function (lp) { return idxs[lp]; }),
          to: idxs[tr.to],
          value: tr.value,
          merged: tr.merged
        });
      }
    }
    var moved = false;
    for (var i = 0; i < CELLS; i++) {
      if (next[i] !== board[i]) { moved = true; break; }
    }
    return { board: next, moved: moved, gained: gained, transitions: transitions };
  }

  /* ---------- 状态快照 / 初始化 ---------- */

  function snapshot(state) {
    return {
      board: cloneBoard(state.board),
      score: state.score,
      won: state.won,
      keepPlaying: state.keepPlaying,
      over: state.over
    };
  }

  function createGame(opts) {
    opts = opts || {};
    var rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    var board = [];
    for (var i = 0; i < CELLS; i++) board.push(0);
    var a = spawnTile(board, rng);
    board = a.board;
    var b = spawnTile(board, rng);
    board = b.board;
    return {
      board: board,
      score: 0,
      won: false,
      keepPlaying: false,
      over: false,
      history: [],
      rng: rng
    };
  }

  function newGame(opts) {
    return createGame(opts);
  }

  /* ---------- 移动（纯函数：不修改入参 state） ---------- */

  function move(state, dir) {
    var res = moveBoard(state.board, dir);
    if (!res.moved) {
      /* 无效移动：原样返回，不生成块、不计分、不入历史栈。 */
      return { state: state, moved: false, gained: 0, transitions: [], spawn: null };
    }
    var history = state.history.concat([snapshot(state)]);
    if (history.length > HISTORY_LIMIT) history = history.slice(history.length - HISTORY_LIMIT);

    var board = res.board;
    var spawn = spawnTile(board, state.rng);
    if (spawn) board = spawn.board;

    var won = state.won || hasWon(board);
    var over = !hasMoves(board);

    var next = {
      board: board,
      score: state.score + res.gained,
      won: won,
      keepPlaying: state.keepPlaying,
      over: over,
      history: history,
      rng: state.rng
    };
    return {
      state: next,
      moved: true,
      gained: res.gained,
      transitions: res.transitions,
      spawn: spawn ? { index: spawn.index, value: spawn.value } : null
    };
  }

  /* ---------- 撤销 ---------- */

  function undo(state) {
    if (!state.history || state.history.length === 0) {
      return { state: state, ok: false };
    }
    var history = state.history.slice();
    var snap = history.pop();
    var next = {
      board: cloneBoard(snap.board),
      score: snap.score,
      won: snap.won,
      keepPlaying: snap.keepPlaying,
      over: snap.over,
      history: history,
      rng: state.rng
    };
    return { state: next, ok: true };
  }

  /* ---------- 胜利后继续 ---------- */

  function continueGame(state) {
    return {
      board: cloneBoard(state.board),
      score: state.score,
      won: state.won,
      keepPlaying: true,
      over: state.over,
      history: state.history.slice(),
      rng: state.rng
    };
  }

  return {
    SIZE: SIZE,
    DIRS: DIRS,
    HISTORY_LIMIT: HISTORY_LIMIT,
    createGame: createGame,
    newGame: newGame,
    move: move,
    undo: undo,
    continueGame: continueGame,
    hasMoves: hasMoves,
    hasWon: hasWon,
    moveBoard: moveBoard,
    slideLine: slideLine,
    spawnTile: spawnTile,
    emptyCells: emptyCells,
    cloneBoard: cloneBoard
  };
});