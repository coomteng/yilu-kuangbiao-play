// 《一路狂飙》入口: 车库 → 战斗 → 结算 → 车库 (SPEC 5.6)。
// 固定步长主循环、画布缩放、输入、调试钩子 window.__ylkb、URL 参数。
//
// URL 参数:
//   seed=123        固定随机种子                 autoplay=1   自动玩 (bot 躲怪, 三选一按 SPEC M11 的策略; 页面打开后自动出发)
//   stage=2         直接进第 2 关                coins=99999  把存档金币设成这个数
//   timescale=4     加速                         grant=ghostskull:5,thunder:3   开局给技能
//   difficulty=easy 这次打开用这个难度 (easy / normal / hard), 不改存下来的设置
//   renderer=2d     强制用 Canvas 2D 画 (默认: 能用 WebGL 就用 WebGL)          quality=0.6  固定画质, 不自动调
//   renderer=3d     3D 画法 (原型): 斜视相机, 怪和车是 3D 模型。相机: pitch=45 (视线和地面的夹角, 度) fov=30 camw=640 (战车那一行的视野宽度) lead=0
//                   models=blocks 怪画成方块小人 (不下载丧尸模型, 用来对比帧率)
//   lang=de         这次打开用这种语言 (zh / en / de / fr / it), 不改存下来的设置; 不给就用上次选的, 再不然看浏览器语言
//   stub=1          用 src/render/_stub 的假模拟 (画面自查 / 压力测试)          debug=1  显示帧率和渲染耗时
import * as realCore from './core/index.js';
import * as realSkills from './skills/index.js';
import { createMeta } from './meta/index.js';
import { mountGarage } from './meta/garageView.js';
import { createRenderer } from './render/renderer.js';
import { loadEnemyModels } from './render/enemyModels.js';
import { createHud } from './ui/hud.js';
import { createLevelUp } from './ui/levelup.js';
import { createPause, createResult } from './ui/overlays.js';
import { createInput } from './ui/input.js';
import { createAutoPlay } from './ui/autoplay.js';
import { LANGS, t, getLang, setLang, pickLang, fmtNum } from './i18n/index.js';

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
    difficulty: q.get('difficulty') || null, lang: q.get('lang') || null,
    renderer: q.get('renderer') || null, models: q.get('models') || null, pitch: num('pitch'), fov: num('fov'), camw: num('camw'), lead: num('lead'), quality: num('quality'), numbers: q.get('numbers') || null, carcache: q.get('carcache'), carfps: num('carfps'),
  };
}

