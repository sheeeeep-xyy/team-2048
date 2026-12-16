/*
 * tests/logic.test.js — 2048 纯逻辑测试（node 原生 assert，零依赖）
 * 运行：node tests/logic.test.js
 * 自带微型 runner：逐个 try/catch，打印通过/失败数，任一失败 process.exitCode=1。
 */
'use strict';

var assert = require('assert');
var G = require('../game.js');

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

/* ---------- 工具 ---------- */

function flat(rows) {
  var b = [];
  rows.forEach(function (r) { b = b.concat(r); });
  return b;
}
function row(b, r) { return b.slice(r * 4, r * 4 + 4); }
function col(b, c) { return [b[c], b[c + 4], b[c + 8], b[c + 12]]; }
function zeros() { var b = []; for (var i = 0; i < 16; i++) b.push(0); return b; }
function nonZero(b) { return b.filter(function (v) { return v !== 0; }).length; }

/* 固定序列 rng：按序返回，用尽后循环。 */
function seqRng(values) {
  var i = 0;
  return function () { return values[i++ % values.length]; };
}
/* 恒定 rng：永远返回 v。 */
function constRng(v) { return function () { return v; }; }

/* 手工构造 state（绕过 createGame 的随机性）。 */
function stateWith(board, rng, extra) {
  var s = {
    board: board,
    score: 0,
    won: false,
    keepPlaying: false,
    over: false,
    history: [],
    rng: rng || constRng(0)
  };
  if (extra) Object.keys(extra).forEach(function (k) { s[k] = extra[k]; });
  return s;
}

/* 死盘：满盘且无水平/垂直相邻相等。 */
var DEAD = flat([
  [2, 4, 2, 4],
  [4, 2, 4, 2],
  [2, 4, 2, 4],
  [4, 2, 4, 2]
]);

/* ---------- A. 初始化 ---------- */

test('1. createGame：16 格、恰 2 块、值∈{2,4}、score=0、标志复位、history 空', function () {
  var s = G.createGame();
  assert.strictEqual(s.board.length, 16);
  assert.strictEqual(nonZero(s.board), 2);
  s.board.forEach(function (v) {
    assert.ok(v === 0 || v === 2 || v === 4, '非法初始值 ' + v);
  });
  assert.strictEqual(s.score, 0);
  assert.strictEqual(s.won, false);
  assert.strictEqual(s.over, false);
  assert.strictEqual(s.keepPlaying, false);
  assert.deepStrictEqual(s.history, []);
  /* newGame 等价 createGame */
  var n = G.newGame();
  assert.strictEqual(n.board.length, 16);
  assert.strictEqual(nonZero(n.board), 2);
  assert.strictEqual(n.score, 0);
  assert.deepStrictEqual(n.history, []);
});

/* ---------- B. 合并边界（TASK 指定） ---------- */

test('2. [2,2,2,2] 左移 → [4,4,0,0]，gained=8，transitions 正确', function () {
  var b = zeros(); b[0] = 2; b[1] = 2; b[2] = 2; b[3] = 2;
  var r = G.moveBoard(b, 'left');
  assert.deepStrictEqual(row(r.board, 0), [4, 4, 0, 0]);
  assert.strictEqual(r.gained, 8);
  assert.strictEqual(r.moved, true);
  var merged = r.transitions.filter(function (t) { return t.merged; });
  assert.strictEqual(merged.length, 2);
  assert.deepStrictEqual(merged[0], { from: [0, 1], to: 0, value: 4, merged: true });
  assert.deepStrictEqual(merged[1], { from: [2, 3], to: 1, value: 4, merged: true });
});

test('3. [4,4,8,0] 左移 → [8,8,0,0]（合并出的 8 不与原有 8 连锁），gained=8', function () {
  var b = zeros(); b[0] = 4; b[1] = 4; b[2] = 8;
  var r = G.moveBoard(b, 'left');
  assert.deepStrictEqual(row(r.board, 0), [8, 8, 0, 0]);
  assert.strictEqual(r.gained, 8);
});

