// @ts-check
/**
 * carArt — 俯视角汽车的程序化绘制 (Canvas 2D, 全部原创, 不用图片)。
 * 车库预览和战斗中用的是同一个 drawCar。只用传入的 ctx, 不访问 document/window。
 *
 * 局部坐标: 车头朝 +x, 车身中心在原点。不创建渐变、不建离屏画布, 每帧只做填充/描边。
 */

const TAU = Math.PI * 2;

/** SPEC 2.3 的元素颜色 */
export const ELEMENT_COLORS = Object.freeze({
  physical: '#f2e6c9', fire: '#ff7a2f', ice: '#8fdcff', lightning: '#ffe94a',
  poison: '#8be04a', energy: '#c58bff', wind: '#b9f5e0', dark: '#4ff0d0',
});

/** 武器技能 id → 挂载装置的颜色和形状 */
const MOUNTS = Object.freeze({
  machinegun: { color: ELEMENT_COLORS.physical, shape: 'gun' },
  missile: { color: ELEMENT_COLORS.fire, shape: 'pod' },
  poisondart: { color: ELEMENT_COLORS.poison, shape: 'dart' },
  energyball: { color: ELEMENT_COLORS.energy, shape: 'orb' },
  snowman: { color: ELEMENT_COLORS.ice, shape: 'snowman' },
  thunder: { color: ELEMENT_COLORS.lightning, shape: 'coil' },
  flamethrower: { color: ELEMENT_COLORS.fire, shape: 'nozzle' },
  prism: { color: ELEMENT_COLORS.energy, shape: 'prism' },
  chain: { color: ELEMENT_COLORS.lightning, shape: 'link' },
  windblade: { color: ELEMENT_COLORS.wind, shape: 'fan' },
  ghostskull: { color: ELEMENT_COLORS.dark, shape: 'skull' },
  iceorb: { color: ELEMENT_COLORS.ice, shape: 'frostorb' },
  thunderorb: { color: ELEMENT_COLORS.lightning, shape: 'sparkorb' },
});
const GENERIC_MOUNT = Object.freeze({ color: '#aeb6bd', shape: 'generic' });

const INK = '#0c0d10';
const STEEL = '#8e99a3';
const STEEL_LIGHT = '#b9c2c9';
const STEEL_DARK = '#4b545c';
const GUNMETAL = '#2a2f36';
const TIRE = '#131417';
const TIRE_TREAD = '#2c2f36';
const HAZARD = '#f2c230';
const FLAME_OUT = '#ff7a2f';
const FLAME_IN = '#ffe08a';
const FLAME_BLUE = '#7fd8ff';

/**
 * 每个阶级的车身布局。len = 车身长度 (世界单位), 随阶级从 70 增到 112。
 * @typedef {{len:number, hl:number, hw:number, axles:number[], wheelLen:number, wheelWid:number, wheelOut:number,
 *   turret:number[], ts:number, radar:number[], scope:number[], lightbar:number, hood:number[], exY:number,
 *   stacks:number[], ms:number, mounts:number[][],
 *   c:{body:string, light:string, dark:string, glass:string, accent:string}}} Layout
 */
/** @type {ReadonlyArray<Layout>} */
const LAYOUTS = Object.freeze([
  { // T1 破旧轿车
    len: 70, hl: 35, hw: 16, axles: [21, -21], wheelLen: 12, wheelWid: 5, wheelOut: -1.6,
    turret: [-4, 0], ts: 0.85, radar: [-26, -8], scope: [11, 9], lightbar: 3, hood: [24, 0], exY: 9,
    stacks: [-17, 12], ms: 0.82,
    mounts: [[22, -8], [22, 8], [-15, -10], [-15, 10], [-28, 6], [8, -10], [30, 0], [-30, -1]],
    c: { body: '#b3975c', light: '#cbb27b', dark: '#77633c', glass: '#26333c', accent: '#8a4a28' },
  },
  { // T2 改装皮卡
    len: 80, hl: 40, hw: 19, axles: [25, -24], wheelLen: 14, wheelWid: 6.5, wheelOut: -1.2,
    turret: [-21, 0], ts: 1, radar: [5, -10], scope: [15, 11], lightbar: 9, hood: [29, 0], exY: 11,
    stacks: [-4, 15], ms: 0.9,
    mounts: [[-8, -12], [-8, 12], [-34, -12], [-34, 12], [27, -10], [27, 10], [6, 9], [-36, 0]],
    c: { body: '#b04f37', light: '#cf6d50', dark: '#6b2c20', glass: '#22343e', accent: '#e8d6ab' },
  },
  { // T3 武装越野
    len: 90, hl: 45, hw: 22, axles: [28, -27], wheelLen: 17, wheelWid: 8.5, wheelOut: 0.5,
    turret: [-7, 0], ts: 1.15, radar: [-31, -12], scope: [15, 13], lightbar: 13, hood: [31, 0], exY: 13,
    stacks: [-22, 18], ms: 1,
    mounts: [[30, -12], [30, 12], [-18, -15], [-18, 15], [-33, 11], [9, -15], [9, 15], [38, 0]],
    c: { body: '#6a7c3a', light: '#879b4f', dark: '#39451f', glass: '#1d2a2c', accent: '#e0b83a' },
  },
  { // T4 装甲战车
    len: 100, hl: 50, hw: 25, axles: [32, 1, -31], wheelLen: 18, wheelWid: 8.5, wheelOut: -1.5,
    turret: [-1, 0], ts: 1.35, radar: [-34, -13], scope: [23, 12], lightbar: 19, hood: [-36, 3], exY: 14,
    stacks: [-22, 20], ms: 1.08,
    mounts: [[21, -15], [21, 15], [-19, -17], [-19, 17], [-39, 13], [36, 0], [3, -19], [3, 19]],
    c: { body: '#65778a', light: '#8396a8', dark: '#394551', glass: '#9fe3ff', accent: HAZARD },
  },
  { // T5 末日堡垒
    len: 112, hl: 56, hw: 29, axles: [38, 13, -12, -38], wheelLen: 18, wheelWid: 9.5, wheelOut: -1.5,
    turret: [5, 0], ts: 1.6, radar: [-33, -17], scope: [31, 13], lightbar: 25, hood: [-25, 0], exY: 16,
    stacks: [-20, 23], ms: 1.15,
    mounts: [[27, -18], [27, 18], [-12, -21], [-12, 21], [-40, 17], [43, 0], [9, -22], [9, 22]],
    c: { body: '#2b2e36', light: '#454b57', dark: '#15171c', glass: '#ffb347', accent: '#ff7a2f' },
  },
]);

/** 某个阶级的车身布局 (3D 画法按它搭车的模型)。 @param {number} tier @returns {Layout} */
export function carLayout(tier) {
  return LAYOUTS[clampTier(tier) - 1];
}

/** 给别的模块查尺寸用 (例如碰撞半径、镜头)。 @param {number} tier */
export function carSize(tier) {
  const L = LAYOUTS[clampTier(tier) - 1];
  return { length: L.len, width: L.hw * 2 };
}

/** @param {any} tier */
function clampTier(tier) {
  const t = Math.floor(Number(tier));
  return t >= 1 && t <= 5 ? t : t > 5 ? 5 : 1;
}

/** 部件等级 → 外观档位: 0 级 = 0; 1~4 = 1; 5~9 = 2; 10~14 = 3; 15~19 = 4; 20~24 = 5; 25 = 6 */
export function partStage(level) {
  const l = Math.floor(Number(level) || 0);
  if (l <= 0) return 0;
  return Math.min(6, 1 + Math.floor(l / 5));
}

/** @param {any} level 0..25 → 0..1 */
function frac(level) {
  const l = Number(level) || 0;
  return l <= 0 ? 0 : l >= 25 ? 1 : l / 25;
}

// ---------------------------------------------------------------- 基础图元

