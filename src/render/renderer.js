// 战斗画面的总装: 把地面、区域、掉落物、怪、汽车、弹体、特效、伤害数字按顺序画到一张画布上。
// 只读 game.state 和事件, 不改模拟。Math.random 只用在表现上 (SPEC 3 允许)。
//
//   const r = createRenderer({ canvas, ENEMY_TYPES })
//   r.resize(pixelW, pixelH, viewW, viewH)   画布像素尺寸 + 逻辑视野 (世界单位)
//   r.begin({ ground, appearance })           新的一局
//   r.handleEvents(events, state)             每帧: game.drainEvents() 的结果
//   r.render(state, fxDt)                     每帧: fxDt = 表现用的时间步 (暂停时传 0)
import { drawCar } from '../meta/carArt.js';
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

export function createRenderer({ canvas, ENEMY_TYPES }) {
  const ctx = canvas.getContext('2d', { alpha: false });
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
  const stats = { ms: 0, avgMs: 0, maxMs: 0, frames: 0, enemies: 0, projectiles: 0, numbers: 0, particles: 0, fx: 0 };
  /** 自查用: 把某一层关掉来量它的耗时, 例如 renderer.skip.enemies = true */
  const skip = { ground: false, zones: false, pickups: false, particles: false, enemies: false, player: false, projectiles: false, fx: false, numbers: false };
  // 发光层: 半分辨率的离屏画布, 柔光都画在这里, 每帧一次性 'lighter' 合成 (见 util.js 的 GLOW_DIV)。
  // 层内部用普通混合 (预乘 alpha 下淡的光叠起来近似相加, 叠多了收敛到光的本色而不是一片死白), 也比层内 'lighter' 快。
  const glowCanvas = document.createElement('canvas');
  const gctx = glowCanvas.getContext('2d');
  const gv = { ctx: gctx, S: 1, offX: 0, offY: 0, pw: 0, ph: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  let glowDirty = null; // 上一帧画过的矩形 [x, y, w, h], 下一帧开头清掉
  const v = { ctx, S: 1, offX: 0, offY: 0, pw: 0, ph: 0, t: 0, frame: 0, g: gv };

  function resize(pixelW, pixelH, vw = 720, vh = 1280) {
    pw = Math.max(1, Math.round(pixelW));
    ph = Math.max(1, Math.round(pixelH));
    viewW = vw;
    viewH = vh;
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    S = pw / viewW;
    setSpriteScale(S);
    ctx.imageSmoothingEnabled = false;
    glowCanvas.width = Math.ceil(pw / GLOW_DIV) + 2;
    glowCanvas.height = Math.ceil(ph / GLOW_DIV) + 2;
    gctx.imageSmoothingEnabled = true;
    glowDirty = null;
  }

  function begin(opts = {}) {
    ground.setPalette(opts.ground);
    appearance = opts.appearance || { tier: 1, parts: {} };
    particles.clear();
    numbers.clear();
    fx.clear();
    shakeAmp = 0;
    playerGone = false;
    hurtFlash = 0;
    mountsKey = '';
  }

  function addShake(a) {
    if (a > shakeAmp) shakeAmp = Math.min(14, a);
  }

  function inView(x, y, state, margin = 60) {
    const p = state.player;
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
    ctx.setTransform(S, 0, 0, S, v.offX, v.offY);
    if (blink) ctx.globalAlpha = 0.45;
    drawCar(ctx, appearance, { x: p.x, y: p.y, angle: p.angle, scale: 1, time: t, mounts });
    ctx.globalAlpha = 1;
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
      shx = (Math.random() * 2 - 1) * shakeAmp;
      shy = (Math.random() * 2 - 1) * shakeAmp;
      shakeAmp *= Math.exp(-9 * dt);
    } else shakeAmp = 0;
    v.S = S;
    v.pw = pw;
    v.ph = ph;
    v.t = t;
    v.frame = frame;
    v.offX = Math.round(pw / 2 - (p.x + shx) * S);
    v.offY = Math.round(ph / 2 - (p.y + shy) * S);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (!skip.ground) ground.draw(ctx, S, v.offX, v.offY, pw, ph);
    else {
      ctx.fillStyle = ground.base;
      ctx.fillRect(0, 0, pw, ph);
    }
    if (!skip.zones) fx.drawZones(v, state, dt);
    if (!skip.pickups) pickups.draw(v, state);
    if (!skip.particles) particles.drawNormal(v);
    if (!skip.enemies) enemies.draw(v, state);
    if (!skip.player) drawPlayer(state);

    // 发光的东西: 柔光 → 发光层; 细线 (闪电、光束) → 直接在主画布上 'lighter'
    if (glowDirty) {
      gctx.clearRect(glowDirty[0], glowDirty[1], glowDirty[2], glowDirty[3]);
      glowDirty = null;
    }
    gv.S = S / GLOW_DIV;
    gv.offX = v.offX / GLOW_DIV;
    gv.offY = v.offY / GLOW_DIV;
    gv.pw = glowCanvas.width;
    gv.ph = glowCanvas.height;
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
        // 小画布 (dpr 1) 上用双线性放大, 免得看出 2 像素的方块; 大画布上最近邻放大看不出来, 还快一倍多
        ctx.imageSmoothingEnabled = pw < 700;
        ctx.drawImage(glowCanvas, x0, y0, x1 - x0, y1 - y0, x0 * GLOW_DIV, y0 * GLOW_DIV, (x1 - x0) * GLOW_DIV, (y1 - y0) * GLOW_DIV);
        ctx.imageSmoothingEnabled = false;
      }
      glowDirty = [Math.max(0, gv.x0 - 2), Math.max(0, gv.y0 - 2), gv.x1 - gv.x0 + 4, gv.y1 - gv.y0 + 4];
    }
    ctx.globalCompositeOperation = 'source-over';
    if (!skip.projectiles) projectiles.drawBody(v, state, dt);

    if (!skip.numbers) numbers.draw(v);
    bossPointer(state);

    const ms = performance.now() - t0;
    stats.ms = ms;
    stats.frames++;
    stats.avgMs += (ms - stats.avgMs) * 0.05;
    if (ms > stats.maxMs) stats.maxMs = ms;
    stats.enemies = enemies.drawn;
    stats.projectiles = projectiles.drawn;
    stats.numbers = numbers.count;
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
  };
}
