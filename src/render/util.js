// 渲染公共工具: 颜色、离屏精灵、随机数。只在浏览器里用 (需要 document)。

export const TAU = Math.PI * 2;

/** SPEC 2.3 的元素颜色 */
export const ELEMENT_COLORS = {
  physical: '#f2e6c9', fire: '#ff7a2f', ice: '#8fdcff', lightning: '#ffe94a',
  poison: '#8be04a', energy: '#c58bff', wind: '#b9f5e0', dark: '#4ff0d0',
};

export function elementColor(el, fallback = '#ffffff') {
  return ELEMENT_COLORS[el] || fallback;
}

const colorCache = new Map();
let probeCtx = null;

/** 任意 CSS 颜色 → [r,g,b] (0..255)。解析失败给中性灰, 不抛异常。 */
export function parseColor(c) {
  if (typeof c !== 'string') return [160, 170, 190];
  let v = colorCache.get(c);
  if (v) return v;
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) {
    const n = parseInt(m[1], 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  } else if ((m = /^#([0-9a-f]{3})$/i.exec(c))) {
    const n = parseInt(m[1], 16);
    v = [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17];
  } else {
    try {
      if (!probeCtx) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        probeCtx = cv.getContext('2d', { willReadFrequently: true });
      }
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = '#a0aabe';
      probeCtx.fillStyle = c;
      probeCtx.fillRect(0, 0, 1, 1);
      const d = probeCtx.getImageData(0, 0, 1, 1).data;
      v = [d[0], d[1], d[2]];
    } catch {
      v = [160, 170, 190];
    }
  }
  colorCache.set(c, v);
  return v;
}

export function rgba(c, a) {
  const [r, g, b] = parseColor(c);
  return `rgba(${r},${g},${b},${a})`;
}

/** amt > 0 向白色混, amt < 0 向黑色混; |amt| 在 0..1 */
export function shade(c, amt) {
  const [r, g, b] = parseColor(c);
  const t = amt < 0 ? 0 : 255;
  const p = Math.min(1, Math.abs(amt));
  return `rgb(${Math.round(r + (t - r) * p)},${Math.round(g + (t - g) * p)},${Math.round(b + (t - b) * p)})`;
}

export function mix(c1, c2, t) {
  const a = parseColor(c1);
  const b = parseColor(c2);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

/** 精灵的像素密度。画布缩放变化时由 renderer 调 setSpriteScale, 所有 SpriteCache 自动失效。 */
export const spriteCfg = { scale: 2, epoch: 0 };

export function setSpriteScale(s) {
  if (s !== spriteCfg.scale) {
    spriteCfg.scale = s;
    spriteCfg.epoch++;
  }
}

/**
 * 预渲染一个精灵。draw(g) 里的坐标是逻辑单位, 原点在精灵中心。
 * 精灵按当前的画布缩放生成, 之后用 blit() 以 1:1 设备像素贴到主画布 (不缩放、不旋转 = 最快的路径)。
 * @returns {Sprite}
 * @typedef {{img: HTMLCanvasElement, w: number, h: number, pw: number, ph: number, ox: number, oy: number}} Sprite
 */
export function makeSprite(w, h, draw, scale = spriteCfg.scale) {
  const c = document.createElement('canvas');
  const pw = Math.max(1, Math.ceil(w * scale));
  const ph = Math.max(1, Math.ceil(h * scale));
  c.width = pw;
  c.height = ph;
  const g = c.getContext('2d');
  g.setTransform(scale, 0, 0, scale, pw / 2, ph / 2);
  draw(g, w, h);
  return { img: c, w, h, pw, ph, ox: pw / 2, oy: ph / 2 };
}

/**
 * 同一个图形的 n 个朝向 (第 i 张朝 i/n 圈, 0 = +x, 顺时针)。按需生成: 第一次用到某个朝向时才画那一张,
 * 之后每帧按角度挑一张直接贴, 主画布上不做旋转 (软件渲染下旋转贴图比直贴慢 5 倍以上)。
 * draw(g, angle) 画朝 +x 的图形, 原点 = 锚点 (贴图时对准的那个点)。
 * box = [x0, y0, x1, y1] 是图形未旋转时的包围盒 (逻辑单位); 每个朝向按旋转后的紧包围盒建画布。
 * @returns {{get(angle: number): Sprite, n: number}}
 */
export function lazyRotSet(n, box, draw, scale = spriteCfg.scale) {
  const sprites = new Array(n).fill(null);
  const [x0, y0, x1, y1] = box;
  const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]];
  function build(i) {
    const a = (i / n) * TAU;
    const co = Math.cos(a), si = Math.sin(a);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of corners) {
      const rx = x * co - y * si, ry = x * si + y * co;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
    const ox = Math.ceil(-minX * scale) + 1, oy = Math.ceil(-minY * scale) + 1;
    const pw = Math.max(1, ox + Math.ceil(maxX * scale) + 1), ph = Math.max(1, oy + Math.ceil(maxY * scale) + 1);
    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const g = c.getContext('2d');
    g.setTransform(scale * co, scale * si, -scale * si, scale * co, ox, oy);
    draw(g, a);
    return { img: c, w: pw / scale, h: ph / scale, pw, ph, ox, oy };
  }
  return {
    n,
    get(angle) {
      let i = Math.round((angle / TAU) * n) % n;
      if (i < 0) i += n;
      else if (!(i >= 0)) i = 0; // 角度是 NaN / Infinity
      return sprites[i] || (sprites[i] = build(i));
    },
  };
}