test('4. [2,0,2,4] 左移 → [4,4,0,0]，gained=4', function () {
  var b = zeros(); b[0] = 2; b[2] = 2; b[3] = 4;
  var r = G.moveBoard(b, 'left');
  assert.deepStrictEqual(row(r.board, 0), [4, 4, 0, 0]);
  assert.strictEqual(r.gained, 4);
});

test('5. [2,2,4,4] 左移 → [4,8,0,0]，gained=12', function () {
  var b = zeros(); b[0] = 2; b[1] = 2; b[2] = 4; b[3] = 4;
  var r = G.moveBoard(b, 'left');
  assert.deepStrictEqual(row(r.board, 0), [4, 8, 0, 0]);
  assert.strictEqual(r.gained, 12);
});

test('6. 补充防连锁：[2,2,2,0] / [8,8,8,8] / [2,0,0,2] / [0,2,0,0] / 全 0', function () {
  var cases = [
    { line: [2, 2, 2, 0], expect: [4, 2, 0, 0], gained: 4 },
    { line: [8, 8, 8, 8], expect: [16, 16, 0, 0], gained: 32 },
    { line: [2, 0, 0, 2], expect: [4, 0, 0, 0], gained: 4 },
    { line: [0, 2, 0, 0], expect: [2, 0, 0, 0], gained: 0 },
    { line: [0, 0, 0, 0], expect: [0, 0, 0, 0], gained: 0 }
  ];
  cases.forEach(function (c) {
    var r = G.slideLine(c.line);
    assert.deepStrictEqual(r.line, c.expect, 'slideLine(' + c.line + ')');
    assert.strictEqual(r.gained, c.gained);
  });
});

/* ---------- C. 方向对称 ---------- */

test('7. 右移行对称 + 上/下移列对称', function () {
  var b = zeros(); b[0] = 2; b[1] = 2; b[2] = 2; b[3] = 2;
  assert.deepStrictEqual(row(G.moveBoard(b, 'right').board, 0), [0, 0, 4, 4]);

  var c = zeros(); c[1] = 2; c[5] = 2; c[9] = 2; c[13] = 2; /* 第 1 列 [2,2,2,2] */
  assert.deepStrictEqual(col(G.moveBoard(c, 'up').board, 1), [4, 4, 0, 0]);
  assert.deepStrictEqual(col(G.moveBoard(c, 'down').board, 1), [0, 0, 4, 4]);
});

test('8. 四方向非对称棋盘：坐标映射不串列', function () {
  var b = flat([
    [2, 2, 0, 0],
    [4, 0, 0, 0],
    [0, 0, 8, 8],
    [0, 2, 0, 2]
  ]);
  assert.deepStrictEqual(G.moveBoard(b, 'left').board, flat([
    [4, 0, 0, 0],
    [4, 0, 0, 0],
    [16, 0, 0, 0],
    [4, 0, 0, 0]
  ]));
  assert.deepStrictEqual(G.moveBoard(b, 'right').board, flat([
    [0, 0, 0, 4],
    [0, 0, 0, 4],
    [0, 0, 0, 16],
    [0, 0, 0, 4]
  ]));
  assert.deepStrictEqual(G.moveBoard(b, 'up').board, flat([
    [2, 4, 8, 8],
    [4, 0, 0, 2],
    [0, 0, 0, 0],
    [0, 0, 0, 0]
  ]));
  assert.deepStrictEqual(G.moveBoard(b, 'down').board, flat([
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [2, 0, 0, 8],
    [4, 4, 8, 2]
  ]));
});

/* ---------- D. 无效移动（要求 6） ---------- */

test('9. 棋盘无变化：moved=false、不生成块、不计分、不入历史栈、spawn=null', function () {
  var s = stateWith(DEAD.slice());
  var before = s.board.slice();
  var r = G.move(s, 'left');
  assert.strictEqual(r.moved, false);
  assert.strictEqual(r.spawn, null);
  assert.strictEqual(r.gained, 0);
  assert.deepStrictEqual(r.transitions, []);
  assert.deepStrictEqual(r.state.board, before);
  assert.strictEqual(nonZero(r.state.board), nonZero(before));
  assert.strictEqual(r.state.score, s.score);
  assert.strictEqual(r.state.history.length, 0);
  /* 四个方向全都无效 */
  G.DIRS.forEach(function (d) {
    assert.strictEqual(G.move(s, d).moved, false, '方向 ' + d);
  });
});

