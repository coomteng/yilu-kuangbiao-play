// 伤害数字: 对象池, 同屏上限 300。普通 = 白色 (略带元素色), 暴击 = 更大的红色; 都带深色描边, 向上飘并淡出。
// 两种画法: 位图数字 (0~9 预先画成贴图, 按位贴; WebGL 只能这样画) 和文字接口 (strokeText + fillText, Canvas 2D 的原画法)。
import { FONT, mix, elementColor, parseColor, SpriteCache } from './util.js';

export const MAX_NUMBERS = 300;
const NORMAL_PX = 25; // 世界单位
const CRIT_PX = 37;
const NORMAL_LIFE = 0.72;
const CRIT_LIFE = 0.95;
/** 限流 (令牌桶): 持续速率 ≈ 池容量 / 寿命, 这样满负荷时池子刚好轮转, 数字不会还没飘完就被顶掉 */
const RATE = 400; // 每秒
const BURST = 70; // 一齐射的瞬间最多一起冒出来的个数

/** 普通伤害的颜色: 白色向元素色偏 22% (各通道仍 ≥ 200, 读起来还是白的) */
const tintCache = new Map();
function normalColor(element) {
  let c = tintCache.get(element);
  if (!c) {
    const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(mix('#ffffff', elementColor(element, '#ffffff'), 0.22));
    c = '#' + [m[1], m[2], m[3]].map((n) => Math.max(204, Number(n)).toString(16).padStart(2, '0')).join('');
    tintCache.set(element, c);
  }
  return c;
}
const CRIT_COLOR = '#ff3526';

/** 一套 0~9 的贴图: 白字 + 深色描边。S = 世界 → 像素的缩放。 */
function buildGlyphs(px, lineWidth, strokeStyle, S) {
  const font = `italic 900 ${px}px ${FONT}`;
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  let maxW = 0;
  for (let d = 0; d < 10; d++) maxW = Math.max(maxW, probe.measureText(String(d)).width);
  const pad = lineWidth / 2 + 3;
  const w = Math.ceil((maxW + pad * 2) * S), h = Math.ceil((px * 1.24 + pad * 2) * S);
  const make = (fill) => {
    const out = [];
    for (let d = 0; d < 10; d++) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.setTransform(S, 0, 0, S, w / 2, h / 2);
      g.font = font;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = lineWidth;
      g.strokeStyle = strokeStyle;
      g.strokeText(String(d), 0, 0);
      g.fillStyle = fill;
      g.fillText(String(d), 0, 0);
      out.push(c);
    }
    return out;
  };
  const byColor = new Map();
  return {
    w, h,
    /** 相邻两位的间距 (像素): 数字本身的宽度, 描边互相压住一点 */
    adv: Math.round(maxW * 0.9 * S),
    /** WebGL 用: 白字, 画的时候染色。描边是深色的, 染色后仍然接近黑色。 */
    white: make('#ffffff'),
    /** Canvas 2D 用: 每种颜色各一套 (颜色只有十来种) */
    colored(c) {
      let v = byColor.get(c);
      if (!v) {
        v = make(c);
        byColor.set(c, v);
      }
      return v;
    },
  };
}

const rgbCache = new Map();
function rgbOf(c) {
  let v = rgbCache.get(c);
  if (!v) {
    v = parseColor(c);
    rgbCache.set(c, v);
  }
  return v;
}