/** 以 (x, y) 设备像素为中心贴一张精灵, 对齐到整像素 */
export function blit(ctx, sp, x, y) {
  ctx.drawImage(sp.img, Math.round(x - sp.ox), Math.round(y - sp.oy));
}

/**
 * 发光层: 大块的柔光 (彗尾、光晕、爆炸) 画在一张半分辨率的离屏画布上, 每帧用 'lighter' 一次性合成到主画布。
 * 软件渲染下 'lighter' 的开销和像素数成正比, 半分辨率 = 1/4 的像素; 柔光本来就没有细节, 看不出差别。
 * 给发光层用的精灵要按 glowScale() 生成。
 */
export const GLOW_DIV = 2;
export function glowScale() {
  return spriteCfg.scale / GLOW_DIV;
}

/**
 * 往发光层贴一张精灵, 中心对准世界坐标 (wx, wy), 并记下脏矩形。
 * @param {{ctx: CanvasRenderingContext2D, S: number, offX: number, offY: number, x0: number, y0: number, x1: number, y1: number}} gv
 */
export function gblit(gv, sp, wx, wy) {
  const x = Math.round(wx * gv.S + gv.offX - sp.ox), y = Math.round(wy * gv.S + gv.offY - sp.oy);
  gv.ctx.drawImage(sp.img, x, y);
  if (x < gv.x0) gv.x0 = x;
  if (y < gv.y0) gv.y0 = y;
  if (x + sp.pw > gv.x1) gv.x1 = x + sp.pw;
  if (y + sp.ph > gv.y1) gv.y1 = y + sp.ph;
}

/** 往发光层贴一张缩放过的精灵: 中心在世界坐标 (wx, wy), 直径 d (世界单位) */
export function gblitScaled(gv, sp, wx, wy, d) {
  const pd = d * gv.S;
  const x = wx * gv.S + gv.offX - pd / 2, y = wy * gv.S + gv.offY - pd / 2;
  gv.ctx.drawImage(sp.img, x, y, pd, pd);
  if (x < gv.x0) gv.x0 = Math.floor(x);
  if (y < gv.y0) gv.y0 = Math.floor(y);
  if (x + pd > gv.x1) gv.x1 = Math.ceil(x + pd);
  if (y + pd > gv.y1) gv.y1 = Math.ceil(y + pd);
}