/* ---------- E. 生成 ---------- */

test('10. 有效移动后恰新增 1 块，值∈{2,4}，位置原为空格', function () {
  var b = zeros(); b[1] = 2; /* [0,2,0,0] 左移 → [2,0,0,0]，无合并 */
  var s = stateWith(b, constRng(0));
  var r = G.move(s, 'left');
  assert.strictEqual(r.moved, true);
  assert.strictEqual(nonZero(r.state.board), nonZero(b) + 1);
  assert.ok(r.spawn, '应有 spawn');
  assert.ok(r.spawn.value === 2 || r.spawn.value === 4);
  var afterMove = G.moveBoard(b, 'left').board; /* 移动后、生成前的棋盘 */
  assert.strictEqual(afterMove[r.spawn.index], 0, '生成位置在移动后必须是空格');
  assert.strictEqual(r.state.board[r.spawn.index], r.spawn.value);
});

test('11. 注入 rng 确定性：强制空格下标；<0.9 出 2、≥0.9 出 4 两分支', function () {
  var b = zeros(); b[1] = 2;
  /* 第 1 次 rng 挑空格（0 → 第一个空格 index 1），第 2 次定值 */
  var r2 = G.move(stateWith(b.slice(), seqRng([0, 0.5])), 'left');
  assert.deepStrictEqual(r2.spawn, { index: 1, value: 2 });
  var r4 = G.move(stateWith(b.slice(), seqRng([0, 0.95])), 'left');
  assert.deepStrictEqual(r4.spawn, { index: 1, value: 4 });
  /* 直接测 spawnTile 两分支 */
  var sp2 = G.spawnTile(zeros(), seqRng([0, 0.89]));
  assert.deepStrictEqual({ index: sp2.index, value: sp2.value }, { index: 0, value: 2 });
  var sp4 = G.spawnTile(zeros(), seqRng([0, 0.9]));
  assert.deepStrictEqual({ index: sp4.index, value: sp4.value }, { index: 0, value: 4 });
});

test('12. spawnTile 对满盘返回 null', function () {
  assert.strictEqual(G.spawnTile(DEAD.slice(), constRng(0)), null);
});

/* ---------- F. 计分 ---------- */

test('13. 合并计分=合并后的值；连续两次移动正确累加', function () {
  var b = zeros(); b[1] = 2; /* [0,2,0,0] */
  var s = stateWith(b, constRng(0));
  var r1 = G.move(s, 'left'); /* [2,0..] + spawn(2)@1 → [2,2,0,0]，gained 0 */
  assert.strictEqual(r1.gained, 0);
  assert.strictEqual(r1.state.score, 0);
  var r2 = G.move(r1.state, 'left'); /* [2,2,0,0]→[4,0,0,0]，gained 4 */
  assert.strictEqual(r2.gained, 4);
  assert.strictEqual(r2.state.score, 4);
  var r3 = G.move(r2.state, 'left'); /* [4,2,0,0]（spawn@1=2）左移无变化 → 无效 */
  if (r3.moved) {
    assert.strictEqual(r3.state.score, 4 + r3.gained);
  } else {
    assert.strictEqual(r3.state.score, 4);
  }
});

/* ---------- G. 胜利 ---------- */

test('14. 移动出现 2048 → won=true；hasWon 对 4096 亦 true', function () {
  var b = zeros(); b[0] = 1024; b[1] = 1024;
  var r = G.move(stateWith(b, constRng(0)), 'left');
  assert.strictEqual(r.moved, true);
  assert.strictEqual(r.state.won, true);
  assert.strictEqual(r.state.board[0], 2048);
  assert.strictEqual(G.hasWon([4096].concat(zeros().slice(1))), true);
  assert.strictEqual(G.hasWon(zeros()), false);
  var b2 = zeros(); b2[0] = 1024;
  assert.strictEqual(G.hasWon(b2), false);
});