/** @param {CanvasRenderingContext2D} ctx */
function rrPath(ctx, x, y, w, h, r) {
  const m = Math.min(w, h) / 2;
  if (r > m) r = m;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** @param {CanvasRenderingContext2D} ctx */
function box(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  if (r > 0) { rrPath(ctx, x, y, w, h, r); ctx.fill(); } else ctx.fillRect(x, y, w, h);
}

/** 以 (cx,cy) 为中心的矩形 @param {CanvasRenderingContext2D} ctx */
function cbox(ctx, cx, cy, w, h, r, color) { box(ctx, cx - w / 2, cy - h / 2, w, h, r, color); }

/** @param {CanvasRenderingContext2D} ctx */
function dot(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

/** @param {CanvasRenderingContext2D} ctx */
function ring(ctx, x, y, r, w, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
}

/** @param {CanvasRenderingContext2D} ctx */
function seg(ctx, x1, y1, x2, y2, w, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/** 多边形路径; pts = [x0,y0,x1,y1,...] @param {CanvasRenderingContext2D} ctx @param {number[]} pts */
function polyPath(ctx, pts, sx = 1, sy = 1) {
  ctx.beginPath();
  ctx.moveTo(pts[0] * sx, pts[1] * sy);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * sx, pts[i + 1] * sy);
  ctx.closePath();
}

/** @param {CanvasRenderingContext2D} ctx @param {number[]} pts */
function poly(ctx, pts, color) {
  ctx.fillStyle = color;
  polyPath(ctx, pts);
  ctx.fill();
}

/** @param {CanvasRenderingContext2D} ctx */
function outline(ctx, w = 1.2, color = INK) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

// ---------------------------------------------------------------- 车体轮廓

/** T4 / T5 的车体多边形 (按 hl, hw 的比例写死) */
const HULL4 = [50, -13, 39, -25, -41, -25, -50, -17, -50, 17, -41, 25, 39, 25, 50, 13];
const HULL5 = [56, -9, 47, -23, 31, -29, -45, -29, -56, -20, -56, 20, -45, 29, 31, 29, 47, 23, 56, 9];
const HULL3 = [45, -17, 40, -22, -40, -22, -45, -17, -45, 17, -40, 22, 40, 22, 45, 17];

/**
 * 车体外轮廓的路径 (阴影、护盾描边、车体本身共用)。g = 向外扩多少。
 * @param {CanvasRenderingContext2D} ctx @param {number} tier @param {Layout} L @param {number} g
 */
function hullPath(ctx, tier, L, g) {
  const sx = (L.hl + g) / L.hl, sy = (L.hw + g) / L.hw;
  if (tier === 1) rrPath(ctx, -L.hl - g, -L.hw - g, (L.hl + g) * 2, (L.hw + g) * 2, 9 + g);
  else if (tier === 2) rrPath(ctx, -L.hl - g, -L.hw - g, (L.hl + g) * 2, (L.hw + g) * 2, 5 + g);
  else if (tier === 3) polyPath(ctx, HULL3, sx, sy);
  else if (tier === 4) polyPath(ctx, HULL4, sx, sy);
  else polyPath(ctx, HULL5, sx, sy);
}

// ---------------------------------------------------------------- 车轮 / 撞角 (tires)

/**
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawWheels(ctx, L, st, f, time) {
  const wl = L.wheelLen * (1 + 0.28 * f) + (st >= 2 ? 1 : 0);
  const ww = L.wheelWid * (1 + 0.5 * f) + st * 0.35;
  const cy = L.hw + L.wheelOut + st * 0.55 + f * 2;
  const n = st >= 2 ? 5 : 4;
  for (let i = 0; i < L.axles.length; i++) {
    const ax = L.axles[i];
    for (let s = -1; s <= 1; s += 2) {
      const y = cy * s;
      box(ctx, ax - wl / 2, y - ww / 2, wl, ww, Math.min(2.4, ww * 0.4), TIRE);
      // 胎纹
      ctx.strokeStyle = TIRE_TREAD;
      ctx.lineWidth = st >= 2 ? 1.4 : 0.9;
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const tx = ax - wl / 2 + (wl * (k + 0.5)) / n;
        ctx.moveTo(tx - 0.8, y - ww / 2 + 0.6);
        ctx.lineTo(tx + 0.8, y + ww / 2 - 0.6);
      }
      ctx.stroke();
      if (st >= 3) { // 越野胎: 外沿胎块
        ctx.fillStyle = TIRE;
        for (let k = 0; k < n; k++) {
          const tx = ax - wl / 2 + (wl * (k + 0.5)) / n;
          ctx.fillRect(tx - 1.1, y + (ww / 2) * s - (s < 0 ? 1.1 : 0), 2.2, 1.1);
        }
      }
      if (st >= 4) { // 轮毂尖刺
        const oy = y + (ww / 2 + 0.6) * s;
        poly(ctx, [ax - 2.4, oy, ax + 2.4, oy, ax, oy + (3.2 + f * 2.5) * s], STEEL_LIGHT);
      }
      if (st >= 6) { // 满级: 烧红的轮圈
        ctx.globalAlpha = 0.55 + 0.3 * Math.sin(time * 5 + i);
        seg(ctx, ax - wl * 0.3, y, ax + wl * 0.3, y, 1.3, FLAME_OUT);
        ctx.globalAlpha = 1;
      }
    }
  }
}

/**
 * 车头的保险杠 / 撞角 / 铲刀。
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawRam(ctx, L, st, f, time) {
  if (st < 2) return;
  const x0 = L.hl - 1.5, hw = L.hw;
  if (st === 2) { // 钢管保险杠
    box(ctx, x0, -hw * 0.82, 4, hw * 1.64, 1.5, STEEL_DARK);
    box(ctx, x0 + 0.8, -hw * 0.82 + 0.8, 1.5, hw * 1.64 - 1.6, 0.7, STEEL_LIGHT);
    return;
  }
  const reach = 6 + f * 9;                       // 向前伸出多少
  const half = st >= 5 ? hw + 3 + f * 3 : hw * 0.9; // 半宽
  // 连接臂
  box(ctx, x0 - 2, -hw * 0.5, 5, 2.2, 0, GUNMETAL);
  box(ctx, x0 - 2, hw * 0.5 - 2.2, 5, 2.2, 0, GUNMETAL);
  // V 形撞角
  polyPath(ctx, [x0, -half, x0 + reach * 0.55, -half * 0.5, x0 + reach, 0, x0 + reach * 0.55, half * 0.5, x0, half,
    x0 + 2.5, half * 0.45, x0 + 3.5, 0, x0 + 2.5, -half * 0.45]);
  ctx.fillStyle = st >= 5 ? STEEL : STEEL_DARK;
  ctx.fill();
  outline(ctx, 1);
  // 高光棱线
  ctx.strokeStyle = STEEL_LIGHT;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0 + 1, -half + 1.5);
  ctx.lineTo(x0 + reach - 1.2, 0);
  ctx.lineTo(x0 + 1, half - 1.5);
  ctx.stroke();
  if (st >= 4) { // 尖刺
    const n = st >= 5 ? 7 : 5;
    ctx.fillStyle = STEEL_LIGHT;
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1;            // -1..1
      const bx = x0 + reach * (1 - Math.abs(u)) * 0.92 + 0.5;
      const by = u * half * 0.9;
      const sl = 3.5 + f * 3;
      ctx.beginPath();
      ctx.moveTo(bx, by - 1.5);
      ctx.lineTo(bx + sl, by + u * 1.5);
      ctx.lineTo(bx, by + 1.5);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (st >= 6) { // 满级: 烧红的刃口
    ctx.globalAlpha = 0.6 + 0.35 * Math.sin(time * 6);
    ctx.strokeStyle = FLAME_OUT;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x0 + 0.5, -half);
    ctx.lineTo(x0 + reach + 0.6, 0);
    ctx.lineTo(x0 + 0.5, half);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- 五个阶级的车身

/** @param {CanvasRenderingContext2D} ctx @param {Layout} L */
function bodyT1(ctx, L) {
  const { hl, hw, c } = L;
  // 前后保险杠
  box(ctx, hl - 3, -hw + 2, 4.2, hw * 2 - 4, 2, '#4d4a45');
  box(ctx, -hl - 1.2, -hw + 2, 4.2, hw * 2 - 4, 2, '#4d4a45');
  // 后视镜
  box(ctx, 9, -hw - 2.2, 3, 2.6, 0.8, c.dark);
  box(ctx, 9, hw - 0.4, 3, 2.6, 0.8, c.dark);
  hullPath(ctx, 1, L, 0);
  ctx.fillStyle = c.body;
  ctx.fill();
  outline(ctx);
  // 侧面的暗边
  box(ctx, -hl + 6, -hw + 0.8, hl * 2 - 14, 2, 1, c.dark);
  box(ctx, -hl + 6, hw - 2.8, hl * 2 - 14, 2, 1, c.dark);
  // 锈斑
  poly(ctx, [16, -hw + 2, 25, -hw + 3, 27, -6, 20, -4, 15, -8], c.accent);
  poly(ctx, [-31, 4, -24, 3, -22, 9, -27, 13, -32, 11], c.accent);
  poly(ctx, [26, 6, 31, 5, 32, 10, 28, 12], '#6d3a22');
  dot(ctx, -27, -10, 2.2, c.accent);
  // 引擎盖 / 后备箱的缝
  seg(ctx, 15, -hw + 3.5, 15, hw - 3.5, 0.8, c.dark);
  seg(ctx, -24, -hw + 3.5, -24, hw - 3.5, 0.8, c.dark);
  seg(ctx, 17, 0, hl - 4, 0, 0.6, c.dark);
  // 座舱玻璃 + 车顶
  box(ctx, -21, -hw + 3, 34, hw * 2 - 6, 5, c.glass);
  box(ctx, -13, -hw + 4.5, 17, hw * 2 - 9, 3, c.light);
  seg(ctx, -13, -hw + 3.4, -13, hw - 3.4, 0.8, c.body);
  seg(ctx, 4, -hw + 3.4, 4, hw - 3.4, 0.8, c.body);
  // 挡风玻璃反光 + 裂纹
  seg(ctx, 7, -8, 10.5, -3, 1, '#5d7785');
  seg(ctx, 8, 3, 11, 7, 0.5, '#93a8b3');
  seg(ctx, 9.5, 5, 7, 8, 0.5, '#93a8b3');
  // 车顶的锈
  poly(ctx, [-11, 2, -5, 1, -3, 6, -9, 8], c.accent);
  // 车灯: 一个还亮, 一个坏了
  box(ctx, hl - 4.5, -hw + 3, 3, 5, 1, '#ffe9a8');
  box(ctx, hl - 4.5, hw - 8, 3, 5, 1, '#5b564b');
  box(ctx, -hl + 1, -hw + 3, 2, 5, 0.8, '#c0392b');
  box(ctx, -hl + 1, hw - 8, 2, 5, 0.8, '#c0392b');
}

/** @param {CanvasRenderingContext2D} ctx @param {Layout} L */
function bodyT2(ctx, L) {
  const { hl, hw, c } = L;
  // 钢制保险杠
  box(ctx, hl - 2.5, -hw - 0.5, 4.5, hw * 2 + 1, 1.2, '#7b838a');
  box(ctx, -hl - 2, -hw + 1, 4, hw * 2 - 2, 1, '#565c62');
  // 轮眉
  for (const ax of L.axles) {
    box(ctx, ax - 10, -hw - 2, 20, 5, 2, c.dark);
    box(ctx, ax - 10, hw - 3, 20, 5, 2, c.dark);
  }
  box(ctx, 12, -hw - 2.6, 3.4, 3, 0.8, c.dark);
  box(ctx, 12, hw - 0.4, 3.4, 3, 0.8, c.dark);
  hullPath(ctx, 2, L, 0);
  ctx.fillStyle = c.body;
  ctx.fill();
  outline(ctx);
  // 货斗
  box(ctx, -hl + 3, -hw + 3, 31, hw * 2 - 6, 1.5, '#2c2622');
  ctx.strokeStyle = '#463c35';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let x = -hl + 7; x < -hl + 33; x += 4.2) { ctx.moveTo(x, -hw + 4); ctx.lineTo(x, hw - 4); }
  ctx.stroke();
  // 货斗里的油桶和弹药箱
  box(ctx, -hl + 5, -hw + 4.5, 6, 4.5, 1, '#5d7a3a');
  box(ctx, -hl + 5, hw - 9, 6, 4.5, 1, '#8a6a2f');
  dot(ctx, -9.5, hw - 7, 2.6, '#3f5f7a');
  dot(ctx, -9.5, hw - 7, 1.1, '#22323f');
  // 驾驶室
  box(ctx, -6, -hw + 2.5, 25, hw * 2 - 5, 4, c.glass);
  box(ctx, -1.5, -hw + 4, 14, hw * 2 - 8, 3, c.light);
  seg(ctx, 15, -9, 18, -3, 1, '#5d7785');
  // 引擎盖 + 两条赛车条纹
  seg(ctx, 20.5, -hw + 3, 20.5, hw - 3, 0.9, c.dark);
  box(ctx, 21.5, -5.5, hl - 24.5, 3, 0, c.accent);
  box(ctx, 21.5, 2.5, hl - 24.5, 3, 0, c.accent);
  box(ctx, -1.5, -5.5, 14, 3, 0, c.accent);
  box(ctx, -1.5, 2.5, 14, 3, 0, c.accent);
  // 车灯
  box(ctx, hl - 4.5, -hw + 2.5, 3, 6, 1, '#fff0b8');
  box(ctx, hl - 4.5, hw - 8.5, 3, 6, 1, '#fff0b8');
  box(ctx, -hl + 0.8, -hw + 2.5, 2, 5, 0.8, '#d6402f');
  box(ctx, -hl + 0.8, hw - 7.5, 2, 5, 0.8, '#d6402f');
  // 侧面的锈和补丁
  poly(ctx, [-4, hw - 3, 3, hw - 2.6, 2, hw - 0.6, -5, hw - 0.6], '#7a3a26');
  poly(ctx, [24, -hw + 0.6, 31, -hw + 0.6, 30, -hw + 3, 25, -hw + 2.6], '#7a3a26');
}

/** @param {CanvasRenderingContext2D} ctx @param {Layout} L */
function bodyT3(ctx, L) {
  const { hl, hw, c } = L;
  // 外扩的轮眉
  for (const ax of L.axles) {
    box(ctx, ax - 12, -hw - 4.5, 24, 8, 2.5, c.dark);
    box(ctx, ax - 12, hw - 3.5, 24, 8, 2.5, c.dark);
  }
  // 侧踏板
  box(ctx, -14, -hw - 2.6, 28, 3.4, 1, '#22261a');
  box(ctx, -14, hw - 0.8, 28, 3.4, 1, '#22261a');
  // 备胎 (挂在车尾)
  dot(ctx, -hl - 1.5, 0, 8.5, TIRE);
  ring(ctx, -hl - 1.5, 0, 6, 1.4, TIRE_TREAD);
  dot(ctx, -hl - 1.5, 0, 3.2, '#59606a');
  hullPath(ctx, 3, L, 0);
  ctx.fillStyle = c.body;
  ctx.fill();
  outline(ctx);
  // 引擎盖 (浅色) + 散热口 + 中线条纹
  box(ctx, 17, -hw + 4, hl - 20, hw * 2 - 8, 2, c.light);
  box(ctx, 17, -2.5, hl - 20, 5, 0, c.dark);
  ctx.strokeStyle = c.dark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    ctx.moveTo(23 + i * 4, -hw + 7); ctx.lineTo(23 + i * 4, -6);
    ctx.moveTo(23 + i * 4, 6); ctx.lineTo(23 + i * 4, hw - 7);
  }
  ctx.stroke();
  // 涉水喉 (右前)
  seg(ctx, 14, hw - 2.2, 34, hw - 2.2, 2.4, '#20241a');
  dot(ctx, 14, hw - 2.2, 2.2, '#20241a');
  // 敞开的座舱 + 座椅
  box(ctx, -31, -hw + 4, 45, hw * 2 - 8, 3, '#1b1f17');
  box(ctx, -2, -hw + 7, 9, 10, 2, '#4a3a2a');
  box(ctx, -2, hw - 17, 9, 10, 2, '#4a3a2a');
  box(ctx, -27, -hw + 7, 16, hw * 2 - 14, 2, '#2c3323');
  dot(ctx, 9, -9, 3, '#0f110d'); // 方向盘
  ring(ctx, 9, -9, 3, 0.9, '#3d4433');
  // 挡风玻璃框
  box(ctx, 13, -hw + 4, 3, hw * 2 - 8, 1, c.glass);
  seg(ctx, 14.5, -hw + 6, 14.5, -2, 0.8, '#5d7785');
  // 防滚架 (警示黄)
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.rect(-30, -hw + 5, 42, hw * 2 - 10);
  ctx.moveTo(-30, -hw + 5); ctx.lineTo(-9, hw - 5);
  ctx.moveTo(-30, hw - 5); ctx.lineTo(-9, -hw + 5);
  ctx.moveTo(-9, -hw + 5); ctx.lineTo(-9, hw - 5);
  ctx.stroke();
  ctx.strokeStyle = '#8c701c';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.rect(-30, -hw + 5, 42, hw * 2 - 10);
  ctx.stroke();
  // 车灯 (双圆灯)
  for (let s = -1; s <= 1; s += 2) {
    dot(ctx, hl - 3.2, s * (hw - 8), 2.6, '#fff3c4');
    ring(ctx, hl - 3.2, s * (hw - 8), 2.6, 0.7, INK);
    box(ctx, -hl + 0.8, s * (hw - 8) - 2.5, 2, 5, 0.8, '#d6402f');
  }
  // 油桶 (左后侧)
  box(ctx, -38, -hw + 1.5, 6, 4, 1, '#a23a2a');
  box(ctx, -38, hw - 5.5, 6, 4, 1, '#a23a2a');
}

