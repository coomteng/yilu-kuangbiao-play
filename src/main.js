// 《一路狂飙》入口: 车库 → 战斗 → 结算 → 车库 (SPEC 5.6)。
// 固定步长主循环、画布缩放、输入、调试钩子 window.__ylkb、URL 参数。
//
// URL 参数:
//   seed=123        固定随机种子                 autoplay=1   自动玩 (bot 躲怪, 三选一按 SPEC M11 的策略; 页面打开后自动出发)
//   stage=2         直接进第 2 关                coins=99999  把存档金币设成这个数
//   timescale=4     加速                         grant=ghostskull:5,thunder:3   开局给技能
//   stub=1          用 src/render/_stub 的假模拟 (画面自查 / 压力测试)          debug=1  显示帧率和渲染耗时
import * as realCore from './core/index.js';
import * as realSkills from './skills/index.js';
import { createMeta } from './meta/index.js';
import { mountGarage } from './meta/garageView.js';
import { createRenderer } from './render/renderer.js';
import { createHud } from './ui/hud.js';
import { createLevelUp } from './ui/levelup.js';
import { createPause, createResult } from './ui/overlays.js';
import { createInput } from './ui/input.js';
import { createAutoPlay } from './ui/autoplay.js';

const MAX_STEPS_PER_FRAME = 5; // SPEC 5.6: 每帧最多补 5 步 (加速时按倍数放宽, 见 frame())
const STEP_BUDGET_MS = 30; // 一帧里模拟最多占用的时间, 防止越补越慢
const END_DELAY = 0.9; // 胜负已分 → 结算界面之间的停顿 (秒), 让爆炸演完
const MAX_CANVAS_W = 900; // 画布像素宽度上限 (720 逻辑宽度的 1.25 倍; 再大也看不出区别, 只会更慢)

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

function parseParams() {
  const q = new URLSearchParams(location.search);
  const num = (k) => {
    if (!q.has(k) || q.get(k) === '') return null;
    const n = Number(q.get(k));
    return Number.isFinite(n) ? n : null;
  };
  const flag = (k) => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
  /** @type {Array<[string, number]>} */
  const grant = [];
  for (const part of (q.get('grant') || '').split(',')) {
    const [id, n] = part.split(':');
    if (id && id.trim()) grant.push([id.trim(), Math.max(1, Math.min(20, Math.floor(Number(n)) || 1))]);
  }
  return {
    seed: num('seed'), autoplay: flag('autoplay'), stage: num('stage'), coins: num('coins'),
    timescale: num('timescale'), grant, stub: flag('stub'), debug: flag('debug'), dpr: num('dpr'), q,
  };
}