test('15. continueGame 后 keepPlaying=true，won 保持但胜利提示判据为假', function () {
  var b = zeros(); b[0] = 1024; b[1] = 1024;
  var wonState = G.move(stateWith(b, constRng(0)), 'left').state;
  assert.strictEqual(wonState.won && !wonState.keepPlaying, true);
  var cont = G.continueGame(wonState);
  assert.strictEqual(cont.keepPlaying, true);
  assert.strictEqual(cont.won, true);
  assert.strictEqual(cont.won && !cont.keepPlaying, false);
  var r = G.move(cont, 'down');
  assert.strictEqual(r.state.won, true);
  assert.strictEqual(r.state.keepPlaying, true);
  assert.strictEqual(r.state.won && !r.state.keepPlaying, false);
});

/* ---------- H. 失败 ---------- */

test('16. hasMoves：有空格→true；满盘有相邻相等→true；死盘→false', function () {
  assert.strictEqual(G.hasMoves(zeros()), true);
  var b = zeros(); b[0] = 2;
  assert.strictEqual(G.hasMoves(b), true);
  var fullPair = flat([
    [2, 2, 4, 8],
    [4, 8, 2, 4],
    [8, 2, 4, 2],
    [2, 4, 8, 4]
  ]);
  assert.strictEqual(G.hasMoves(fullPair), true);
  assert.strictEqual(G.hasMoves(DEAD), false);
});

test('17. 死盘四方向均 moved=false；rng 桩填满最后一格形成死盘 → over=true', function () {
  G.DIRS.forEach(function (d) {
    assert.strictEqual(G.move(stateWith(DEAD.slice()), d).moved, false);
  });
  /* 一步左移 + 生成 4 恰好补成死盘：
   * 移动前 row0=[0,2,4,2]，左移后 [2,4,2,0]，唯一空格 index 3，rng≥0.9 出 4。 */
  var b = flat([
    [0, 2, 4, 2],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2]
  ]);
  var r = G.move(stateWith(b, seqRng([0, 0.95])), 'left');
  assert.strictEqual(r.moved, true);
  assert.deepStrictEqual(r.spawn, { index: 3, value: 4 });
  assert.deepStrictEqual(r.state.board, DEAD);
  assert.strictEqual(r.state.over, true);
});

/* ---------- I. 撤销 ---------- */

test('18. 移动后 undo：board/score 与移动前逐格一致，ok=true', function () {
  var b = zeros(); b[1] = 2;
  var s = stateWith(b, constRng(0));
  var beforeBoard = s.board.slice();
  var r = G.move(s, 'left');
  var u = G.undo(r.state);
  assert.strictEqual(u.ok, true);
  assert.deepStrictEqual(u.state.board, beforeBoard);
  assert.strictEqual(u.state.score, s.score);
  assert.deepStrictEqual(u.state.history, []);
});

test('19. 新局 undo：ok=false，state 不变', function () {
  var s = G.createGame();
  var u = G.undo(s);
  assert.strictEqual(u.ok, false);
  assert.strictEqual(u.state, s);
});

test('20. 连续两步后两次 undo 均正确；无效移动不入栈', function () {
  var b = zeros(); b[1] = 2;
  var s0 = stateWith(b, constRng(0));
  var snap0 = s0.board.slice();
  var r1 = G.move(s0, 'left');   /* [2,2,0,0]（spawn 2@1） */
  var snap1 = r1.state.board.slice();
  var r2 = G.move(r1.state, 'left'); /* [4,2,0,0]，score 4 */
  assert.strictEqual(r2.state.history.length, 2);
  /* 无效移动不入栈 */
  var deadEnd = G.move(stateWith(DEAD.slice()), 'left');
  assert.strictEqual(deadEnd.state.history.length, 0);
  var u1 = G.undo(r2.state);
  assert.strictEqual(u1.ok, true);
  assert.deepStrictEqual(u1.state.board, snap1);
  assert.strictEqual(u1.state.score, 0);
  var u2 = G.undo(u1.state);
  assert.strictEqual(u2.ok, true);
  assert.deepStrictEqual(u2.state.board, snap0);
  assert.strictEqual(u2.state.score, 0);
  assert.strictEqual(G.undo(u2.state).ok, false);
});