/** @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} time */
function bodyT4(ctx, L, time) {
  const { hl, hw, c } = L;
  // 侧裙 (盖住车轮内侧)
  box(ctx, -42, -hw - 2.5, 80, 5, 1, c.dark);
  box(ctx, -42, hw - 2.5, 80, 5, 1, c.dark);
  hullPath(ctx, 4, L, 0);
  ctx.fillStyle = c.body;
  ctx.fill();
  outline(ctx, 1.4);
  // 上甲板 (浅色) 的斜面
  poly(ctx, [41, -9, 33, -19, -36, -19, -43, -13, -43, 13, -36, 19, 33, 19, 41, 9], c.light);
  ctx.strokeStyle = c.dark;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(41, -9); ctx.lineTo(50, -13);
  ctx.moveTo(41, 9); ctx.lineTo(50, 13);
  ctx.moveTo(33, -19); ctx.lineTo(39, -25);
  ctx.moveTo(33, 19); ctx.lineTo(39, 25);
  ctx.moveTo(-36, -19); ctx.lineTo(-41, -25);
  ctx.moveTo(-36, 19); ctx.lineTo(-41, 25);
  ctx.moveTo(-43, -13); ctx.lineTo(-50, -17);
  ctx.moveTo(-43, 13); ctx.lineTo(-50, 17);
  ctx.moveTo(22, -19); ctx.lineTo(22, 19);   // 前装甲接缝
  ctx.moveTo(-24, -19); ctx.lineTo(-24, 19); // 发动机舱接缝
  ctx.stroke();
  // 观察窗 (发冷光的窄缝)
  box(ctx, 33.5, -8, 3, 16, 1, '#10161b');
  ctx.globalAlpha = 0.85;
  box(ctx, 34.3, -7, 1.4, 6, 0.5, c.glass);
  box(ctx, 34.3, 1, 1.4, 6, 0.5, c.glass);
  ctx.globalAlpha = 1;
  // 侧面的警示斜纹
  ctx.fillStyle = HAZARD;
  for (let s = -1; s <= 1; s += 2) {
    const y0 = s < 0 ? -hw + 0.8 : hw - 5.2;
    box(ctx, -20, y0, 30, 4.4, 0, '#1a1c20');
    ctx.fillStyle = HAZARD;
    for (let i = 0; i < 5; i++) {
      const x = -19 + i * 6;
      ctx.beginPath();
      ctx.moveTo(x, y0 + 4.4); ctx.lineTo(x + 2.6, y0); ctx.lineTo(x + 5.2, y0); ctx.lineTo(x + 2.6, y0 + 4.4);
      ctx.closePath();
      ctx.fill();
    }
  }
  // 舱盖
  dot(ctx, 28, -11, 4, c.dark);
  ring(ctx, 28, -11, 4, 0.8, INK);
  seg(ctx, 25.5, -11, 30.5, -11, 0.8, c.light);
  // 发动机格栅
  box(ctx, -42, -11, 16, 22, 1.5, '#262d35');
  ctx.strokeStyle = '#48535f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) { ctx.moveTo(-40, -8 + i * 4); ctx.lineTo(-28, -8 + i * 4); }
  ctx.stroke();
  // 铆钉
  ctx.fillStyle = '#2c3640';
  for (let x = -34; x <= 30; x += 8) { ctx.fillRect(x, -18, 1.2, 1.2); ctx.fillRect(x, 16.8, 1.2, 1.2); }
  // 车灯 + 尾部警示灯
  for (let s = -1; s <= 1; s += 2) {
    box(ctx, 44, s * 15.5 - 2, 3.4, 4, 1, '#fff3c4');
    box(ctx, -hl + 0.6, s * 12 - 2.5, 2, 5, 0.6, '#e04a34');
  }
  ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 3);
  dot(ctx, -22, -16, 1.5, HAZARD);
  ctx.globalAlpha = 1;
}

