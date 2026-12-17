// 战斗画面的总装: 把地面、区域、掉落物、怪、汽车、弹体、特效、伤害数字按顺序画到一张画布上。
// 只读 game.state 和事件, 不改模拟。Math.random 只用在表现上 (SPEC 3 允许)。
//
//   const r = createRenderer({ canvas, ENEMY_TYPES })
//   r.resize(pixelW, pixelH, viewW, viewH)   画布像素尺寸 + 逻辑视野 (世界单位)
//   r.begin({ ground, appearance })           新的一局
//   r.handleEvents(events, state)             每帧: game.drainEvents() 的结果
//   r.render(state, fxDt)                     每帧: fxDt = 表现用的时间步 (暂停时传 0)
import { drawCar, carShadowPath, CAR_SHADOW } from '../meta/carArt.js';
import { createGL2D } from './gl2d.js';
import { createCamera } from './camera3d.js';
import { createModels3D } from './models3d.js';
import { modelFor } from './enemyModels.js';
import { parseColor } from './util.js';
import { TAU, setSpriteScale, mulberry32, GLOW_DIV, fin, pos } from './util.js';
import { createGround } from './ground.js';
import { createEnemyLayer } from './enemies.js';
import { createProjectileLayer } from './projectiles.js';
import { createFxLayer } from './fx.js';
import { createPickupLayer } from './pickups.js';
import { createParticles, P_SQUARE, P_GLOW, P_SMOKE } from './particles.js';
import { createNumbers } from './numbers.js';

/** 每帧最多给多少次击杀做碎屑 (一齐射能杀上百只) */
const KILL_BURSTS_PER_FRAME = 26;

/** 车的缓存贴图: 每秒重画多少次 (车上的动画: 尾焰、雷达、扫描), 以及取多大的范围 (光柱和激光伸到车外) */
const CAR_FPS = 30;
const CAR_FPS_LOW = 15;
const CAR_HALF = 152;

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {any} o.ENEMY_TYPES
 * @param {'auto'|'webgl'|'2d'|'3d'} [o.backend] 'auto' (默认): 能用 WebGL 就用, 不能就用 Canvas 2D。
 *   '3d' (原型): 斜视的透视相机, 怪和车是 3D 模型, 其余图层贴在地面上; 设备不支持时退回 'webgl' 或 '2d'
 * @param {{pitch?: number, fov?: number, width?: number, lead?: number}} [o.camera] 3D 画法的相机 (见 camera3d.js)
 * @param {any} [o.enemyModels] 3D 画法: 丧尸模型 (enemyModels.js 的 parseEnemyModels 的结果); 不给时怪是方块小人
 */