test('21. over 后 undo 恢复可玩；胜利态 undo 恢复 won/keepPlaying 标志', function () {
  /* over → undo */
  var b = flat([
    [0, 2, 4, 2],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2]
  ]);
  var r = G.move(stateWith(b, seqRng([0, 0.95])), 'left');
  assert.strictEqual(r.state.over, true);
  var u = G.undo(r.state);
  assert.strictEqual(u.ok, true);
  assert.strictEqual(u.state.over, false);
  assert.deepStrictEqual(u.state.board, b);
  assert.strictEqual(G.move(u.state, 'left').moved, true);
  /* 胜利态 → 继续 → 再移动 → undo 恢复 won/keepPlaying */
  var wb = zeros(); wb[0] = 1024; wb[1] = 1024;
  var wonState = G.move(stateWith(wb, constRng(0)), 'left').state;
  var cont = G.continueGame(wonState);
  var r2 = G.move(cont, 'down');
  assert.strictEqual(r2.moved, true);
  var u2 = G.undo(r2.state);
  assert.strictEqual(u2.ok, true);
  assert.strictEqual(u2.state.won, true);
  assert.strictEqual(u2.state.keepPlaying, true);
  assert.deepStrictEqual(u2.state.board, cont.board);
  var u3 = G.undo(u2.state);
  assert.strictEqual(u3.state.won, false);
  assert.strictEqual(u3.state.keepPlaying, false);
});

/* ---------- J. 纯度与确定性 ---------- */

test('22. move 不修改入参 state（调用前后深比较相等）', function () {
  var b = flat([
    [2, 2, 0, 0],
    [4, 0, 0, 0],
    [0, 0, 8, 8],
    [0, 2, 0, 2]
  ]);
  var s = stateWith(b, constRng(0));
  var before = JSON.stringify({ board: s.board, score: s.score, won: s.won, keepPlaying: s.keepPlaying, over: s.over, history: s.history });
  G.move(s, 'left');
  G.move(s, 'down');
  G.undo(s);
  var after = JSON.stringify({ board: s.board, score: s.score, won: s.won, keepPlaying: s.keepPlaying, over: s.over, history: s.history });
  assert.strictEqual(after, before);
  /* moveBoard / slideLine 同样不修改入参 */
  var line = [2, 2, 2, 2];
  G.slideLine(line);
  assert.deepStrictEqual(line, [2, 2, 2, 2]);
  G.moveBoard(b, 'right');
  assert.deepStrictEqual(b, flat([
    [2, 2, 0, 0],
    [4, 0, 0, 0],
    [0, 0, 8, 8],
    [0, 2, 0, 2]
  ]));
});

test('23. 相同 rng 序列 + 固定方向序列 → 完全一致的 board/score（可复现）', function () {
  var seq = [0.13, 0.77, 0.42, 0.91, 0.05, 0.66, 0.28, 0.83, 0.5, 0.97, 0.2, 0.6];
  var dirs = ['left', 'up', 'right', 'down', 'left', 'up', 'right', 'down'];
  function run() {
    var s = G.createGame({ rng: seqRng(seq) });
    dirs.forEach(function (d) { s = G.move(s, d).state; });
    return { board: s.board, score: s.score };
  }
  assert.deepStrictEqual(run(), run());
});

/* ---------- runner ---------- */

var pass = 0, fail = 0;
tests.forEach(function (t) {
  try {
    t.fn();
    pass++;
    console.log('  ✓ ' + t.name);
  } catch (e) {
    fail++;
    console.error('  ✗ ' + t.name);
    console.error('    ' + (e && e.message ? e.message.split('\n').join('\n    ') : e));
  }
});
console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败，共 ' + tests.length + ' 项');
if (fail > 0) process.exitCode = 1;