/** @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} time */
function bodyT5(ctx, L, time) {
  const { hl, hw, c } = L;
  const pulse = 0.65 + 0.35 * Math.sin(time * 2.4);
  // 侧面的武器舷台
  box(ctx, -24, -hw - 5, 44, 9, 2, '#1d2026');
  box(ctx, -24, hw - 4, 44, 9, 2, '#1d2026');
  seg(ctx, -22, -hw - 5, 18, -hw - 5, 0.8, '#59606d');
  seg(ctx, -22, hw + 5, 18, hw + 5, 0.8, '#59606d');
  hullPath(ctx, 5, L, 0);
  ctx.fillStyle = c.body;
  ctx.fill();
  outline(ctx, 1.6);
  // 外圈斜面的棱线
  poly(ctx, [47, -6, 40, -17, 28, -22, -41, -22, -49, -15, -49, 15, -41, 22, 28, 22, 40, 17, 47, 6], c.light);
  ctx.strokeStyle = c.dark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(47, -6); ctx.lineTo(56, -9); ctx.moveTo(47, 6); ctx.lineTo(56, 9);
  ctx.moveTo(40, -17); ctx.lineTo(47, -23); ctx.moveTo(40, 17); ctx.lineTo(47, 23);
  ctx.moveTo(28, -22); ctx.lineTo(31, -29); ctx.moveTo(28, 22); ctx.lineTo(31, 29);
  ctx.moveTo(-41, -22); ctx.lineTo(-45, -29); ctx.moveTo(-41, 22); ctx.lineTo(-45, 29);
  ctx.moveTo(-49, -15); ctx.lineTo(-56, -20); ctx.moveTo(-49, 15); ctx.lineTo(-56, 20);
  ctx.stroke();
  // 中央上层建筑
  poly(ctx, [36, -5, 28, -15, -30, -15, -36, -9, -36, 9, -30, 15, 28, 15, 36, 5], '#353a44');
  polyPath(ctx, [36, -5, 28, -15, -30, -15, -36, -9, -36, 9, -30, 15, 28, 15, 36, 5]);
  outline(ctx, 0.9, '#0f1114');
  seg(ctx, 20, -15, 20, 15, 0.9, '#1b1e24');
  seg(ctx, -16, -15, -16, 15, 0.9, '#1b1e24');
  // 发光的能量纹 (随时间脉动)
  ctx.globalAlpha = 0.25 * pulse;
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(26, -18.5); ctx.lineTo(-40, -18.5); ctx.moveTo(26, 18.5); ctx.lineTo(-40, 18.5);
  ctx.stroke();
  ctx.globalAlpha = 0.55 + 0.45 * pulse;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(26, -18.5); ctx.lineTo(-40, -18.5); ctx.moveTo(26, 18.5); ctx.lineTo(-40, 18.5);
  ctx.moveTo(38, -8); ctx.lineTo(45, -4); ctx.lineTo(45, 4); ctx.lineTo(38, 8);
  ctx.stroke();
  ctx.globalAlpha = 1;
  // 驾驶舱的窄窗 (橙色)
  box(ctx, 29.5, -8.5, 3.4, 17, 1, '#0b0c0f');
  ctx.globalAlpha = 0.9;
  box(ctx, 30.4, -7.5, 1.5, 4.4, 0.4, c.glass);
  box(ctx, 30.4, -2.2, 1.5, 4.4, 0.4, c.glass);
  box(ctx, 30.4, 3.1, 1.5, 4.4, 0.4, c.glass);
  ctx.globalAlpha = 1;
  // 车头的警示 V 纹
  ctx.strokeStyle = HAZARD;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(40.5, -12); ctx.lineTo(44.5, -5.5);
  ctx.moveTo(40.5, 12); ctx.lineTo(44.5, 5.5);
  ctx.moveTo(36.5, -14); ctx.lineTo(39.5, -9);
  ctx.moveTo(36.5, 14); ctx.lineTo(39.5, 9);
  ctx.stroke();
  // 车尾的反应堆
  dot(ctx, -43, 0, 7.5, '#14161a');
  ring(ctx, -43, 0, 7.5, 1, '#5a6270');
  ctx.globalAlpha = 0.3 * pulse;
  dot(ctx, -43, 0, 6.4, c.accent);
  ctx.globalAlpha = 1;
  dot(ctx, -43, 0, 3.6 + pulse * 0.8, c.accent);
  dot(ctx, -43, 0, 1.8, '#ffe9c2');
  ctx.strokeStyle = '#5a6270';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + time * 0.6;
    ctx.moveTo(-43 + Math.cos(a) * 4.8, Math.sin(a) * 4.8);
    ctx.lineTo(-43 + Math.cos(a) * 7.2, Math.sin(a) * 7.2);
  }
  ctx.stroke();
  // 散热格栅
  ctx.strokeStyle = '#111317';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    ctx.moveTo(-33, -12 + i * 2.6); ctx.lineTo(-19, -12 + i * 2.6);
    ctx.moveTo(-33, 12 - i * 2.6); ctx.lineTo(-19, 12 - i * 2.6);
  }
  ctx.stroke();
  // 铆钉
  ctx.fillStyle = '#0f1114';
  for (let x = -38; x <= 24; x += 7) { ctx.fillRect(x, -25.6, 1.3, 1.3); ctx.fillRect(x, 24.3, 1.3, 1.3); }
  // 车灯
  for (let s = -1; s <= 1; s += 2) {
    box(ctx, 49, s * 14 - 2, 3.4, 4, 1, '#fff3c4');
    box(ctx, 41.5, s * 21.5 - 1.6, 3, 3.2, 1, '#fff3c4');
    box(ctx, -hl + 0.6, s * 14 - 2.5, 2, 5, 0.6, '#ff5a3c');
  }
}

// ---------------------------------------------------------------- 装甲 (armor)

/**
 * @param {CanvasRenderingContext2D} ctx @param {number} tier @param {Layout} L
 * @param {number} st @param {number} f @param {number} time
 */
