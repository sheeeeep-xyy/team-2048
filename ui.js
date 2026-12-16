/*
 * ui.js — 2048 渲染与交互（依赖 game.js 提供的 window.Game2048）
 * 两阶段动画：① 按 transitions 用 CSS transform 滑动 → ② 130ms 后按新棋盘重建。
 * 动画期间输入直接丢弃；新游戏/撤销先清定时器再整版重建，防止幽灵块。
 */
(function () {
  'use strict';

  var G = window.Game2048;
  var SIZE = G.SIZE;
  var ANIM_MS = 130;           /* 滑动 120ms + 少量余量；用 setTimeout 而非 transitionend（后台标签页不触发） */
  var SWIPE_THRESHOLD = 24;    /* px */
  var BEST_KEY = 'team2048.best';

  var boardWrap = document.getElementById('board-wrap');
  var gridEl = document.getElementById('grid');
  var tilesEl = document.getElementById('tiles');
  var overlayEl = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlaySub = document.getElementById('overlay-sub');
  var overlayActions = document.getElementById('overlay-actions');
  var scoreEl = document.getElementById('score');
  var bestEl = document.getElementById('best');
  var scoreBox = document.getElementById('score-box');
  var btnNew = document.getElementById('btn-new');
  var btnUndo = document.getElementById('btn-undo');

  var state = G.createGame();
  var tileMap = new Map();     /* 棋盘 index → tile DOM */
  var animating = false;
  var rebuildTimer = null;
  var best = loadBest();

  /* ---------- 最高分（localStorage 可能不可用：file:// / 隐私模式，全部 try/catch） ---------- */

  function loadBest() {
    try {
      var v = parseInt(window.localStorage.getItem(BEST_KEY), 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function saveBest() {
    try { window.localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* 静默降级为内存变量 */ }
  }

  /* ---------- 静态底格 ---------- */

  function buildGrid() {
    for (var i = 0; i < SIZE * SIZE; i++) {
      var cell = document.createElement('div');
      cell.className = 'cell';
      place(cell, i);
      gridEl.appendChild(cell);
    }
  }

  function place(el, index) {
    el.style.setProperty('--x', String(index % SIZE));
    el.style.setProperty('--y', String(Math.floor(index / SIZE)));
  }

  /* ---------- 方块渲染 ---------- */

  function tileClass(value) {
    return value <= 2048 ? 'tile-' + value : 'tile-super';
  }

  function makeTile(index, value) {
    var el = document.createElement('div');
    el.className = 'tile ' + tileClass(value);
    place(el, index);
    var inner = document.createElement('div');
    inner.className = 'tile-inner';
    inner.textContent = String(value);
    el.appendChild(inner);
    return el;
  }

  /* 整版重建（新游戏 / 撤销 / 动画第二阶段），无滑动动画 */
  function renderFull(popSet, spawnIndex) {
    tilesEl.textContent = '';
    tileMap.clear();
    for (var i = 0; i < state.board.length; i++) {
      var v = state.board[i];
      if (v === 0) continue;
      var el = makeTile(i, v);
      var inner = el.firstChild;
      if (popSet && popSet.has(i)) inner.classList.add('pop');
      if (typeof spawnIndex === 'number' && i === spawnIndex) inner.classList.add('appear');
      tilesEl.appendChild(el);
      tileMap.set(i, el);
    }
  }

  /* ---------- HUD / 覆层 ---------- */

  function updateHud() {
    scoreEl.textContent = String(state.score);
    if (state.score > best) { best = state.score; saveBest(); }
    bestEl.textContent = String(best);
    btnUndo.disabled = state.history.length === 0;
  }

  function floatScore(gained) {
    if (gained <= 0) return;
    var span = document.createElement('span');
    span.className = 'score-float';
    span.textContent = '+' + gained;
    scoreBox.appendChild(span);
    window.setTimeout(function () {
      if (span.parentNode) span.parentNode.removeChild(span);
    }, 700);
  }

  function overlayVisible() { return !overlayEl.hidden; }

  function hideOverlay() { overlayEl.hidden = true; }

  function overlayButton(label, primary, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (primary ? ' btn-primary' : '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function updateOverlay() {
    overlayActions.textContent = '';
    if (state.over) {
      overlayTitle.textContent = '游戏结束';
      overlaySub.textContent = '本局得分 ' + state.score + ' · 没有可移动的方块了';
      overlayActions.appendChild(overlayButton('再来一局', true, newGame));
      overlayEl.hidden = false;
    } else if (state.won && !state.keepPlaying) {
      overlayTitle.textContent = '🎉 达成 2048！';
      overlaySub.textContent = '太棒了！要继续挑战更大的数字吗？';
      overlayActions.appendChild(overlayButton('继续挑战', true, continuePlaying));
      overlayActions.appendChild(overlayButton('新游戏', false, newGame));
      overlayEl.hidden = false;
    } else {
      hideOverlay();
    }
  }

  /* ---------- 移动（两阶段动画） ---------- */

  function clearPending() {
    if (rebuildTimer !== null) {
      window.clearTimeout(rebuildTimer);
      rebuildTimer = null;
    }
    animating = false;
  }

  function doMove(dir) {
    if (animating || overlayVisible()) return;   /* 动画期 / 覆层期输入直接丢弃 */
    var res = G.move(state, dir);
    if (!res.moved) return;                      /* 无效移动：不生成块、不动画 */
    state = res.state;
    animating = true;

    /* 阶段 1：按 transitions 把现有方块滑到目标格（合并对滑向同一格） */
    var popSet = new Set();
    res.transitions.forEach(function (t) {
      if (t.merged) popSet.add(t.to);
      t.from.forEach(function (fromIndex) {
        var el = tileMap.get(fromIndex);
        if (el) place(el, t.to);
      });
    });

    /* 阶段 2：固定延时后按新棋盘重建，播放合并/新生动画 */
    var spawnIndex = res.spawn ? res.spawn.index : null;
    var gained = res.gained;
    rebuildTimer = window.setTimeout(function () {
      rebuildTimer = null;
      renderFull(popSet, spawnIndex);
      floatScore(gained);
      updateHud();
      updateOverlay();
      animating = false;
    }, ANIM_MS);
  }

  /* ---------- 控制 ---------- */

  function newGame() {
    clearPending();
    state = G.newGame();
    renderFull();
    updateHud();
    hideOverlay();
  }

  function undo() {
    clearPending();
    var res = G.undo(state);
    if (!res.ok) return;
    state = res.state;
    renderFull();
    updateHud();
    updateOverlay();   /* 胜负标志随快照恢复，覆层同步刷新 */
  }

  function continuePlaying() {
    state = G.continueGame(state);
    hideOverlay();
  }

  btnNew.addEventListener('click', newGame);
  btnUndo.addEventListener('click', undo);

  /* ---------- 键盘：方向键 / WASD，Z 撤销，N 新游戏 ---------- */

  var KEY_DIRS = {
    arrowleft: 'left', a: 'left',
    arrowright: 'right', d: 'right',
    arrowup: 'up', w: 'up',
    arrowdown: 'down', s: 'down'
  };

  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var key = String(e.key || '').toLowerCase();
    if (key.indexOf('arrow') === 0) e.preventDefault();  /* 阻止方向键滚动页面 */

    if (key === 'n') { newGame(); return; }
    if (key === 'z') { undo(); return; }

    if (overlayVisible()) {
      /* 覆层显示时只响应其按钮语义：Enter 触发主按钮 */
      if (key === 'enter') {
        var primary = overlayActions.querySelector('.btn');
        if (primary) primary.click();
      }
      return;
    }
    var dir = KEY_DIRS[key];
    if (dir) doMove(dir);
  });

  /* ---------- 触摸：元素级 passive:false + CSS touch-action:none 双保险 ---------- */

  var touchStart = null;

  boardWrap.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1) { touchStart = null; return; }
    var t = e.touches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }, { passive: false });

  boardWrap.addEventListener('touchmove', function (e) {
    e.preventDefault();   /* 阻止页面滚动 / 下拉刷新（必须元素级显式 passive:false） */
  }, { passive: false });

  boardWrap.addEventListener('touchend', function (e) {
    if (!touchStart) return;
    var t = e.changedTouches[0];
    var dx = t.clientX - touchStart.x;
    var dy = t.clientY - touchStart.y;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;
    var dir;
    if (Math.abs(dx) > Math.abs(dy)) dir = dx > 0 ? 'right' : 'left';
    else dir = dy > 0 ? 'down' : 'up';
    doMove(dir);
  }, { passive: false });

  /* ---------- 启动 ---------- */

  buildGrid();
  renderFull();
  updateHud();
})();