async function boot() {
  const params = parseParams();
  // 先按链接参数和浏览器语言定一个语言 (这时还没读到"上次选的"): 万一后面启动失败, 报错也是玩家看得懂的语言
  const browserLangs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  setLang(pickLang({ query: params.lang, languages: browserLangs }));

  // ---- 模块: 默认用真模块; ?stub=1 换成假的模拟 (车库和存档始终是真的)
  let core = realCore;
  let skillsMod = realSkills;
  if (params.stub) {
    const stub = await import('./render/_stub/index.js');
    core = stub.core;
    skillsMod = stub.skills;
  }
  const { STAGES, ENEMY_TYPES, createGame } = core;
  // 难度 (SPEC M14): 假模块没有难度表, 那时只有"普通"
  const DIFFICULTIES = core.DIFFICULTIES || [{ id: 'normal', get name() { return t('difficulty.normal.name'); }, desc: '' }];
  const difficultyDef = (id) => DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES.find((d) => d.id === 'normal') || DIFFICULTIES[0];
  const DT = core.DT || 1 / 60;
  const VIEW_W = core.VIEW_W || 720;
  const VIEW_H = core.VIEW_H || 1280;
  const { SKILLS, createSkillSystem } = skillsMod;

  const meta = createMeta();

  // ---- 语言 (SPEC M16): 链接里的 ?lang= > 上次在车库里选的 > 浏览器语言 > 英文
  /** 把当前语言写到页面上: <html lang> (样式按它区分中文和拉丁文字的排版) 和标签页标题 */
  function applyLang() {
    const def = LANGS.find((l) => l.id === getLang());
    if (def) document.documentElement.lang = def.htmlLang;
    document.title = t('app.title');
  }
  setLang(pickLang({ query: params.lang, saved: typeof meta.language === 'function' ? meta.language() : '', languages: browserLangs }));
  applyLang();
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
  /** 这一局的难度 @type {{id: string, name: string}} */
  let difficulty = difficultyDef('normal');
  const diffSuffix = () => (difficulty && difficulty.id !== 'normal' ? ` · ${difficulty.name}` : '');
  // 自适应画质: 帧率不够就把画布的像素数降一档, 保帧率不保清晰度。
  // WebGL: 降档只是改画布和帧缓冲的大小, 贴图不用重建, 所以档位可以细、可以降也可以升。
  // Canvas 2D: 降档要按新尺寸重建全部贴图 (会卡一下), 所以只降不升, 档位也少。
  let quality = 1;
  const MIN_QUALITY = 0.45;
  let qT = 0, qN = 0; // 统计窗口: 经过的时间 (秒) 和帧数
  let goodWindows = 0; // 连续多少个窗口帧率是满的 (WebGL 用来决定要不要升回去)
  let qHold = 0; // 刚调过画质: 这段时间 (秒) 里不统计, 等画面稳下来
  let renderErrors = 0;

  function clampScale(n) {
    n = Number(n);
    return Number.isFinite(n) ? Math.max(0, Math.min(32, n)) : 1;
  }

  // 3D 画法: 怪的模型 (SPEC M17)。读不到就用方块小人, 不挡着游戏
  /** @type {any} */ let enemyModels = null;
  if (params.renderer === '3d' && params.models !== 'blocks') {
    try {
      enemyModels = await loadEnemyModels();
    } catch (err) {
      console.warn('enemy models not loaded, drawing block figures instead:', err);
    }
  }
  const renderer = createRenderer({
    canvas, ENEMY_TYPES, enemyModels, backend: params.renderer === '2d' ? '2d' : params.renderer === '3d' ? '3d' : 'auto',
    camera: { pitch: params.pitch ?? undefined, fov: params.fov ?? undefined, width: params.camw ?? undefined, lead: params.lead ?? undefined },
  });
  if (params.numbers) renderer.setNumberMode(params.numbers);
  if (params.carcache !== null) renderer.setCarCache(params.carcache !== '0');
  if (params.carfps !== null) renderer.setCarFps(params.carfps);
  const isGL = renderer.backend !== '2d'; // 'webgl' 或 '3d'
  if (params.quality !== null) quality = Math.max(0.3, Math.min(1, params.quality));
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
    const full = Math.max(64, Math.round(Math.min(MAX_CANVAS_W, cw * dpr)));
    if (isGL) renderer.resize(full, Math.round((full * ch) / cw), VIEW_W, VIEW_H, quality);
    else {
      const pw = Math.max(64, Math.round(full * quality));
      renderer.resize(pw, Math.round((pw * ch) / cw), VIEW_W, VIEW_H);
    }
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
    else mountGarageView();
  }
  function mountGarageView() {
    garage = mountGarage(garageEl, meta, {
      stages: STAGES, difficulties: DIFFICULTIES.length > 1 ? DIFFICULTIES : undefined, onStart: (id) => startStage(id),
      languages: LANGS, language: getLang(), onLanguage: (id) => changeLang(id),
    });
  }
  /** 玩家在车库里换语言: 记住, 然后把车库按新语言重建 (战斗界面里固定的文字会自己跟着变, 见 ui/dom.js 的 ht) */
  function changeLang(id) {
    if (!setLang(id)) return;
    if (typeof meta.setLanguage === 'function') meta.setLanguage(id);
    applyLang();
    if (screen === 'garage' && garage) {
      garage.destroy();
      mountGarageView();
    }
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
    difficulty = difficultyDef(params.difficulty || (typeof meta.difficulty === 'function' ? meta.difficulty() : 'normal'));
    const g = createGame({ stageId: st.id, carStats: meta.carStats(), skillSystem, seed, difficulty: difficulty.id });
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
      pauseMenu.show(t('stage.title', { n: stage.id, name: stage.name }) + diffSuffix());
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
      won, quit: !!quit, stage, difficultyName: difficulty && difficulty.id !== 'normal' ? difficulty.name : '', kills: s.run.kills, time: s.time, level: s.player.level, bosses: s.run.bossesKilled || 0,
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

    // ---- 自适应画质
    // 以前: 单帧超过 80 毫秒就认为是切到了后台, 整个统计窗口作废。结果在最慢的设备上 (每帧都超过 80 毫秒)
    // 窗口永远攒不满, 画质一直不降。现在: 只丢掉超过 400 毫秒的那一帧 (真的切走了), 其余的都算。
    if (params.quality === null && params.dpr === null && timeScale <= 1 && !frozen && !ended && !document.hidden && real > 0) {
      if (qHold > 0) qHold -= real;
      else if (real < 0.4) {
        qT += real;
        qN++;
        const win = isGL ? 1 : 2; // 统计窗口 (秒)
        if (qT >= win) {
          const f = qN / qT;
          let next = quality;
          if (f < 50 && quality > MIN_QUALITY) {
            // 离 60 帧越远, 降得越多 (帧时间大致和像素数成正比); 一次最多降到原来的 0.6
            next = Math.max(MIN_QUALITY, quality * Math.max(0.6, Math.min(0.9, Math.sqrt(f / 58))));
            goodWindows = 0;
          } else if (isGL && f >= 58 && quality < 1) {
            // 帧率是满的: 连续 6 个窗口都满, 试着升回一小档 (只有 WebGL 升, 因为不花重建的时间)
            if (++goodWindows >= 6) {
              next = Math.min(1, quality * 1.12);
              goodWindows = 0;
            }
          } else goodWindows = 0;
          if (Math.abs(next - quality) > 0.005) {
            quality = next;
            layout();
            qHold = isGL ? 0.3 : 1; // 等一下再统计 (Canvas 2D 重建贴图那一下很慢, 不能算进去)
          }
          qT = 0;
          qN = 0;
        }
      }
    } else {
      qT = 0;
      qN = 0;
    }

    if (params.debug) {
      fpsN++;
      fpsT += real;
      if (fpsT >= 0.5) {
        fps = fpsN / fpsT;
        fpsN = 0;
        fpsT = 0;
        const rs = renderer.stats;
        const backendText = (renderer.backend === '3d' ? `3D ${rs.triangles} tris  ` : '') + (isGL ? t('debug.gl', { calls: rs.drawCalls, quads: rs.quads }) : 'Canvas 2D');
        hud.setDebug([
          t('debug.line1', { fps: fps.toFixed(0), ms: fmtNum(rs.avgMs.toFixed(2)), q: fmtNum(quality.toFixed(2)), backend: backendText }),
          t('debug.line2', { a: rs.enemies, b: state.enemies.length, c: rs.projectiles, d: state.projectiles.length }),
          t('debug.line3', { n: rs.numbers, p: rs.particles, f: rs.fx }),
        ].join('\n'));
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
    getBackend: () => renderer.backend,
    getSeed: () => lastSeed,
    setPaused: (on) => setPaused(on),
    isPaused: () => paused,
    getQuality: () => quality,
    getDifficulty: () => difficulty.id,
    getLang: () => getLang(),
    setLang: (id) => changeLang(id),
    t,
    renderErrorCount: () => renderErrors,
    backToGarage: () => showGarage(),
    /** 自查用: 把指定的几张卡摆到三选一界面上 (不改对局; 要在对局处于三选一时调用, 否则下一帧就被收起)。list: [[技能 id, 等级], ...] */
    debugShowLevelUp: (list) => levelup.show(list.map(([id, level]) => {
      const d = SKILLS[id];
      const fuse = d.kind === 'fusion' && level === 1;
      const desc = fuse ? t('skill.fusionCard', { a: SKILLS[d.fusionOf[0]].name, b: SKILLS[d.fusionOf[1]].name, desc: d.levelDesc(level) }) : d.levelDesc(level);
      return { id, kind: d.kind, name: d.name, desc, glyph: d.glyph, color: d.color, level, isNew: level === 1 };
    }), 99),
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
    el.textContent = t('boot.failed', { msg: err && err.message ? err.message : String(err) });
  }
  throw err;
});