function drawArmor(ctx, tier, L, st, f, time) {
  if (st < 1) return;
  const { hl, hw } = L;
  const plate = st >= 5 ? '#aab4bc' : '#8c969e';
  const plateDark = '#565f67';
  // 档 1: 引擎盖 / 车头的铆接钢板
  const px = tier >= 4 ? hl * 0.52 : L.hood[0] - 1;
  const pw = 10 + f * 6, ph = hw * (0.95 + f * 0.5);
  ctx.save();
  ctx.translate(px, 0);
  if (st < 3) ctx.rotate(-0.06);
  box(ctx, -pw / 2, -ph / 2, pw, ph, 1, plate);
  rrPath(ctx, -pw / 2, -ph / 2, pw, ph, 1);
  outline(ctx, 0.8, '#23282d');
  seg(ctx, -pw / 2 + 1, -ph / 2 + 1.2, pw / 2 - 1, -ph / 2 + 1.2, 0.7, STEEL_LIGHT);
  ctx.fillStyle = '#2b3136';
  ctx.fillRect(-pw / 2 + 1, -ph / 2 + 2.2, 1.2, 1.2);
  ctx.fillRect(pw / 2 - 2.2, -ph / 2 + 2.2, 1.2, 1.2);
  ctx.fillRect(-pw / 2 + 1, ph / 2 - 2.6, 1.2, 1.2);
  ctx.fillRect(pw / 2 - 2.2, ph / 2 - 2.6, 1.2, 1.2);
  if (st >= 3) seg(ctx, 0, -ph / 2 + 1, 0, ph / 2 - 1, 0.7, plateDark);
  ctx.restore();
  if (st < 2) return;

  // 档 2+: 两侧的装甲裙板 (分段)
  const t = 2.6 + f * 3.4;                 // 裙板厚度
  const x0 = -hl * 0.56, x1 = hl * 0.42;
  const nSeg = st >= 4 ? 4 : 3;
  const segW = (x1 - x0) / nSeg;
  for (let s = -1; s <= 1; s += 2) {
    const yEdge = s * (hw - 1.2);
    for (let i = 0; i < nSeg; i++) {
      const sx = x0 + i * segW + 0.5;
      const y = s < 0 ? yEdge - t : yEdge;
      box(ctx, sx, y, segW - 1, t, 0.6, plate);
      ctx.strokeStyle = '#23282d';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(sx, y, segW - 1, t);
      seg(ctx, sx + 0.8, s < 0 ? y + 0.8 : y + t - 0.8, sx + segW - 1.8, s < 0 ? y + 0.8 : y + t - 0.8, 0.6, STEEL_LIGHT);
      ctx.fillStyle = '#2b3136';
      ctx.fillRect(sx + 1.2, y + t / 2 - 0.6, 1.2, 1.2);
      ctx.fillRect(sx + segW - 3.4, y + t / 2 - 0.6, 1.2, 1.2);
      if (st >= 5) { // 警示斜纹
        ctx.fillStyle = HAZARD;
        ctx.beginPath();
        const mx = sx + segW / 2 - 1.5;
        ctx.moveTo(mx - 1.6, y + t); ctx.lineTo(mx + 0.4, y); ctx.lineTo(mx + 2.4, y); ctx.lineTo(mx + 0.4, y + t);
        ctx.closePath();
        ctx.fill();
      }
      if (st >= 4) { // 向外的尖刺
        const oy = s < 0 ? y : y + t;
        poly(ctx, [sx + segW * 0.3, oy, sx + segW * 0.7 - 1, oy, sx + segW * 0.5 - 0.5, oy + s * (2.6 + f * 2.4)], STEEL_LIGHT);
      }
    }
  }
  if (st < 3) return;

  // 档 3+: 座舱防护栏 + 车尾护板
  const cx0 = tier === 2 ? -6 : tier === 1 ? -20 : -hl * 0.42;
  const cx1 = tier === 2 ? 18 : tier === 1 ? 12 : hl * 0.3;
  const ch = hw - 3.4;
  if (st >= 5) { // 档 5+: 整块顶甲 (焊缝)
    ctx.globalAlpha = 0.94;
    box(ctx, cx0, -ch, cx1 - cx0, ch * 2, 2, plate);
    ctx.globalAlpha = 1;
    rrPath(ctx, cx0, -ch, cx1 - cx0, ch * 2, 2);
    outline(ctx, 0.8, '#23282d');
    ctx.strokeStyle = plateDark;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx0 + 2, -ch + 2); ctx.lineTo(cx1 - 2, ch - 2);
    ctx.moveTo(cx0 + 2, ch - 2); ctx.lineTo(cx1 - 2, -ch + 2);
    ctx.stroke();
    ctx.fillStyle = '#2b3136';
    for (let x = cx0 + 2; x < cx1 - 2; x += 5) { ctx.fillRect(x, -ch + 1, 1.1, 1.1); ctx.fillRect(x, ch - 2.1, 1.1, 1.1); }
  } else {
    ctx.strokeStyle = plateDark;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = cx0 + 2; x <= cx1 - 1; x += 4.5) { ctx.moveTo(x, -ch); ctx.lineTo(x, ch); }
    ctx.stroke();
    ctx.strokeStyle = plate;
    ctx.lineWidth = 1.3;
    ctx.strokeRect(cx0, -ch, cx1 - cx0, ch * 2);
  }
  box(ctx, -hl + 1.5, -hw * 0.62, 3 + f * 2, hw * 1.24, 0.8, plate);
  ctx.strokeStyle = '#23282d';
  ctx.lineWidth = 0.7;
  ctx.strokeRect(-hl + 1.5, -hw * 0.62, 3 + f * 2, hw * 1.24);
  if (st < 6) return;

  // 档 6 (满级): 能量护盾描边 + 金色镶边
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 0.9;
  ctx.strokeRect(cx0 + 1.4, -ch + 1.4, cx1 - cx0 - 2.8, ch * 2 - 2.8);
  const p = 0.5 + 0.5 * Math.sin(time * 2);
  ctx.globalAlpha = 0.16 + 0.18 * p;
  hullPath(ctx, tier, L, 7 + p * 1.5);
  outline(ctx, 2.2, '#7fe9ff');
  ctx.globalAlpha = 0.5 + 0.3 * p;
  hullPath(ctx, tier, L, 7 + p * 1.5);
  outline(ctx, 0.7, '#c9f6ff');
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- 引擎 (engine)

/**
 * 尾焰 (画在车体下面)。
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawExhaustFlames(ctx, L, st, f, time) {
  if (st < 1) return;
  const x = -L.hl - 3 - f * 3;
  if (st === 1) { // 只有一缕废气
    for (let i = 0; i < 3; i++) {
      const p = (time * 0.9 + i / 3) % 1;
      ctx.globalAlpha = 0.28 * (1 - p);
      dot(ctx, x - 1 - p * 12, L.exY + Math.sin(p * 5 + i) * 1.5, 1.6 + p * 3, '#b9b2a6');
    }
    ctx.globalAlpha = 1;
    return;
  }
  const n = st >= 5 ? 4 : 2;
  const base = 5 + f * 20;
  const w = 2 + f * 2.2;
  for (let i = 0; i < n; i++) {
    const y = pipeY(L, n, i);
    const flick = 0.72 + 0.28 * Math.sin(time * 38 + i * 2.1) * Math.sin(time * 23 + i);
    const len = base * flick * (i >= 2 ? 0.75 : 1);
    ctx.globalAlpha = 0.85;
    poly(ctx, [x, y - w, x - len * 0.35, y - w * 1.25, x - len, y, x - len * 0.35, y + w * 1.25, x, y + w], st >= 5 ? '#4aa8ff' : FLAME_OUT);
    ctx.globalAlpha = 1;
    poly(ctx, [x, y - w * 0.55, x - len * 0.6, y, x, y + w * 0.55], st >= 5 ? '#e8fbff' : FLAME_IN);
  }
  if (st >= 6) { // 满级: 中央涡轮的加力尾焰 + 马赫环
    const flick = 0.8 + 0.2 * Math.sin(time * 31);
    const len = 44 * flick, cw = 6;
    const tx = -L.hl - 8;
    ctx.globalAlpha = 0.5;
    poly(ctx, [tx, -cw, tx - len * 0.3, -cw * 1.35, tx - len, 0, tx - len * 0.3, cw * 1.35, tx, cw], '#3d8bff');
    ctx.globalAlpha = 0.9;
    poly(ctx, [tx, -cw * 0.6, tx - len * 0.72, 0, tx, cw * 0.6], FLAME_BLUE);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 3; i++) {
      const dx = tx - 6 - i * 8 - ((time * 30) % 8);
      const r = cw * (0.62 - i * 0.14);
      if (r > 0.5) cbox(ctx, dx, 0, 2, r * 2, 1, '#ffffff');
    }
  }
}

/** 第 i 根排气管的 y @param {Layout} L @param {number} n @param {number} i */
function pipeY(L, n, i) {
  if (n === 1) return L.exY;
  if (n === 2) return i === 0 ? -L.exY : L.exY;
  return (i < 2 ? L.exY : L.exY * 0.45) * (i % 2 === 0 ? -1 : 1);
}

/**
 * 排气管、增压器、侧排气筒、涡轮 (画在车体上面)。
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawEngine(ctx, L, st, f, time) {
  if (st < 1) return;
  const n = st >= 5 ? 4 : st >= 2 ? 2 : 1;
  const plen = 4.5 + f * 3, pw = 2.6 + f * 2.4;
  for (let i = 0; i < n; i++) {
    const y = pipeY(L, n, i);
    box(ctx, -L.hl - plen + 1.5, y - pw / 2, plen, pw, 0.8, STEEL);
    box(ctx, -L.hl - plen + 1.5, y - pw / 2, 1.6, pw, 0.6, '#1b1d20');
    seg(ctx, -L.hl - plen + 3.4, y - pw / 2 + 0.7, -L.hl + 1, y - pw / 2 + 0.7, 0.6, STEEL_LIGHT);
  }
  if (st >= 3) { // 机械增压器 (顶出引擎盖)
    const k = L.ts * (0.85 + f * 0.5);
    const [hx, hy] = L.hood;
    box(ctx, hx - 5 * k, hy - 4.4 * k, 10 * k, 8.8 * k, 1.2, '#1e2126');
    box(ctx, hx - 3.6 * k, hy - 3.4 * k, 7.2 * k, 6.8 * k, 1, STEEL);
    ctx.strokeStyle = '#22262b';
    ctx.lineWidth = 0.9 * k;
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) { ctx.moveTo(hx + i * 2.2 * k, hy - 3 * k); ctx.lineTo(hx + i * 2.2 * k, hy + 3 * k); }
    ctx.stroke();
    box(ctx, hx + 3.2 * k, hy - 3 * k, 2.6 * k, 6 * k, 0.8, '#b3402c'); // 进气口
    seg(ctx, hx - 3.2 * k, hy - 2.8 * k, hx + 3 * k, hy - 2.8 * k, 0.6, STEEL_LIGHT);
  }
  if (st >= 4) { // 两侧竖排气筒 (俯视是圆)
    const [sx, sy] = L.stacks;
    const r = 2.2 + f * 1.6;
    for (let s = -1; s <= 1; s += 2) {
      for (let j = 0; j < (st >= 5 ? 2 : 1); j++) {
        const x = sx - j * (r * 2 + 1.2), y = sy * s;
        dot(ctx, x, y, r, STEEL_LIGHT);
        dot(ctx, x, y, r * 0.6, '#151618');
        const p = (time * 1.4 + j * 0.5 + (s > 0 ? 0.3 : 0)) % 1;
        ctx.globalAlpha = 0.5 * (1 - p);
        dot(ctx, x - p * 6, y + s * p * 2, r * (0.5 + p), st >= 5 ? '#9fd8ff' : '#ffb37a');
        ctx.globalAlpha = 1;
      }
    }
  }
  if (st >= 6) { // 涡轮喷口
    const x = -L.hl;
    poly(ctx, [x + 2, -5.5, x - 8, -7.5, x - 8, 7.5, x + 2, 5.5], '#3a4049');
    polyPath(ctx, [x + 2, -5.5, x - 8, -7.5, x - 8, 7.5, x + 2, 5.5]);
    outline(ctx, 0.9);
    box(ctx, x - 8.6, -7.5, 2, 15, 0.8, STEEL_LIGHT);
    seg(ctx, x - 3, -6.4, x - 3, 6.4, 0.8, '#1b1d20');
    ctx.globalAlpha = 0.6 + 0.4 * Math.sin(time * 9);
    box(ctx, x - 6.8, -5, 1.2, 10, 0.5, FLAME_BLUE);
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- 瞄准电脑 (scope)

/**
 * 车灯光柱 (画在车体下面的地面上)。
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f
 */