export function createNumbers() {
  const glyphs = new SpriteCache();
  let drawnThisFrame = 0;
  /**
   * 验收脚本用的钩子: 位图数字每真正画出一个伤害数字就调一次 (文字, CSS 颜色, 屏幕上的字号像素, 是否暴击)。
   * 文字接口的画法不调它 (验收脚本直接拦截 fillText, 两边都记会重复计数)。平时是 null, 不花时间。
   * @type {((text: string, color: string, px: number, crit: boolean) => void)|null}
   */
  let onDraw = null;

  /** Canvas 2D 的原画法: strokeText + fillText */
  function drawText(v) {
    const { ctx, S, offX, offY, pw, ph } = v;
    drawnThisFrame = 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      const px = pass ? CRIT_PX : NORMAL_PX;
      ctx.font = `italic 900 ${px}px ${FONT}`;
      ctx.lineWidth = pass ? 7.5 : 5.5;
      ctx.strokeStyle = pass ? '#2b0306' : '#10131c';
      let lastColor = '';
      for (let i = 0; i < MAX_NUMBERS; i++) {
        if (dur[i] === 0 || crit[i] !== pass) continue;
        const sx = x[i] * S + offX, sy = y[i] * S + offY;
        if (sx < -60 || sx > pw + 60 || sy < -30 || sy > ph + 30) continue;
        const f = age[i] / dur[i];
        // 出生时放大弹一下, 末尾缩小并淡出。
        // 缩放量化到 1/8 一档: 字形缓存按 (字体, 缩放) 建, 连续变化的缩放会让每个数字每帧都重新光栅化
        // (实测 300 个数字: 连续缩放 32 ms, 量化后 1.7 ms)。
        let sc = 1;
        if (age[i] < 0.1) sc = 1 + (pass ? 0.5 : 0.375) * (1 - age[i] / 0.1);
        else if (f > 0.7) sc = 1 - (f - 0.7) * 0.42;
        sc = Math.round(sc * 8) / 8;
        ctx.globalAlpha = f > 0.65 ? Math.max(0, (1 - f) / 0.35) : 1;
        const k = S * sc;
        ctx.setTransform(k, 0, 0, k, sx, sy);
        const t = text[i];
        ctx.strokeText(t, 0, 0);
        if (color[i] !== lastColor) {
          lastColor = color[i];
          ctx.fillStyle = lastColor;
        }
        ctx.fillText(t, 0, 0);
        drawnThisFrame++;
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  const x = new Float32Array(MAX_NUMBERS);
  const y = new Float32Array(MAX_NUMBERS);
  const vx = new Float32Array(MAX_NUMBERS);
  const age = new Float32Array(MAX_NUMBERS);
  const dur = new Float32Array(MAX_NUMBERS); // 0 = 空位
  const crit = new Uint8Array(MAX_NUMBERS);
  /** @type {string[]} */
  const text = new Array(MAX_NUMBERS).fill('');
  /** @type {string[]} */
  const color = new Array(MAX_NUMBERS).fill('#ffffff');
  let cursor = 0;
  let count = 0;
  let budget = BURST;
  let total = 0;

  function put(wx, wy, amount, isCrit, element) {
    // 找空位; 没有就覆盖最老的 (游标处)
    let i = -1;
    for (let n = 0; n < MAX_NUMBERS; n++) {
      const j = (cursor + n) % MAX_NUMBERS;
      if (dur[j] === 0) {
        i = j;
        break;
      }
      if (n >= 16) break;
    }
    if (i < 0) {
      // 优先顶掉一个不是暴击的
      i = cursor;
      for (let n = 0; n < 12; n++) {
        const j = (cursor + n) % MAX_NUMBERS;
        if (!crit[j]) {
          i = j;
          break;
        }
      }
    } else count++;
    cursor = (i + 1) % MAX_NUMBERS;
    x[i] = wx + (Math.random() - 0.5) * 30;
    y[i] = wy - 10 + (Math.random() - 0.5) * 20;
    vx[i] = (Math.random() - 0.5) * 36;
    age[i] = 0;
    dur[i] = isCrit ? CRIT_LIFE : NORMAL_LIFE;
    crit[i] = isCrit ? 1 : 0;
    text[i] = String(amount);
    color[i] = isCrit ? CRIT_COLOR : normalColor(element);
    total++;
  }

  return {
    get count() {
      return count;
    },
    get total() {
      return total;
    },
    clear() {
      dur.fill(0);
      count = 0;
      cursor = 0;
      budget = BURST;
    },
    /** @returns {boolean} 是否真的生成了 (限流时丢掉普通伤害, 暴击多放行一些) */
    add(wx, wy, amount, isCrit, element) {
      if (budget < 1 && !(isCrit && budget > -12)) return false;
      budget--;
      put(wx, wy, amount, !!isCrit, element);
      return true;
    },
    update(dt) {
      if (dt <= 0) return;
      budget = Math.min(BURST, budget + RATE * dt);
      let alive = 0;
      for (let i = 0; i < MAX_NUMBERS; i++) {
        if (dur[i] === 0) continue;
        age[i] += dt;
        if (age[i] >= dur[i]) {
          dur[i] = 0;
          continue;
        }
        alive++;
        const f = age[i] / dur[i];
        // 先快后慢地向上飘
        y[i] -= (crit[i] ? 120 : 105) * (1 - f) * (1 - f) * dt + 14 * dt;
        x[i] += vx[i] * (1 - f) * dt;
      }
      count = alive;
    },
    /**
     * 位图数字: 0~9 各预先画成一张带描边的白字贴图 (普通和暴击两套), 画的时候按位贴、用染色上色。
     * WebGL 没有画文字的接口, 只能这样; Canvas 2D 上 mode 为 'text' 时仍用 strokeText / fillText (见 drawText)。
     */
    draw(v) {
      if (!v.ctx.isGL && v.numberMode !== 'atlas') {
        drawText(v);
        return;
      }
      const { ctx, S, offX, offY, pw, ph } = v;
      const sets = glyphs.get('d' + S, () => [buildGlyphs(NORMAL_PX, 5.5, '#10131c', S), buildGlyphs(CRIT_PX, 7.5, '#2b0306', S)]);
      const gl = !!ctx.isGL;
      if (gl) ctx.group = 'numbers';
      drawnThisFrame = 0;
      for (let pass = 0; pass < 2; pass++) {
        const set = sets[pass];
        for (let i = 0; i < MAX_NUMBERS; i++) {
          if (dur[i] === 0 || crit[i] !== pass) continue;
          // 3D 画法: 位置由相机投影给 (v.project 把世界坐标写进 v.pt)
          let sx, sy;
          if (v.project) {
            v.project(x[i], y[i]);
            sx = v.pt[0];
            sy = v.pt[1];
          } else {
            sx = x[i] * S + offX;
            sy = y[i] * S + offY;
          }
          if (sx < -60 || sx > pw + 60 || sy < -30 || sy > ph + 30) continue;
          const f = age[i] / dur[i];
          let sc = 1;
          if (age[i] < 0.1) sc = 1 + (pass ? 0.5 : 0.375) * (1 - age[i] / 0.1);
          else if (f > 0.7) sc = 1 - (f - 0.7) * 0.42;
          if (!gl) sc = Math.round(sc * 8) / 8;
          const t = text[i];
          const n = t.length;
          const adv = set.adv * sc, gw = set.w * sc, gh = set.h * sc;
          let cx = sx - (adv * (n - 1) + gw) / 2;
          const top = sy - gh / 2;
          ctx.globalAlpha = f > 0.65 ? Math.max(0, (1 - f) / 0.35) : 1;
          if (gl) ctx.tint = rgbOf(color[i]);
          if (onDraw) onDraw(t, color[i], (pass ? CRIT_PX : NORMAL_PX) * S * sc, !!pass);
          const imgs = gl ? set.white : set.colored(color[i]);
          for (let k = 0; k < n; k++) {
            const d = t.charCodeAt(k) - 48;
            if (d >= 0 && d <= 9) {
              if (sc === 1) ctx.drawImage(imgs[d], Math.round(cx), Math.round(top));
              else ctx.drawImage(imgs[d], cx, top, gw, gh);
            }
            cx += adv;
          }
          drawnThisFrame++;
        }
      }
      if (gl) ctx.tint = null;
      ctx.globalAlpha = 1;
    },
    /** @param {((text: string, color: string, px: number, crit: boolean) => void)|null} fn */
    setOnDraw(fn) {
      onDraw = typeof fn === 'function' ? fn : null;
    },
    /** 上一帧真正画出来的数字个数 */
    get drawn() {
      return drawnThisFrame;
    },
  };
}