export function createRenderer({ canvas: canvas0, ENEMY_TYPES, backend: wantBackend = 'auto', camera: cameraOpts, enemyModels = null }) {
  let canvas = canvas0;
  /** @type {any} */
  let ctx = null;
  let backend = '2d';
  /** @type {any} 3D 画法: 模型的绘制 */
  let models = null;
  if (wantBackend !== '2d') {
    const g = createGL2D(canvas, { depth: wantBackend === '3d' });
    if (g && !g.broken) {
      ctx = g;
      backend = 'webgl';
      if (wantBackend === '3d') {
        try {
          models = createModels3D(g.gl, enemyModels);
        } catch (err) {
          console.warn('3D init failed, using the 2D WebGL renderer:', err);
          models = null;
        }
        if (models) backend = '3d';
      }
    } else if (g && g.broken) {
      // 这张画布已经被 WebGL 占用了, 不能再拿 2D: 换一张一模一样的
      const fresh = /** @type {HTMLCanvasElement} */ (canvas.cloneNode(false));
      canvas.replaceWith(fresh);
      canvas = fresh;
    }
  }
  if (!ctx) ctx = canvas.getContext('2d', { alpha: false });
  const is3D = backend === '3d';
  const isGL = backend !== '2d';
  const cam = is3D ? createCamera({ farLimit: 1150, ...(cameraOpts || {}) }) : null;
  /** 3D: 各图层出坐标用的"俯视像素"范围 (不是真的画布); 2D: 就是画布 */
  let lw = 0, lh = 0;
  const fog = { start: 1e9, end: 2e9, color: [0, 0, 0] };
  /**
   * 3D 画法的开关 (量性能用)。noshadow / low (方块小人用面数少的) / noanim (不迈步) / blocks (怪画成方块小人, 不用丧尸模型) 默认都关。
   * lod、shadow 默认 'auto': 画质被自动调低后 (设备吃力, 画布也小了), 小怪换成面数减半的模型 (< 0.75), 再低就不画影子 (< 0.5)。
   * 也可以设成 true / false 强制开关。首领始终用面数多的模型。
   */
  const x3d = { noshadow: false, low: false, noanim: false, blocks: false, lod: /** @type {'auto'|boolean} */ ('auto'), shadow: /** @type {'auto'|boolean} */ ('auto') };
  const pt = [0, 0, 0];
  const ground = createGround();
  const particles = createParticles();
  const enemies = createEnemyLayer(ENEMY_TYPES);
  const projectiles = createProjectileLayer(particles);
  const fx = createFxLayer(particles);
  const pickups = createPickupLayer();
  const numbers = createNumbers();
  const rnd = mulberry32(4242);

  let pw = 0, ph = 0, S = 1, viewW = 720, viewH = 1280;
  let appearance = { tier: 1, parts: {} };
  let t = 0; // 表现用的时钟 (秒)
  let frame = 0;
  let shakeAmp = 0;
  let killBudget = KILL_BURSTS_PER_FRAME;
  let playerGone = false; // 失败后车炸掉了
  let hurtFlash = 0;
  /** @type {string[]} */
  let mounts = [];
  let mountsKey = '';
  // 车的缓存贴图。WebGL 必须用 (车是用 2D 接口画的)。Canvas 2D 上默认不用: 量过, 没有更快
  // (重场景 26 对 27.6 帧), 而且缓存的车每秒只更新 30 次、转动时略糊。
  let useCarCache = isGL;
  /** @type {HTMLCanvasElement|null} */ let carCanvas = null;
  /** @type {CanvasRenderingContext2D|null} */ let carG = null;
  let carKey = '';
  // carShadowPath 用到的画笔: 把圆角矩形 / 多边形的路径转给当前的后端 (WebGL 后端没有 arcTo, 圆角用折线近似)
  const shadowPen = {
    beginPath() {},
    moveTo(x, y) { ctx.moveTo(x, y); this.lx = x; this.ly = y; },
    lineTo(x, y) { ctx.lineTo(x, y); this.lx = x; this.ly = y; },
    closePath() { ctx.closePath(); },
    rect(x, y, w, h) { ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); },
    /** 圆角: 从当前点经拐角 (x1, y1) 朝 (x2, y2), 半径 r */
    arcTo(x1, y1, x2, y2, r) {
      const ax = this.lx - x1, ay = this.ly - y1, bx = x2 - x1, by = y2 - y1;
      const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
      const sx = x1 + (ax / la) * r, sy = y1 + (ay / la) * r, ex = x1 + (bx / lb) * r, ey = y1 + (by / lb) * r;
      for (let i = 0; i <= 4; i++) {
        const u = i / 4, w = 1 - u;
        ctx.lineTo(w * w * sx + 2 * w * u * x1 + u * u * ex, w * w * sy + 2 * w * u * y1 + u * u * ey);
      }
      this.lx = ex;
      this.ly = ey;
    },
    quadraticCurveTo(cx, cy, x, y) {
      const x0 = this.lx, y0 = this.ly;
      for (let i = 1; i <= 6; i++) {
        const u = i / 6, w = 1 - u;
        ctx.lineTo(w * w * x0 + 2 * w * u * cx + u * u * x, w * w * y0 + 2 * w * u * cy + u * u * y);
      }
      this.lx = x;
      this.ly = y;
    },
    lx: 0, ly: 0,
  };
  const stats = { ms: 0, avgMs: 0, maxMs: 0, frames: 0, triangles: 0, enemies: 0, projectiles: 0, numbers: 0, numbersDrawn: 0, particles: 0, fx: 0, quads: 0, drawCalls: 0 };
  /** 自查用: 把某一层关掉来量它的耗时, 例如 renderer.skip.enemies = true */
  const skip = { ground: false, zones: false, pickups: false, particles: false, enemies: false, player: false, projectiles: false, fx: false, numbers: false };
  // 发光层: 半分辨率的离屏画布, 柔光都画在这里, 每帧一次性 'lighter' 合成 (见 util.js 的 GLOW_DIV)。
  // 层内部用普通混合 (预乘 alpha 下淡的光叠起来近似相加, 叠多了收敛到光的本色而不是一片死白), 也比层内 'lighter' 快。
  // WebGL: 发光层是显卡上的帧缓冲 (ctx.glow), 不需要这张离屏画布。
  const glowCanvas = isGL ? null : document.createElement('canvas');
  const gctx = isGL ? ctx.glow : glowCanvas.getContext('2d');
  let glowW = 1, glowH = 1;
  const gv = { ctx: gctx, S: 1, offX: 0, offY: 0, pw: 0, ph: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  let glowDirty = null; // 上一帧画过的矩形 [x, y, w, h], 下一帧开头清掉
  // Canvas 2D 上伤害数字默认用文字接口画: 量过, 位图数字在 2D 上没有更快 (重场景 26 对 26.9 帧, 压力场景 14 对 15.4 帧)。
  const v = { ctx, S: 1, offX: 0, offY: 0, pw: 0, ph: 0, t: 0, frame: 0, g: gv, numberMode: isGL ? 'atlas' : 'text' };
  let quality = 1;
  let carFps = CAR_FPS;
  let carFpsFixed = false; // 用 setCarFps 固定过: 不再跟着画质变

  /**
   * @param {number} pixelW 满画质时画布的像素宽 @param {number} pixelH
   * @param {number} [vw] 逻辑视野 (世界单位) @param {number} [vh]
   * @param {number} [q] 画质 (0..1], 只对 WebGL 有意义: 各图层仍按满画质的像素出坐标, 画布和帧缓冲按 q 缩小、由显卡缩放,
   *   所以降画质不用重建任何贴图。Canvas 2D 没有这条路: 调用者直接把 pixelW / pixelH 传小 (贴图会按新尺寸重建)。
   */
  function resize(pixelW, pixelH, vw = 720, vh = 1280, q = 1) {
    pw = Math.max(1, Math.round(pixelW));
    ph = Math.max(1, Math.round(pixelH));
    viewW = vw;
    viewH = vh;
    quality = isGL ? Math.max(0.25, Math.min(1, q)) : 1;
    const rw = Math.max(1, Math.round(pw * quality)), rh = Math.max(1, Math.round(ph * quality));
    if (canvas.width !== rw) canvas.width = rw;
    if (canvas.height !== rh) canvas.height = rh;
    const oldS = S;
    if (is3D) {
      // 贴图的精度按"目标点那一行"的放大倍数定; 各图层的坐标范围 = 相机能看到的那块地面
      cam.setAspect(pw / ph);
      S = Math.min(2, pw / cam.width);
      const fp = cam.footprint;
      lw = Math.ceil((fp.maxX - fp.minX) * S);
      lh = Math.ceil((fp.maxY - fp.minY) * S);
      // 最远处的地面起一点雾, 把视野的尽头盖住
      cam.setTarget(0, 0);
      cam.project(0, fp.minY, 0, pt);
      fog.end = pt[2];
      cam.project(0, fp.minY * 0.8, 0, pt);
      fog.start = fp.clamped ? pt[2] : fog.end * 4;
    } else {
      S = pw / viewW;
      lw = pw;
      lh = ph;
    }
    setSpriteScale(S);
    glowW = Math.ceil(lw / GLOW_DIV) + 2;
    glowH = Math.ceil(lh / GLOW_DIV) + 2;
    if (is3D) {
      // 发光层的帧缓冲不用比屏幕更细
      const k = Math.min(1, ((quality * pw) / lw) * 1.2);
      ctx.resize3D(lw, lh, glowW, glowH, Math.max(1, Math.ceil(glowW * k)), Math.max(1, Math.ceil(glowH * k)), rw, rh, pw, ph);
      if (S !== oldS) ctx.resetAtlas();
    } else if (isGL) {
      ctx.resize(pw, ph, glowW, glowH, rw, rh);
      if (S !== oldS) ctx.resetAtlas(); // 贴图是按缩放生成的: 缩放变了, 旧的都没用了
    } else {
      ctx.imageSmoothingEnabled = false;
      glowCanvas.width = glowW;
      glowCanvas.height = glowH;
      gctx.imageSmoothingEnabled = true;
    }
    glowDirty = null;
    carKey = '';
    // 画质降了说明设备吃力: 车的缓存贴图改成每秒更新 15 次。满级车画一次要上百条路径, 是 CPU 上很贵的一项
    // (量过: 没有 GPU、降速 6 倍, 简单难度 34 → 38.5 帧, 压力场景 26.9 → 29.7 帧)。
    // 车上动得快的只有尾焰的闪烁, 雷达和扫描都是慢动作。
    if (!carFpsFixed) carFps = quality < 0.999 ? CAR_FPS_LOW : CAR_FPS;
  }

  function begin(opts = {}) {
    ground.setPalette(opts.ground);
    if (is3D) {
      const c = parseColor(ground.base);
      fog.color = [(c[0] / 255) * 0.72, (c[1] / 255) * 0.74, (c[2] / 255) * 0.8];
    }
    appearance = opts.appearance || { tier: 1, parts: {} };
    particles.clear();
    numbers.clear();
    fx.clear();
    shakeAmp = 0;
    playerGone = false;
    hurtFlash = 0;
    mountsKey = '';
    carKey = '';
  }

  function addShake(a) {
    if (a > shakeAmp) shakeAmp = Math.min(14, a);
  }

  function inView(x, y, state, margin = 60) {
    const p = state.player;
    if (is3D) {
      const fp = cam.footprint, dx = x - p.x, dy = y - p.y + cam.lead;
      return dx > fp.minX - margin && dx < fp.maxX + margin && dy > fp.minY - margin && dy < fp.maxY + margin;
    }
    return Math.abs(x - p.x) < viewW / 2 + margin && Math.abs(y - p.y) < viewH / 2 + margin;
  }

  function killBurst(ev, state) {
    const def = ENEMY_TYPES[ev.enemyType] || { color: '#4f8fe0', accent: '#2b5aa6', r: 14 };
    const big = ev.boss ? 3 : ev.elite ? 2 : 1;
    if (big === 1) {
      if (killBudget <= 0) return;
      killBudget--;
    }
    const r = def.r || 14;
    const n = ev.boss ? 46 : ev.elite ? 16 : 5;
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU, sp = (70 + rnd() * 210) * (ev.boss ? 2.2 : big === 2 ? 1.4 : 1);
      particles.spawn(P_SQUARE, ev.x + (rnd() - 0.5) * r, ev.y + (rnd() - 0.5) * r, Math.cos(a) * sp, Math.sin(a) * sp - 30,
        0.32 + rnd() * 0.3 * big, (2 + rnd() * 2.4) * (big > 1 ? 1.4 : 1), 0.6, i % 3 === 0 ? def.accent : def.color, 3.2);
    }
    particles.spawn(P_GLOW, ev.x, ev.y, 0, 0, 0.16, r * 1.5, r * 0.5, '#ffffff', 0);
    if (ev.boss) {
      for (let i = 0; i < 7; i++) {
        const a = rnd() * TAU, d = rnd() * r * 1.4;
        addShake(fx.spawn({ kind: 'explosion', x: ev.x + Math.cos(a) * d, y: ev.y + Math.sin(a) * d, r: 70 + rnd() * 70 }, true));
      }
      fx.spawn({ kind: 'ring', x: ev.x, y: ev.y, r: 330, color: '#ffd08a' }, true);
      addShake(13);
    } else if (ev.elite) {
      fx.spawn({ kind: 'ring', x: ev.x, y: ev.y, r: 90, color: '#ffc83a' }, true);
      addShake(3);
    }
    void state;
  }

  /** @param {any[]} events @param {any} state */
  function handleEvents(events, state) {
    const p = state.player;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev) continue;
      switch (ev.type) {
        case 'damage':
          if (inView(ev.x, ev.y, state, 30)) numbers.add(ev.x, ev.y, ev.amount, ev.crit, ev.element);
          break;
        case 'kill':
          if (ev.boss || inView(ev.x, ev.y, state)) killBurst(ev, state);
          break;
        case 'fx': {
          const far = ev.kind === 'beam' || ev.kind === 'chain' || ev.kind === 'bolt' || ev.kind === 'ring';
          const vis = far || inView(fin(ev.x), fin(ev.y), state, pos(ev.r, 0, 2000) + 120);
          if (vis) addShake(fx.spawn(ev, true));
          break;
        }
        case 'playerHit':
          addShake(Math.min(10, 4 + (ev.amount / Math.max(1, p.maxHp)) * 40));
          hurtFlash = 0.22;
          for (let k = 0; k < 6; k++) {
            const a = rnd() * TAU;
            particles.spawn(P_SQUARE, p.x, p.y, Math.cos(a) * 240, Math.sin(a) * 240, 0.3, 2.6, 0.6, k % 2 ? '#ff5a4a' : '#ffd0a0', 3);
          }
          break;
        case 'pickup':
          if (ev.kind === 'heal') fx.spawn({ kind: 'ring', x: p.x, y: p.y, r: 80, color: '#7be08a' }, true);
          else if (ev.kind === 'magnet') fx.spawn({ kind: 'ring', x: p.x, y: p.y, r: 260, color: '#e06bd1' }, true);
          break;
        case 'levelup':
          fx.spawn({ kind: 'ring', x: p.x, y: p.y, r: 190, color: '#ffe36a' }, true);
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * TAU;
            particles.spawn(P_GLOW, p.x, p.y, Math.cos(a) * 260, Math.sin(a) * 260, 0.5, 7, 1, '#ffe36a', 2.5);
          }
          break;
        case 'gameOver': {
          playerGone = true;
          for (let k = 0; k < 5; k++) {
            const a = rnd() * TAU, d = rnd() * 40;
            fx.spawn({ kind: 'explosion', x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d, r: 80 + rnd() * 50 }, true);
          }
          for (let k = 0; k < 26; k++) {
            const a = rnd() * TAU, sp = 120 + rnd() * 380;
            particles.spawn(P_SQUARE, p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.6 + rnd() * 0.5, 3 + rnd() * 3, 1, k % 3 ? '#3a3f48' : '#ff8a2a', 2.4);
          }
          for (let k = 0; k < 6; k++) particles.spawn(P_SMOKE, p.x + (rnd() - 0.5) * 50, p.y + (rnd() - 0.5) * 50, (rnd() - 0.5) * 40, -40 - rnd() * 40, 1.2, 14, 30, '#2c2f36', 0.6);
          addShake(14);
          break;
        }
        case 'stageClear':
          fx.spawn({ kind: 'ring', x: p.x, y: p.y, r: 620, color: '#ffe36a' }, true);
          break;
        default:
          break;
      }
    }
  }

  /** 屏幕外的 Boss: 在画面边缘画一个指向它的红色箭头 */
  function bossPointer(state) {
    const b = state.boss;
    if (!b || b.dead) return;
    const p = state.player;
    const dx = b.x - p.x, dy = b.y - p.y;
    const hw = viewW / 2 - 46, hh = viewH / 2 - 150;
    if (Math.abs(dx) < viewW / 2 && Math.abs(dy) < viewH / 2) return;
    const k = Math.min(hw / Math.max(1e-6, Math.abs(dx)), hh / Math.max(1e-6, Math.abs(dy)));
    const x = pw / 2 + dx * k * S, y = ph / 2 + dy * k * S;
    const a = Math.atan2(dy, dx);
    ctx.setTransform(S, 0, 0, S, x, y);
    ctx.rotate(a);
    ctx.globalAlpha = 0.72 + 0.28 * Math.sin(t * 9);
    ctx.beginPath();
    ctx.moveTo(26, 0);
    ctx.lineTo(-12, -18);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-12, 18);
    ctx.closePath();
    ctx.fillStyle = '#ff3b30';
    ctx.strokeStyle = '#2a0006';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function drawPlayer(state) {
    const p = state.player;
    if (playerGone) return;
    // 本局的武器技能 → 车上的挂载
    const sk = p.skills;
    let key = '';
    for (let i = 0; i < sk.length; i++) key += sk[i].id + ',';
    if (key !== mountsKey) {
      mountsKey = key;
      mounts = sk.map((s) => s.id);
    }
    const blink = state.phase === 'playing' && p.invulnUntil > state.time && ((t * 22) | 0) & 1;
    if (useCarCache) {
      // 车先画进一张离屏贴图 (车头朝右, 不带阴影), 每秒只重画 CAR_FPS 次; 每帧把这张贴图转到当前朝向贴上去。
      // 阴影固定朝右下, 不能跟着贴图转, 所以单独画。
      const tick = (t * carFps) | 0;
      const key = mountsKey + '|' + tick;
      if (key !== carKey) {
        carKey = key;
        if (!carCanvas) {
          carCanvas = document.createElement('canvas');
          carG = carCanvas.getContext('2d');
        }
        const side = Math.ceil(CAR_HALF * 2 * S);
        if (carCanvas.width !== side) {
          carCanvas.width = side;
          carCanvas.height = side;
        } else carG.clearRect(0, 0, side, side);
        carG.setTransform(S, 0, 0, S, side / 2, side / 2);
        drawCar(carG, appearance, { x: 0, y: 0, angle: 0, scale: 1, time: tick / carFps, mounts, shadow: false });
        carG.setTransform(1, 0, 0, 1, 0, 0);
        if (isGL) ctx.refreshImage(carCanvas);
      }
      if (isGL) ctx.group = 'car';
      ctx.setTransform(S, 0, 0, S, v.offX + (p.x + CAR_SHADOW.dx) * S, v.offY + (p.y + CAR_SHADOW.dy) * S);
      ctx.rotate(p.angle);
      ctx.globalAlpha = CAR_SHADOW.alpha * (blink ? 0.45 : 1);
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      carShadowPath(shadowPen, appearance.tier);
      ctx.fill();
      ctx.setTransform(1, 0, 0, 1, v.offX + p.x * S, v.offY + p.y * S);
      ctx.rotate(p.angle);
      ctx.globalAlpha = blink ? 0.45 : 1;
      if (!isGL) ctx.imageSmoothingEnabled = true;
      ctx.drawImage(carCanvas, -carCanvas.width / 2, -carCanvas.height / 2);
      if (!isGL) ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
      ctx.setTransform(S, 0, 0, S, v.offX, v.offY);
    } else {
      ctx.setTransform(S, 0, 0, S, v.offX, v.offY);
      if (blink) ctx.globalAlpha = 0.45;
      drawCar(ctx, appearance, { x: p.x, y: p.y, angle: p.angle, scale: 1, time: t, mounts });
      ctx.globalAlpha = 1;
    }
    // 受伤后车下面的小血条
    if (p.hp < p.maxHp && p.hp > 0) {
      const w = 64, h = 7, x = p.x - w / 2, y = p.y + 54;
      ctx.fillStyle = 'rgba(8,10,14,0.78)';
      ctx.fillRect(x - 1.5, y - 1.5, w + 3, h + 3);
      const f = Math.max(0, p.hp / p.maxHp);
      ctx.fillStyle = f > 0.5 ? '#6fe05a' : f > 0.25 ? '#ffc83a' : '#ff4a3a';
      ctx.fillRect(x, y, w * f, h);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ------------------------------------------------------------ 3D 画法 (原型)
  /** @type {Record<string, {main: number, accent: number, model: string, modelLo: string}>} */
  const tintCache = {};
  function tintOf(type) {
    let c = tintCache[type];
    if (!c) {
      const def = ENEMY_TYPES[type] || { color: '#4f8fe0', accent: '#2b5aa6' };
      const a = parseColor(def.color), b = parseColor(def.accent || def.color);
      const model = modelFor(type, !!def.boss);
      c = tintCache[type] = { main: (a[0] << 16) | (a[1] << 8) | a[2], accent: (b[0] << 16) | (b[1] << 8) | b[2], model, modelLo: models.hasModel(model + '_lo') ? model + '_lo' : model };
    }
    return c;
  }
  /** 把怪和车交给模型的绘制 (位置都减去相机的目标点) */
  function collectModels(state) {
    const p = state.player, gt = state.time;
    const fp = cam.footprint, tx = cam.tx, ty = cam.ty;
    // 视野是个梯形: 越远越宽
    const slope = (fp.farHalf - fp.nearHalf) / (fp.minY - fp.maxY);
    models.begin();
    const zombies = models.hasEnemyModels && !x3d.blocks && !x3d.low;
    const lod = x3d.lod === 'auto' ? quality < 0.75 : !!x3d.lod;
    const shadows = !x3d.noshadow && (x3d.shadow === 'auto' ? quality >= 0.5 : !!x3d.shadow);
    const list = skip.enemies ? [] : state.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.dead) continue;
      const r = e.r > 0 ? Math.min(160, e.r) : 14;
      const dx = e.x - tx, dy = e.y - ty;
      if (!(dy > fp.minY - r * 3 && dy < fp.maxY + r)) continue; // 视野外, 或坐标不是数
      const half = fp.nearHalf + (dy - fp.maxY) * slope + r * 1.5;
      if (dx < -half || dx > half) continue;
      const c = tintOf(e.type);
      const frozen = e.frozenUntil > gt;
      const flash = e.hitFlash > 0 ? 200 : 0;
      // 走路的节奏: 小的快, 大的慢; 冻住时不动
      const swing = frozen || x3d.noanim ? 0 : Math.sin(t * (150 / (r + 8)) + e.id * 1.7) * 0.62;
      const ang = Math.atan2(p.y - e.y, p.x - e.x);
      if (zombies) {
        // 步子: 各只错开; 冻住或关了动作时停在各自的那一帧
        const ph = (frozen || x3d.noanim ? 0 : t / models.period(c.model)) + e.id * 0.37;
        models.addEnemy(lod ? c.modelLo : c.model, dx, dy, r, ang, ph, c.main, flash, frozen);
      } else models.addHumanoid(dx, dy, r, ang, swing, frozen ? 0x9fd8ff : c.main, frozen ? 0x7fb8e8 : c.accent, flash, x3d.low);
      if (shadows) models.addShadow(dx, dy, r * 0.95, 78);
    }
    if (!playerGone && !skip.player) {
      const blink = state.phase === 'playing' && p.invulnUntil > state.time && ((t * 22) | 0) & 1;
      models.setCar(appearance.tier || 1, p.x - tx, p.y - ty, p.angle, blink ? 120 : 255);
      models.addShadow(p.x - tx, p.y - ty, 30 + (appearance.tier || 1) * 5, 96);
    }
  }
  /** 世界坐标 → 画布满画质的像素, 写进 pt */
  function toScreen(x, y, z) {
    cam.project(x, y, z, pt);
    pt[0] *= pw;
    pt[1] *= ph;
  }
  const numView = { ctx, S: 1, offX: 0, offY: 0, pw: 0, ph: 0, numberMode: 'atlas', pt, project: (x, y) => toScreen(x, y, 30) };
  /** 屏幕坐标的东西: 伤害数字和血条 */
  function drawOverlay3D(state) {
    ctx.setBatch('overlay');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const k = pw / 720; // 和 2D 画法在屏幕上一样大
    const bar = (x, y, z, w, f, color) => {
      toScreen(x, y, z);
      if (!(pt[2] > 0)) return;
      const bw = w * k, bh = Math.max(3, 5 * k), bx = Math.round(pt[0] - bw / 2), by = Math.round(pt[1]);
      ctx.fillStyle = 'rgba(8,10,14,0.78)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = color;
      ctx.fillRect(bx, by, Math.max(0, bw * f), bh);
    };
    const list = state.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.dead || (!e.elite && !e.boss) || !(e.hp < e.maxHp)) continue;
      if (!inView(e.x, e.y, state, 0)) continue;
      bar(e.x, e.y, e.r * 2.75, Math.min(120, e.r * 2), e.hp / e.maxHp, e.boss ? '#ff4a3a' : '#ffc83a');
    }
    const p = state.player;
    if (!playerGone && p.hp > 0) {
      const f = Math.max(0, p.hp / p.maxHp);
      bar(p.x, p.y, 62, 64, f, f > 0.5 ? '#6fe05a' : f > 0.25 ? '#ffc83a' : '#ff4a3a');
    }
    if (!skip.numbers) {
      numView.S = k;
      numView.pw = pw;
      numView.ph = ph;
      numbers.draw(numView);
    }
  }

  /**
   * @param {any} state game.state
   * @param {number} fxDt 表现用的时间步 (秒); 暂停 / 三选一时传 0, 画面就冻住
   */
  function render(state, fxDt) {
    const t0 = performance.now();
    const dt = fxDt > 0 ? Math.min(fxDt, 0.1) : 0;
    t += dt;
    frame++;
    killBudget = KILL_BURSTS_PER_FRAME;
    particles.update(dt);
    numbers.update(dt);
    fx.update(dt);
    if (hurtFlash > 0) hurtFlash -= dt;

    // 镜头 = 玩家位置 + 震屏; 偏移取整, 所有精灵都能整像素直贴
    const p = state.player;
    let shx = 0, shy = 0;
    if (shakeAmp > 0.15) {
      // 画面停住时 (暂停、三选一: dt = 0) 不抖: 震屏是按 dt 衰减的, 停住时不会衰减, 以前会一直抖到继续为止
      if (dt > 0) {
        shx = (Math.random() * 2 - 1) * shakeAmp;
        shy = (Math.random() * 2 - 1) * shakeAmp;
        shakeAmp *= Math.exp(-9 * dt);
      }
    } else shakeAmp = 0;
    v.S = S;
    v.pw = lw;
    v.ph = lh;
    v.t = t;
    v.frame = frame;
    if (is3D) {
      // 各图层的"俯视像素" (0, 0) = 相机能看到的那块地面的左上角
      cam.setTarget(p.x + shx, p.y + shy);
      v.offX = Math.round((-cam.tx - cam.footprint.minX) * S);
      v.offY = Math.round((-cam.ty - cam.footprint.minY) * S);
    } else {
      v.offX = Math.round(pw / 2 - (p.x + shx) * S);
      v.offY = Math.round(ph / 2 - (p.y + shy) * S);
    }

    if (isGL) ctx.beginFrame();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // (WebGL: 每一层开始前说明它的贴图放进哪一组贴图页, 同一层的贴图在同一页, 一帧里换页的次数就少)
    if (isGL) ctx.group = 'ground';
    if (!skip.ground) ground.draw(ctx, S, v.offX, v.offY, lw, lh);
    else {
      ctx.fillStyle = ground.base;
      ctx.fillRect(0, 0, lw, lh);
    }
    if (isGL) ctx.group = 'fx';
    if (!skip.zones) fx.drawZones(v, state, dt);
    if (isGL) ctx.group = 'pickups';
    if (!skip.pickups) pickups.draw(v, state);
    if (isGL) ctx.group = 'particles';
    if (!skip.particles) particles.drawNormal(v);
    if (is3D) {
      // 怪和车是模型, 在地面之后、特效之前画; 之后的图层进"离地的平面"那一批
      collectModels(state);
      ctx.setBatch('over');
    } else {
      if (isGL) ctx.group = 'enemies';
      if (!skip.enemies) enemies.draw(v, state);
      if (!skip.player) drawPlayer(state);
    }
    if (isGL) ctx.group = 'particles';

    // 发光的东西: 柔光 → 发光层; 细线 (闪电、光束) → 直接在主画布上 'lighter'
    if (glowDirty && !isGL) gctx.clearRect(glowDirty[0], glowDirty[1], glowDirty[2], glowDirty[3]);
    glowDirty = null;
    gv.S = S / GLOW_DIV;
    gv.offX = v.offX / GLOW_DIV;
    gv.offY = v.offY / GLOW_DIV;
    gv.pw = glowW;
    gv.ph = glowH;
    gv.x0 = gv.y0 = 1e9;
    gv.x1 = gv.y1 = -1e9;
    projectiles.prepare(v, state);
    ctx.globalCompositeOperation = 'lighter';
    if (!skip.projectiles) projectiles.drawAdd(v, state, dt);
    if (!skip.fx) fx.drawAdd(v);
    if (!skip.particles) particles.drawAdd(v);
    if (gv.x1 > gv.x0) {
      const x0 = Math.max(0, gv.x0 - 1), y0 = Math.max(0, gv.y0 - 1);
      const x1 = Math.min(gv.pw, gv.x1 + 1), y1 = Math.min(gv.ph, gv.y1 + 1);
      if (x1 > x0 && y1 > y0) {
        if (isGL) {
          // 显卡上放大是线性过滤, 不花额外的时间。这个四边形排在这一帧的发光内容之后; 提交时先画帧缓冲, 再画主画面。
          ctx.compositeGlow(x0, y0, x1 - x0, y1 - y0, x0 * GLOW_DIV, y0 * GLOW_DIV, (x1 - x0) * GLOW_DIV, (y1 - y0) * GLOW_DIV);
        } else {
          // 小画布 (dpr 1) 上用双线性放大, 免得看出 2 像素的方块; 大画布上最近邻放大看不出来, 还快一倍多
          ctx.imageSmoothingEnabled = pw < 700;
          ctx.drawImage(glowCanvas, x0, y0, x1 - x0, y1 - y0, x0 * GLOW_DIV, y0 * GLOW_DIV, (x1 - x0) * GLOW_DIV, (y1 - y0) * GLOW_DIV);
          ctx.imageSmoothingEnabled = false;
        }
      }
      glowDirty = [Math.max(0, gv.x0 - 2), Math.max(0, gv.y0 - 2), gv.x1 - gv.x0 + 4, gv.y1 - gv.y0 + 4];
    }
    ctx.globalCompositeOperation = 'source-over';
    if (isGL) ctx.group = 'proj';
    if (!skip.projectiles) projectiles.drawBody(v, state, dt);

    if (is3D) {
      drawOverlay3D(state);
      const s = v.offX, o = v.offY;
      ctx.endFrame3D({
        vp: cam.vp, invS: 1 / S, mapX: -s / S - cam.tx, mapY: -o / S - cam.ty, zOver: 16, depthOver: false,
        fogCol: fog.color, fogStart: fog.start, fogEnd: fog.end,
        drawModels: () => models.draw(cam.vp, fog),
      });
    } else {
      if (!skip.numbers) numbers.draw(v);
      bossPointer(state);
      if (isGL) ctx.endFrame();
    }

    const ms = performance.now() - t0;
    stats.ms = ms;
    stats.frames++;
    stats.avgMs += (ms - stats.avgMs) * 0.05;
    if (ms > stats.maxMs) stats.maxMs = ms;
    stats.enemies = is3D ? models.humanoids : enemies.drawn;
    stats.triangles = is3D ? models.triangles : 0;
    stats.projectiles = projectiles.drawn;
    stats.numbers = numbers.count;
    stats.numbersDrawn = skip.numbers ? 0 : numbers.drawn;
    if (isGL) {
      stats.quads = ctx.quads;
      stats.drawCalls = ctx.drawCalls;
    }
    stats.particles = particles.count;
    stats.fx = fx.count;
  }

  return {
    resize,
    begin,
    handleEvents,
    render,
    addShake,
    stats,
    skip,
    /** 0..1: 刚被打中时的红闪强度 (HUD 的边框用) */
    get hurt() {
      return Math.max(0, hurtFlash / 0.22);
    },
    get scale() {
      return S;
    },
    numbers,
    kinds: { projectile: projectiles.kinds, fx: fx.kinds, zone: fx.zoneKinds },
    /** '3d'、'webgl' 或 '2d' */
    backend,
    /** 3D 画法的相机 (别的画法是 null) */
    camera: cam,
    x3d,
    /** 实际在用的画布 (WebGL 初始化失败时会换一张) */
    get canvas() {
      return canvas;
    },
    get quality() {
      return quality;
    },
    /** Canvas 2D 上伤害数字的画法: 'atlas' 位图数字 / 'text' 文字接口。WebGL 只有位图数字。 */
    setNumberMode(m) {
      v.numberMode = m === 'text' ? 'text' : 'atlas';
    },
    /** 固定车的缓存贴图每秒更新多少次 (不固定时: 满画质 30 次, 降了画质 15 次) */
    setCarFps(n) {
      carFps = Math.max(5, Math.min(60, Number(n) || CAR_FPS));
      carFpsFixed = true;
      carKey = '';
    },
    get carFps() {
      return carFps;
    },
    /** 车是否先画进缓存贴图 (WebGL 必须是; Canvas 2D 上可以关掉对比) */
    setCarCache(on) {
      useCarCache = isGL || !!on;
    },
    /**
     * 读回刚画完的这一帧 (自查 / 验收用, 很慢)。必须紧跟在 render() 之后、同一个任务里调用。
     * @returns {{width: number, height: number, data: Uint8ClampedArray}}
     */
    readPixels() {
      if (isGL) return ctx.readPixels();
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return { width: d.width, height: d.height, data: d.data };
    },
    /** 显卡名 / 贴图集的占用 (自查用) */
    glInfo() {
      return isGL ? { renderer: ctx.info(), atlas: ctx.atlasInfo(), uploads: ctx.uploads, lost: ctx.lost } : null;
    },
  };
}