/**
 * 往发光层贴一张"有朝向"的精灵 (lazyRotSet 的集合), 锚点对准世界坐标 (wx, wy)。
 * Canvas 2D: 挑预先转好的那一张直贴 (旋转贴图在软件渲染下很慢)。
 * WebGL: 只用朝向 0 的那一张, 由显卡转 — 不必为每个角度各存一张大图, 同一种彗尾也就都在同一张贴图里。
 */
export function gblitRot(gv, set, angle, wx, wy) {
  const g = gv.ctx;
  if (!g.isGL) {
    gblit(gv, set.get(angle), wx, wy);
    return;
  }
  const sp = set.get(0);
  const cx = wx * gv.S + gv.offX, cy = wy * gv.S + gv.offY;
  g.drawRot(sp.img, cx, cy, sp.ox, sp.oy, Math.cos(angle), Math.sin(angle));
  const r = sp.rad || (sp.rad = Math.ceil(Math.hypot(Math.max(sp.ox, sp.pw - sp.ox), Math.max(sp.oy, sp.ph - sp.oy))) + 1);
  if (cx - r < gv.x0) gv.x0 = Math.floor(cx - r);
  if (cy - r < gv.y0) gv.y0 = Math.floor(cy - r);
  if (cx + r > gv.x1) gv.x1 = Math.ceil(cx + r);
  if (cy + r > gv.y1) gv.y1 = Math.ceil(cy + r);
}

/** 复制一个精灵并用 source-atop 着色 (受击闪白、冻结等); after(g) 可以再往上画东西 (逻辑单位, 原点在中心) */
export function tintSprite(sp, fillStyle, after) {
  const c = document.createElement('canvas');
  c.width = sp.pw;
  c.height = sp.ph;
  const g = c.getContext('2d');
  g.drawImage(sp.img, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = fillStyle;
  g.fillRect(0, 0, c.width, c.height);
  if (after) {
    g.setTransform(sp.pw / sp.w, 0, 0, sp.ph / sp.h, sp.pw / 2, sp.ph / 2);
    after(g);
  }
  return { img: c, w: sp.w, h: sp.h, pw: sp.pw, ph: sp.ph, ox: sp.ox, oy: sp.oy };
}

export class SpriteCache {
  constructor() {
    this.map = new Map();
    this.epoch = spriteCfg.epoch;
  }
  get(key, factory) {
    if (this.epoch !== spriteCfg.epoch) {
      this.map.clear();
      this.epoch = spriteCfg.epoch;
    }
    let s = this.map.get(key);
    if (!s) {
      s = factory();
      this.map.set(key, s);
    }
    return s;
  }
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 整数格子坐标 → 32 位哈希 (地面残骸的摆放用) */
export function hash2(ix, iy) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.arcTo(x + w, y, x + w, y + rr, rr);
  g.lineTo(x + w, y + h - rr);
  g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  g.lineTo(x + rr, y + h);
  g.arcTo(x, y + h, x, y + h - rr, rr);
  g.lineTo(x, y + rr);
  g.arcTo(x, y, x + rr, y, rr);
  g.closePath();
}

/** 有限数就原样返回, 否则给默认值 (模拟送来的数据不可信: NaN / Infinity / undefined 都可能出现) */
export function fin(v, d = 0) {
  return typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d;
}

/** 有限的正数 (≤ max) 就原样返回, 否则给默认值。半径、长度、宽度用: 负半径会让 ctx.arc 抛异常。 */
export function pos(v, d, max = 4000) {
  return typeof v === 'number' && v > 0 && v <= max ? v : d;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 通用的径向光晕精灵 (中心不透明 → 边缘透明) */
export function glowSprite(radius, inner, outer, mid) {
  return makeSprite(radius * 2, radius * 2, (g) => {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, radius);
    gr.addColorStop(0, inner);
    if (mid) gr.addColorStop(0.4, mid);
    gr.addColorStop(1, outer);
    g.fillStyle = gr;
    g.fillRect(-radius, -radius, radius * 2, radius * 2);
  });
}

export const FONT = '"Noto Sans CJK SC","PingFang SC","Microsoft YaHei","Hiragino Sans GB",system-ui,sans-serif';