async function boot() {
  const params = parseParams();

  // ---- 模块: 默认用真模块; ?stub=1 换成假的模拟 (车库和存档始终是真的)
  let core = realCore;
  let skillsMod = realSkills;
  if (params.stub) {
    const stub = await import('./render/_stub/index.js');
    core = stub.core;
    skillsMod = stub.skills;
  }
  const { STAGES, ENEMY_TYPES, createGame } = core;
  const DT = core.DT || 1 / 60;
  const VIEW_W = core.VIEW_W || 720;
  const VIEW_H = core.VIEW_H || 1280;
  const { SKILLS, createSkillSystem } = skillsMod;

  const meta = createMeta();
  if (params.coins !== null) {
    const want = Math.max(0, Math.floor(params.coins));
    if (typeof meta.debugSet === 'function') meta.debugSet({ coins: want });
    else meta.addCoins(want - meta.save.coins);
  }

  // ---- DOM
  const garageEl = $('garage');
  const battleEl = $('battle');
  const frameEl = $('frame');
  const uiEl = $('ui');
  const canvas = /** @type {HTMLCanvasElement} */ ($('game'));

  // ---- 状态
  /** @type {'garage'|'battle'|'result'} */
  let screen = 'garage';
  /** @type {any} */ let game = null;
  /** @type {any} */ let stage = null;
  /** @type {any} */ let garage = null;
  let autoplay = params.autoplay;
  let timeScale = params.timescale !== null ? clampScale(params.timescale) : 1;
  let paused = false;
  let ended = false; // 胜负已分, 已经结算入账
  let endTimer = 0;
  /** @type {any} */ let pendingResult = null;
  let acc = 0;
  let lastTs = 0;
  let uiScale = 1;
  let frameLeft = 0, frameTop = 0;
  let fpsT = 0, fpsN = 0, fps = 0;
  let lastSeed = 0;
  // 自适应画质: 正常速度下连续 3 秒平均不到 42 帧, 就把画布分辨率降一档 (最低 0.6), 保帧率不保清晰度
  let quality = 1;
  let slowT = 0, slowN = 0;
  let renderErrors = 0;

  function clampScale(n) {
    n = Number(n);
    return Number.isFinite(n) ? Math.max(0, Math.min(32, n)) : 1;
  }

  const renderer = createRenderer({ canvas, ENEMY_TYPES });
  const bot = createAutoPlay();

  const hud = createHud(uiEl, { SKILLS, onPause: () => togglePause() });
  const input = createInput({
    area: battleEl,
    ui: uiEl,
    toLocal: (cx, cy) => ({ x: (cx - frameLeft) / uiScale, y: (cy - frameTop) / uiScale }),
    canSteer: () => screen === 'battle' && !!game && game.state.phase === 'playing' && !paused && !autoplay,
    onChoose: (i) => levelup.pick(i),
    onPause: () => togglePause(),
  });
  const levelup = createLevelUp(uiEl, { SKILLS, onPick: (i) => choose(i) });
  const pauseMenu = createPause(uiEl, { onResume: () => setPaused(false), onQuit: () => quitRun() });
  const result = createResult(uiEl, { SKILLS, onBack: () => showGarage(), onRetry: () => stage && startStage(stage.id) });

  // ---- 画布缩放: 逻辑视野 720×1280 按窗口等比缩放并居中, 适配 devicePixelRatio
  function layout() {
    const W = Math.max(1, window.innerWidth), H = Math.max(1, window.innerHeight);
    const s = Math.min(W / VIEW_W, H / VIEW_H);
    const cw = Math.max(1, Math.floor(VIEW_W * s)), ch = Math.max(1, Math.floor(VIEW_H * s));
    frameLeft = Math.floor((W - cw) / 2);
    frameTop = Math.floor((H - ch) / 2);
    frameEl.style.left = frameLeft + 'px';
    frameEl.style.top = frameTop + 'px';
    frameEl.style.width = cw + 'px';
    frameEl.style.height = ch + 'px';
    uiScale = cw / VIEW_W;
    uiEl.style.transform = `scale(${uiScale})`;
    const dpr = params.dpr !== null ? Math.max(0.5, params.dpr) : Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(64, Math.round(Math.min(MAX_CANVAS_W, cw * dpr) * quality));
    renderer.resize(pw, Math.round((pw * ch) / cw), VIEW_W, VIEW_H);
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', layout);
  layout();

  // ---- 界面切换
  function showGarage() {
    game = null;
    stage = null;
    ended = false;
    paused = false;
    pendingResult = null;
    screen = 'garage';
    input.reset();
    hud.hide();
    levelup.hide();
    pauseMenu.hide();
    result.hide();
    battleEl.hidden = true;
    garageEl.hidden = false;
    if (garage) garage.refresh();
    else garage = mountGarage(garageEl, meta, { stages: STAGES, onStart: (id) => startStage(id) });
  }

  /** 开始一局。@param {number} stageId @returns {boolean} */
  function startStage(stageId) {
    const st = STAGES.find((s) => s.id === Number(stageId));
    if (!st) {
      console.warn(`startStage: 没有第 ${stageId} 关`);
      return false;
    }
    const seed = params.seed !== null ? params.seed : (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;
    lastSeed = seed;
    const skillSystem = createSkillSystem();
    const g = createGame({ stageId: st.id, carStats: meta.carStats(), skillSystem, seed });
    for (const [id, n] of params.grant) {
      if (!SKILLS[id]) {
        console.warn(`grant: 没有技能 ${id}`);
        continue;
      }
      for (let i = 0; i < n; i++) skillSystem.grant(g.world, id);
    }
    g.drainEvents(); // 开局发放技能的事件不用提示

    game = g;
    stage = st;
    ended = false;
    paused = false;
    pendingResult = null;
    endTimer = 0;
    acc = 0;
    bot.reset();
    input.reset();
    // 车库在战斗时拆掉 (它有自己的动画循环), 回来时重新挂
    if (garage) {
      garage.destroy();
      garage = null;
    }
    garageEl.hidden = true;
    battleEl.hidden = false;
    levelup.hide();
    pauseMenu.hide();
    result.hide();
    layout();
    renderer.begin({ ground: st.ground, appearance: meta.carAppearance() });
    hud.reset(st, ENEMY_TYPES);
    hud.setAuto(autoplay);
    hud.update(g.state);
    screen = 'battle';
    return true;
  }

  function setPaused(on) {
    if (screen !== 'battle' || !game || ended) return;
    const ph = game.state.phase;
    if (on && ph !== 'playing') return;
    paused = !!on;
    if (paused) {
      input.reset();
      pauseMenu.show(`第 ${stage.id} 关 · ${stage.name}`);
    } else {
      pauseMenu.hide();
    }
  }
  function togglePause() {
    setPaused(!paused);
  }

  /** 三选一选第 i 个 */
  function choose(i) {
    if (!game || game.state.phase !== 'levelup') return;
    game.choose(i);
    if (game.state.phase !== 'levelup') levelup.hide();
    // 还在三选一: 连升两级换了一组新的, 或者这一项没选成 —— 都重新摆一遍卡片 (同时解开点击锁)
    else levelup.show(game.state.choices || [], game.state.player.level);
  }

  /** 这一局结束 (胜 / 负 / 主动撤退): 立刻结算入账, 稍后弹出结算界面 */
  function finishRun(quit) {
    if (!game || ended) return;
    ended = true;
    paused = false;
    pauseMenu.hide();
    levelup.hide();
    input.reset();
    const s = game.state;
    const won = s.phase === 'won';
    const runCoins = Math.max(0, Math.floor(s.run.coins));
    const bonus = won ? stage.clearBonus || 0 : 0;
    const res = meta.applyRunResult({ stageId: stage.id, won, coins: runCoins + bonus, kills: s.run.kills, time: s.time }) || {};
    pendingResult = {
      won, quit: !!quit, stage, kills: s.run.kills, time: s.time, level: s.player.level, bosses: s.run.bossesKilled || 0,
      coinsGained: res.coinsGained !== undefined ? res.coinsGained : runCoins + bonus, runCoins, bonus,
      totalCoins: meta.save.coins, unlockedStage: res.unlockedStage || null, player: s.player,
    };
    endTimer = quit ? 0 : END_DELAY;
    if (quit) showResult();
  }

  function showResult() {
    if (!pendingResult) return;
    hud.hide();
    result.show(pendingResult);
    pendingResult = null;
    screen = 'result';
  }

  function quitRun() {
    finishRun(true);
  }

  // 切到后台时自动暂停 (自动玩的时候不停)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !autoplay) setPaused(true);
    lastTs = 0;
  });

  // ---- 主循环: requestAnimationFrame + 固定步长累加器
  let lastRafAt = performance.now();
  function rafTick(ts) {
    requestAnimationFrame(rafTick);
    frame(ts);
    lastRafAt = performance.now();
  }
  // 兜底: requestAnimationFrame 不走的时候 (后台标签页; 无头 Chrome 的 --virtual-time-budget 只给 1~2 帧 rAF,
  // 定时器却照常走) 由定时器顶上, 否则自动玩的一局会停在原地。rAF 正常时这个定时器什么都不做。
  setInterval(() => {
    const now = performance.now();
    if (now - lastRafAt > 120) frame(now);
  }, 16);

  function frame(ts) {
    const real = lastTs ? Math.min(0.25, Math.max(0, (ts - lastTs) / 1000)) : 0;
    lastTs = ts;
    if (!game || screen === 'garage') return;
    const state = game.state;

    if (!ended) {
      if (state.phase === 'levelup') {
        if (autoplay) autoChoose();
        else if (!levelup.visible) {
          input.reset();
          levelup.show(state.choices || [], state.player.level);
        }
      } else if (levelup.visible) levelup.hide();

      if (state.phase === 'playing' && !paused) {
        acc += real * timeScale;
        // 每帧最多补 5 步; 加速时按倍数放宽, 另有时间预算兜底
        const maxSteps = Math.max(MAX_STEPS_PER_FRAME, Math.ceil(MAX_STEPS_PER_FRAME * timeScale));
        const t0 = performance.now();
        let steps = 0;
        while (acc >= DT && steps < maxSteps) {
          game.step(DT, autoplay ? bot.input(state) : input.move());
          acc -= DT;
          steps++;
          if (state.phase === 'levelup' && autoplay) autoChoose();
          if (state.phase !== 'playing') break;
          if (steps >= MAX_STEPS_PER_FRAME && performance.now() - t0 > STEP_BUDGET_MS) break;
        }
        if (acc > DT) acc = DT; // 补不完的丢掉, 不攒着
      } else acc = 0;

      if (state.phase === 'won' || state.phase === 'lost') finishRun(false);
    } else if (pendingResult) {
      endTimer -= real;
      if (endTimer <= 0) showResult();
    }

    const events = game.drainEvents();
    const frozen = paused || (!ended && state.phase === 'levelup');
    // 画面出错不能把这一局卡死 (模拟和结算照常走), 但要报出来: 前 3 次打到 console.error
    try {
      if (events.length) {
        renderer.handleEvents(events, state);
        hud.onEvents(events);
      }
      renderer.render(state, frozen ? 0 : real * (ended ? 1 : Math.min(timeScale, 4) || 0));
      if (screen === 'battle') {
        hud.update(state);
        hud.setHurt(renderer.hurt);
      }
    } catch (err) {
      if (renderErrors++ < 3) console.error('画面绘制出错:', err);
    }

    // (只统计正常在跑的帧: 单帧超过 80 毫秒算卡顿或切到了后台, 整个窗口作废)
    if (timeScale <= 1 && !frozen && !ended && real > 0 && real < 0.08 && !document.hidden) {
      slowT += real;
      slowN++;
      if (slowT >= 3) {
        if (slowN / slowT < 42 && quality > 0.6 && params.dpr === null) {
          quality = Math.max(0.6, quality * 0.8);
          layout();
        }
        slowT = 0;
        slowN = 0;
      }
    } else {
      slowT = 0;
      slowN = 0;
    }

    if (params.debug) {
      fpsN++;
      fpsT += real;
      if (fpsT >= 0.5) {
        fps = fpsN / fpsT;
        fpsN = 0;
        fpsT = 0;
        const rs = renderer.stats;
        hud.setDebug(`${fps.toFixed(0)} 帧/秒  渲染 ${rs.avgMs.toFixed(2)} 毫秒  画质 ${quality.toFixed(2)}\n怪 ${rs.enemies}/${state.enemies.length}  弹 ${rs.projectiles}/${state.projectiles.length}\n数字 ${rs.numbers}  粒子 ${rs.particles}  特效 ${rs.fx}`);
      }
    }
  }

  function autoChoose() {
    const s = game.state;
    for (let guard = 0; guard < 8 && s.phase === 'levelup'; guard++) {
      const n = (s.choices && s.choices.length) || 0;
      let i = bot.choose(s.choices || []);
      if (!(i >= 0 && i < n)) i = 0;
      if (game.choose(i) === false && s.phase === 'levelup') {
        // 选不动 (不该发生): 换一个试
        let done = false;
        for (let k = 0; k < n && !done; k++) done = game.choose(k) !== false && s.phase !== 'levelup';
        if (!done) break;
      }
    }
    if (s.phase !== 'levelup') levelup.hide();
  }

  // ---- 调试钩子 (SPEC 5.6; qa 的端到端测试依赖它)
  /** @type {any} */ (window).__ylkb = {
    meta,
    getGame: () => game,
    startStage: (id) => startStage(id),
    setAutoPlay: (on) => {
      autoplay = !!on;
      if (autoplay) input.reset();
      hud.setAuto(autoplay);
    },
    setTimeScale: (n) => {
      timeScale = clampScale(n);
    },
    screen: () => screen,
    // ---- SPEC 之外的补充 (自查用)
    renderer,
    params,
    getSeed: () => lastSeed,
    setPaused: (on) => setPaused(on),
    isPaused: () => paused,
    getQuality: () => quality,
    renderErrorCount: () => renderErrors,
    backToGarage: () => showGarage(),
    stubbed: params.stub,
  };

  showGarage();
  const bootEl = $('boot');
  if (bootEl) bootEl.remove();
  requestAnimationFrame(rafTick);

  // ?stage=N 直接进第 N 关; ?autoplay=1 页面打开后自动出发 (没给 stage 就打第 1 关)
  if (params.stage !== null) {
    if (!startStage(params.stage)) console.warn(`?stage=${params.stage} 无效, 留在车库`);
  } else if (params.autoplay || params.stub) {
    startStage(STAGES[0].id);
  }
}

boot().catch((err) => {
  const el = document.getElementById('boot');
  if (el) {
    el.classList.add('yk-err');
    el.textContent = '启动失败: ' + (err && err.message ? err.message : String(err));
  }
  throw err;
});