function drawBeams(ctx, L, st, f) {
  if (st < 2) return;
  const len = 34 + f * 46;
  const spread = 9 + f * 9;
  ctx.fillStyle = '#fff2c2';
  ctx.globalAlpha = 0.09 + f * 0.05;
  for (let s = -1; s <= 1; s += 2) {
    const y = s * (L.hw - 6);
    ctx.beginPath();
    ctx.moveTo(L.hl - 2, y - 2);
    ctx.lineTo(L.hl + len, y - spread + s * 5);
    ctx.lineTo(L.hl + len, y + spread + s * 5);
    ctx.lineTo(L.hl - 2, y + 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/**
 * 传感器吊舱、灯条、激光、准星。
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawScope(ctx, L, st, f, time) {
  if (st < 1) return;
  const col = '#c58bff';
  const [sx, sy] = L.scope;
  const k = L.ms * (0.9 + f * 0.6);
  if (st >= 4) { // 车顶灯条
    const bx = L.lightbar, half = L.hw * 0.62;
    box(ctx, bx - 1.6, -half, 3.2, half * 2, 1, '#17191c');
    const n = st >= 5 ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const y = -half + ((i + 0.5) / n) * half * 2;
      ctx.globalAlpha = 0.3;
      dot(ctx, bx + 1, y, 3, '#fff2c2');
      ctx.globalAlpha = 1;
      cbox(ctx, bx + 0.3, y, 2.6, (half * 2) / n - 1.4, 0.6, '#fff8dc');
    }
  }
  // 吊舱
  const scan = st >= 5 ? Math.sin(time * 1.3) * 0.35 : 0;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(scan);
  box(ctx, -3 * k, -2.4 * k, 6 * k, 4.8 * k, 1, '#1d1f24');
  box(ctx, -2.2 * k, -1.7 * k, 3.4 * k, 3.4 * k, 0.8, '#4a4f58');
  ctx.globalAlpha = 0.35;
  dot(ctx, 2.2 * k, 0, 2.6 * k, col);
  ctx.globalAlpha = 1;
  dot(ctx, 2.2 * k, 0, 1.5 * k, col);
  dot(ctx, 2.6 * k, -0.4 * k, 0.5 * k, '#ffffff');
  ctx.restore();
  if (st < 3) return;
  // 激光
  const len = 44 + f * 46;
  const a = scan;
  const ex = sx + Math.cos(a) * len, ey = sy + Math.sin(a) * len;
  ctx.globalAlpha = 0.5 + 0.2 * Math.sin(time * 17);
  seg(ctx, sx + 3 * k, sy, ex, ey, 0.9, '#ff4d5e');
  if (st >= 5) seg(ctx, sx + 3 * k, -sy, ex, ey, 0.7, '#ff4d5e');
  ctx.globalAlpha = 1;
  dot(ctx, ex, ey, 1.4, '#ff8f9a');
  if (st >= 5) { // 另一侧的副镜头
    box(ctx, sx - 2 * k, -sy - 1.8 * k, 4.4 * k, 3.6 * k, 0.8, '#1d1f24');
    dot(ctx, sx + 1.6 * k, -sy, 1.1 * k, '#ff4d5e');
  }
  if (st >= 6) { // 满级: 投射出的旋转准星
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(time * 1.5);
    ctx.globalAlpha = 0.8;
    ring(ctx, 0, 0, 7, 1, col);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const c = Math.cos((i * TAU) / 4), s = Math.sin((i * TAU) / 4);
      ctx.moveTo(c * 4.5, s * 4.5);
      ctx.lineTo(c * 10, s * 10);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  }
}

// ---------------------------------------------------------------- 雷达 (radar)

/**
 * @param {CanvasRenderingContext2D} ctx @param {Layout} L @param {number} st @param {number} f @param {number} time
 */
function drawRadar(ctx, L, st, f, time) {
  if (st < 1) return;
  const col = '#4fc3f7';
  const [rx, ry] = L.radar;
  const k = L.ms;
  if (st === 1) { // 鞭状天线
    const sw = Math.sin(time * 2.2) * 1.6;
    const al = k * (1 + f * 3.5);            // 天线随等级变长
    dot(ctx, rx, ry, (2 + f * 2) * k, '#1d1f24');
    seg(ctx, rx, ry, rx - 7 * al + sw, ry - 5 * al, 0.8, '#c9d1d7');
    dot(ctx, rx - 7 * al + sw, ry - 5 * al, (1.1 + f * 2) * k, '#ff5a4a');
    return;
  }
  const r = (4 + f * 7) * k;
  const rot = time * 2;
  if (st >= 4) { // 扫描扇面
    const sr = r * 2.6 + 6;
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.arc(rx, ry, sr, rot - 0.45, rot + 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (st >= 6) { // 满级: 向外扩散的脉冲环
    for (let i = 0; i < 2; i++) {
      const p = (time * 0.6 + i * 0.5) % 1;
      ctx.globalAlpha = 0.45 * (1 - p);
      ring(ctx, rx, ry, r + p * 30, 1.2, col);
    }
    ctx.globalAlpha = 1;
  }
  if (st >= 5) { // 第二根天线 (另一侧)
    const sw = Math.sin(time * 2.2) * 1.6;
    dot(ctx, rx, -ry, 2.2 * k, '#1d1f24');
    seg(ctx, rx, -ry, rx - 8 * k + sw, -ry + 6 * k, 0.9, '#c9d1d7');
    ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 6);
    dot(ctx, rx - 8 * k + sw, -ry + 6 * k, 1.3 * k, '#ff5a4a');
    ctx.globalAlpha = 1;
  }
  // 底座
  dot(ctx, rx, ry, r * 0.5 + 1.4, '#1d1f24');
  ring(ctx, rx, ry, r * 0.5 + 1.4, 0.7, '#59616b');
  // 旋转的碟形天线
  ctx.save();
  ctx.translate(rx, ry);
  ctx.rotate(rot);
  if (st >= 6) box(ctx, -r * 0.2, -r * 1.25, r * 0.4, r * 2.5, 0.8, '#3a4049'); // 阵列横梁
  ctx.fillStyle = '#d5dde3';
  ctx.beginPath();
  ctx.arc(r * 0.1, 0, r, -1.15, 1.15);
  ctx.arc(r * 0.75, 0, r * 0.95, 1.85, -1.85, true);
  ctx.closePath();
  ctx.fill();
  outline(ctx, 0.7, '#22262b');
  seg(ctx, 0, 0, r * 0.62, 0, 0.9, '#22262b');
  dot(ctx, r * 0.62, 0, 0.9 + f, col);
  if (st >= 6) { dot(ctx, 0, -r * 1.2, 1.2, col); dot(ctx, 0, r * 1.2, 1.2, col); }
  ctx.restore();
  if (st >= 3) { // 闪烁的指示灯
    ctx.globalAlpha = Math.sin(time * 5) > 0 ? 1 : 0.25;
    dot(ctx, rx, ry, 1.2, '#ff5a4a');
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- 主炮 (weapon)

/**
 * @param {CanvasRenderingContext2D} ctx @param {number} tier @param {Layout} L
 * @param {number} st @param {number} f @param {number} time
 */
function drawTurret(ctx, tier, L, st, f, time) {
  if (st < 1) return;
  const [tx, ty] = L.turret;
  const k = L.ts * (0.82 + f * 0.62);
  const len = (9 + f * 15) * L.ts + st * 1.2;
  const base = '#3a4048', top = '#5e6772', barrel = '#2b2f35', hi = '#8c97a3';
  ctx.save();
  ctx.translate(tx, ty);
  ctx.rotate(Math.sin(time * 0.8) * 0.1);
  // 炮塔座圈
  dot(ctx, 0, 0, 6.2 * k, '#17191d');

  if (st >= 6) { // 满级: 电磁轨道炮
    const glow = 0.6 + 0.4 * Math.sin(time * 7);
    const bl = len + 6;
    ctx.globalAlpha = 0.25 * glow;
    cbox(ctx, 3 * k + bl / 2, 0, bl, 7 * k, 2, '#ffb347');
    ctx.globalAlpha = 1;
    box(ctx, 2 * k, -3.3 * k, bl, 2 * k, 0.8, barrel);
    box(ctx, 2 * k, 1.3 * k, bl, 2 * k, 0.8, barrel);
    seg(ctx, 2 * k, -3 * k, 2 * k + bl, -3 * k, 0.6, hi);
    ctx.globalAlpha = 0.55 + 0.45 * glow;
    box(ctx, 3 * k, -1 * k, bl - 2 * k, 2 * k, 0.6, '#ffb347');
    ctx.globalAlpha = 1;
    box(ctx, 3 * k, -0.35 * k, bl - 2 * k, 0.7 * k, 0.3, '#fff3d6');
    for (let i = 0; i < 4; i++) { // 线圈
      const cx = 5 * k + ((bl - 6 * k) * i) / 3;
      box(ctx, cx - 1.1 * k, -4.1 * k, 2.2 * k, 8.2 * k, 0.8, '#59616c');
      box(ctx, cx - 0.5 * k, -4.1 * k, 1 * k, 8.2 * k, 0.4, '#ffb347');
    }
    ctx.globalAlpha = 0.5 * glow;
    dot(ctx, 2 * k + bl + 1, 0, 3.6 * k, '#ffd166');
    ctx.globalAlpha = 1;
    dot(ctx, 2 * k + bl + 1, 0, 1.6 * k, '#fff3d6');
  } else if (st >= 5) { // 重炮 + 两门同轴机炮
    box(ctx, 2 * k, -4.6 * k, len * 0.7, 1.5 * k, 0.6, barrel);
    box(ctx, 2 * k, 3.1 * k, len * 0.7, 1.5 * k, 0.6, barrel);
    box(ctx, 2 * k, -2.1 * k, len, 4.2 * k, 1, barrel);
    seg(ctx, 2 * k, -1.5 * k, 2 * k + len, -1.5 * k, 0.7, hi);
    for (let i = 1; i <= 3; i++) box(ctx, 2 * k + (len * i) / 4 - k * 0.6, -2.6 * k, 1.2 * k, 5.2 * k, 0.5, '#4a515b');
    box(ctx, 2 * k + len - 1, -3 * k, 4.5 * k, 6 * k, 0.8, '#1c1e22'); // 炮口制退器
    seg(ctx, 2 * k + len + 1.2 * k, -3 * k, 2 * k + len + 1.2 * k, 3 * k, 0.8, '#4a515b');
  } else if (st >= 3) { // 双联炮
    for (let s = -1; s <= 1; s += 2) {
      box(ctx, 2 * k, s * 1.9 * k - 1.2 * k, len, 2.4 * k, 0.8, barrel);
      seg(ctx, 2 * k, s * 1.9 * k - 0.7 * k, 2 * k + len, s * 1.9 * k - 0.7 * k, 0.6, hi);
      box(ctx, 2 * k + len - 1, s * 1.9 * k - 1.7 * k, 3 * k, 3.4 * k, 0.6, '#1c1e22');
    }
    box(ctx, 4 * k, -3.4 * k, 2 * k, 6.8 * k, 0.6, '#4a515b');
  } else { // 单管炮
    box(ctx, 2 * k, -1.25 * k, len, 2.5 * k, 0.8, barrel);
    seg(ctx, 2 * k, -0.7 * k, 2 * k + len, -0.7 * k, 0.6, hi);
    if (st >= 2) { // 炮口制退器 + 套筒
      box(ctx, 2 * k + len - 1, -2 * k, 3.2 * k, 4 * k, 0.6, '#1c1e22');
      box(ctx, 3.4 * k, -1.9 * k, 3.4 * k, 3.8 * k, 0.6, '#4a515b');
    }
  }

  // 炮塔本体
  if (st >= 3) {
    const r = 5.2 * k;
    polyPath(ctx, [r, -r * 0.5, r * 0.45, -r, -r * 0.6, -r, -r, -r * 0.55, -r, r * 0.55, -r * 0.6, r, r * 0.45, r, r, r * 0.5]);
    ctx.fillStyle = base;
    ctx.fill();
    outline(ctx, 0.9);
    const q = r * 0.66;
    poly(ctx, [q, -q * 0.5, q * 0.45, -q, -q * 0.6, -q, -q, -q * 0.55, -q, q * 0.55, -q * 0.6, q, q * 0.45, q, q, q * 0.5], top);
  } else {
    dot(ctx, 0, 0, 5 * k, base);
    ring(ctx, 0, 0, 5 * k, 0.9, INK);
    dot(ctx, 0, 0, 3.4 * k, top);
  }
  if (st >= 4) { // 炮盾 + 弹药箱
    poly(ctx, [5.6 * k, -6.4 * k, 7.6 * k, -5.4 * k, 7.6 * k, 5.4 * k, 5.6 * k, 6.4 * k, 4.2 * k, 5.4 * k, 4.2 * k, -5.4 * k], '#737d89');
    polyPath(ctx, [5.6 * k, -6.4 * k, 7.6 * k, -5.4 * k, 7.6 * k, 5.4 * k, 5.6 * k, 6.4 * k, 4.2 * k, 5.4 * k, 4.2 * k, -5.4 * k]);
    outline(ctx, 0.8);
    box(ctx, -5.8 * k, 2.2 * k, 3.6 * k, 3.4 * k, 0.6, '#5d7a3a');
    box(ctx, -5.8 * k, -5.6 * k, 3.6 * k, 3.4 * k, 0.6, '#5d7a3a');
  }
  // 舱盖 + 阶级色的标识
  dot(ctx, -1.2 * k, 0, 1.7 * k, '#22262b');
  dot(ctx, -1.2 * k, 0, 0.9 * k, st >= 6 ? '#ffb347' : tier >= 4 ? L.c.accent : '#e2553d');
  ctx.restore();
}

// ---------------------------------------------------------------- 武器技能挂载 (mounts)

/**
 * 画一个挂载装置。u = 单位尺寸。
 * @param {CanvasRenderingContext2D} ctx @param {string} shape @param {string} color
 * @param {number} x @param {number} y @param {number} u @param {number} time @param {number} idx
 */
function drawMount(ctx, shape, color, x, y, u, time, idx) {
  ctx.save();
  ctx.translate(x, y);
  // 通用底座
  dot(ctx, 0, 0, 4.4 * u, '#14161a');
  dot(ctx, 0, 0, 3.6 * u, '#3b4149');
  const ph = time * 3 + idx * 1.7;
  switch (shape) {
    case 'gun': // 机枪: 双管小炮塔
      ctx.rotate(Math.sin(time * 1.1 + idx) * 0.25);
      box(ctx, 1 * u, -1.9 * u, 7 * u, 1.3 * u, 0.4, '#1d1f23');
      box(ctx, 1 * u, 0.6 * u, 7 * u, 1.3 * u, 0.4, '#1d1f23');
      dot(ctx, 0, 0, 2.6 * u, color);
      dot(ctx, -0.6 * u, 0, 1 * u, '#3b4149');
      break;
    case 'pod': // 导弹: 四联发射箱
      box(ctx, -3.4 * u, -3.4 * u, 6.8 * u, 6.8 * u, 0.9, '#2a2e34');
      for (let i = 0; i < 4; i++) dot(ctx, (i % 2 ? 1.6 : -1.6) * u, (i < 2 ? -1.6 : 1.6) * u, 1.15 * u, color);
      seg(ctx, -3.4 * u, 0, 3.4 * u, 0, 0.5, '#14161a');
      break;
    case 'dart': // 毒镖: 毒液罐 + 针管
      box(ctx, 0.5 * u, -0.6 * u, 6.4 * u, 1.2 * u, 0.3, '#cfd6db');
      poly(ctx, [6.9 * u, -1.3 * u, 9 * u, 0, 6.9 * u, 1.3 * u], color);
      dot(ctx, -0.6 * u, 0, 2.7 * u, color);
      dot(ctx, -1.4 * u, -0.8 * u, 0.8 * u, '#e9ffd2');
      break;
    case 'orb': { // 能量球: 悬浮的光球
      const p = 0.5 + 0.5 * Math.sin(ph);
      ctx.globalAlpha = 0.35;
      dot(ctx, 0, 0, (4 + p * 1.2) * u, color);
      ctx.globalAlpha = 1;
      dot(ctx, 0, 0, 2.6 * u, color);
      dot(ctx, -0.7 * u, -0.7 * u, 0.9 * u, '#ffffff');
      break;
    }
    case 'snowman': // 雪人: 两个叠起来的雪球
      dot(ctx, -0.8 * u, 0, 3 * u, '#eaf8ff');
      ring(ctx, -0.8 * u, 0, 3 * u, 0.6, color);
      dot(ctx, 1.6 * u, 0, 2 * u, '#ffffff');
      ring(ctx, 1.6 * u, 0, 2 * u, 0.6, color);
      dot(ctx, 2.2 * u, -0.7 * u, 0.4 * u, '#1b1d20');
      dot(ctx, 2.2 * u, 0.7 * u, 0.4 * u, '#1b1d20');
      poly(ctx, [3 * u, -0.4 * u, 4.6 * u, 0, 3 * u, 0.4 * u], '#ff8a3a');
      break;
    case 'coil': // 雷暴: 特斯拉线圈
      ring(ctx, 0, 0, 3 * u, 0.9 * u, '#8a6a2a');
      ring(ctx, 0, 0, 1.8 * u, 0.7 * u, '#c9a13a');
      dot(ctx, 0, 0, 1.1 * u, color);
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 19 + idx);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = ph * 0.6 + (i * TAU) / 3;
        ctx.moveTo(Math.cos(a) * 1.2 * u, Math.sin(a) * 1.2 * u);
        ctx.lineTo(Math.cos(a + 0.4) * 3 * u, Math.sin(a + 0.4) * 3 * u);
        ctx.lineTo(Math.cos(a) * 5 * u, Math.sin(a) * 5 * u);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    case 'nozzle': // 火焰喷射器: 燃料罐 + 喷嘴 + 引火
      dot(ctx, -1.6 * u, -1.5 * u, 1.9 * u, '#b3402c');
      dot(ctx, -1.6 * u, 1.5 * u, 1.9 * u, '#b3402c');
      box(ctx, -0.5 * u, -1 * u, 6 * u, 2 * u, 0.5, '#22252a');
      poly(ctx, [5.5 * u, -1.6 * u, 7.4 * u, -2.2 * u, 7.4 * u, 2.2 * u, 5.5 * u, 1.6 * u], '#4a4f57');
      ctx.globalAlpha = 0.8;
      poly(ctx, [7.4 * u, -1 * u, (9.6 + Math.sin(time * 30 + idx) * 0.9) * u, 0, 7.4 * u, 1 * u], color);
      ctx.globalAlpha = 1;
      break;
    case 'prism': // 光棱炮: 菱形晶体
      ctx.rotate(time * 0.9 + idx);
      ctx.globalAlpha = 0.3;
      dot(ctx, 0, 0, 4.4 * u, color);
      ctx.globalAlpha = 1;
      poly(ctx, [4 * u, 0, 0, -2.6 * u, -4 * u, 0, 0, 2.6 * u], color);
      poly(ctx, [4 * u, 0, 0, -2.6 * u, 0, 0], '#ecd9ff');
      seg(ctx, -4 * u, 0, 4 * u, 0, 0.5, '#ffffff');
      break;
    case 'link': // 超导链接: 两个电极 + 电弧
      dot(ctx, 0, -2.6 * u, 1.6 * u, '#c9d1d7');
      dot(ctx, 0, 2.6 * u, 1.6 * u, '#c9d1d7');
      dot(ctx, 0, -2.6 * u, 0.8 * u, color);
      dot(ctx, 0, 2.6 * u, 0.8 * u, color);
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(time * 23 + idx);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, -2.6 * u);
      ctx.lineTo(Math.sin(ph * 2) * 1.4 * u, -0.9 * u);
      ctx.lineTo(-Math.sin(ph * 2) * 1.4 * u, 0.9 * u);
      ctx.lineTo(0, 2.6 * u);
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    case 'fan': // 风旋剑: 旋转的三叶刃
      ctx.rotate(time * 7 + idx);
      ctx.fillStyle = color;
      for (let i = 0; i < 3; i++) {
        ctx.rotate(TAU / 3);
        ctx.beginPath();
        ctx.moveTo(0.6 * u, 0);
        ctx.quadraticCurveTo(3 * u, -2.4 * u, 5.4 * u, -0.6 * u);
        ctx.quadraticCurveTo(3 * u, 0.2 * u, 0.6 * u, 0);
        ctx.fill();
      }
      dot(ctx, 0, 0, 1.3 * u, '#e8fff6');
      break;
    case 'skull': { // 幽魂骷髅: 发着青光的小骷髅
      const p = 0.5 + 0.5 * Math.sin(ph * 0.8);
      ctx.globalAlpha = 0.25 + 0.2 * p;
      dot(ctx, 0, 0, 5 * u, color);
      ctx.globalAlpha = 1;
      dot(ctx, 0.3 * u, 0, 3 * u, color);
      box(ctx, -3.4 * u, -1.7 * u, 2.6 * u, 3.4 * u, 0.6, color); // 下颌 (朝车尾)
      dot(ctx, 1.2 * u, -1.2 * u, 0.95 * u, '#06231e');
      dot(ctx, 1.2 * u, 1.2 * u, 0.95 * u, '#06231e');
      seg(ctx, -2.6 * u, -0.6 * u, -1.2 * u, -0.6 * u, 0.5, '#06231e');
      seg(ctx, -2.6 * u, 0.6 * u, -1.2 * u, 0.6 * u, 0.5, '#06231e');
      break;
    }
    case 'frostorb': // 追踪冰球: 带冰刺的球
      ctx.rotate(time * 0.7 + idx);
      ctx.strokeStyle = '#eaf8ff';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        ctx.moveTo(Math.cos(a) * 2 * u, Math.sin(a) * 2 * u);
        ctx.lineTo(Math.cos(a) * 5 * u, Math.sin(a) * 5 * u);
      }
      ctx.stroke();
      dot(ctx, 0, 0, 2.8 * u, color);
      dot(ctx, -0.8 * u, -0.8 * u, 1 * u, '#ffffff');
      break;
    case 'sparkorb': // 雷霆贯通: 带电环的球
      ctx.globalAlpha = 0.35;
      dot(ctx, 0, 0, 4.6 * u, color);
      ctx.globalAlpha = 1;
      dot(ctx, 0, 0, 2.4 * u, '#fffbe0');
      ctx.rotate(time * 4 + idx);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 3.8 * u, 0, 1.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3.8 * u, 3.1, 4.7);
      ctx.stroke();
      break;
    default: // 不认识的技能: 通用小炮塔
      ctx.rotate(Math.sin(time + idx) * 0.3);
      box(ctx, 1 * u, -0.9 * u, 6.4 * u, 1.8 * u, 0.5, '#1d1f23');
      dot(ctx, 0, 0, 2.6 * u, color);
      dot(ctx, 0, 0, 1.1 * u, '#3b4149');
  }
  ctx.restore();
}

// ---------------------------------------------------------------- 入口

/** 地面阴影的参数: 在世界坐标里朝右下偏移 (dx, dy), 不透明度 alpha */
export const CAR_SHADOW = Object.freeze({ dx: 3, dy: 4.5, alpha: 0.3 });

/**
 * 车的阴影轮廓 (车头朝 +x, 原点在车的中心)。只建路径, 不填充。
 * @param {CanvasRenderingContext2D} ctx @param {any} tier
 */
export function carShadowPath(ctx, tier) {
  const t = clampTier(tier);
  hullPath(ctx, t, LAYOUTS[t - 1], 2.5);
}

/**
 * 以 (x,y) 为中心画车, 车头朝 angle 方向。scale=1 时车身长度 70 (T1) ~ 112 (T5) 世界单位。
 * 函数内自己 save/restore, 不会改动调用者的 ctx 状态。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{tier?: number, parts?: Partial<Record<string, number>>}} appearance  CarAppearance
 * @param {{x?: number, y?: number, angle?: number, scale?: number, time?: number, mounts?: string[], shadow?: boolean}} [opts]
 *   shadow: false = 不画地面阴影 (战斗画面把车缓存成一张贴图再旋转, 阴影由它另外画, 见 carShadowPath)
 */
export function drawCar(ctx, appearance, opts = {}) {
  const x = opts.x || 0, y = opts.y || 0, angle = opts.angle || 0;
  const scale = opts.scale === undefined ? 1 : opts.scale;
  const time = opts.time || 0;
  const mounts = Array.isArray(opts.mounts) ? opts.mounts : [];
  const tier = clampTier(appearance && appearance.tier);
  const parts = (appearance && appearance.parts) || {};
  const L = LAYOUTS[tier - 1];

  const sW = partStage(parts.weapon), fW = frac(parts.weapon);
  const sA = partStage(parts.armor), fA = frac(parts.armor);
  const sE = partStage(parts.engine), fE = frac(parts.engine);
  const sT = partStage(parts.tires), fT = frac(parts.tires);
  const sR = partStage(parts.radar), fR = frac(parts.radar);
  const sS = partStage(parts.scope), fS = frac(parts.scope);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  // 1. 地面阴影 (在世界坐标里固定朝右下偏移)
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const ox = 3 * ca + 4.5 * sa, oy = -3 * sa + 4.5 * ca;
  if (opts.shadow !== false) {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = '#000000';
    hullPath(ctx, tier, L, 2.5);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // 2. 车体下面的东西: 光柱、尾焰、车轮、撞角
  drawBeams(ctx, L, sS, fS);
  drawExhaustFlames(ctx, L, sE, fE, time);
  drawWheels(ctx, L, sT, fT, time);
  drawRam(ctx, L, sT, fT, time);

  // 3. 车身
  if (tier === 1) bodyT1(ctx, L);
  else if (tier === 2) bodyT2(ctx, L);
  else if (tier === 3) bodyT3(ctx, L);
  else if (tier === 4) bodyT4(ctx, L, time);
  else bodyT5(ctx, L, time);

  // 4. 部件
  drawArmor(ctx, tier, L, sA, fA, time);
  drawEngine(ctx, L, sE, fE, time);
  drawScope(ctx, L, sS, fS, time);

  // 5. 本局的武器技能挂载
  const slots = L.mounts;
  for (let i = 0; i < mounts.length; i++) {
    const def = MOUNTS[/** @type {keyof typeof MOUNTS} */ (mounts[i])] || GENERIC_MOUNT;
    const slot = slots[i % slots.length];
    const lap = Math.floor(i / slots.length); // 超过槽位数时向内错开一点
    drawMount(ctx, def.shape, def.color, slot[0] - lap * 5, slot[1] * (1 - lap * 0.35), L.ms, time, i);
  }

  // 6. 主炮和雷达在最上面
  drawTurret(ctx, tier, L, sW, fW, time);
  drawRadar(ctx, L, sR, fR, time);

  ctx.restore();
}
