// 伤害数字: 对象池, 同屏上限 300。普通 = 白色 (略带元素色), 暴击 = 更大的红色; 都带深色描边, 向上飘并淡出。
// 直接用 strokeText + fillText 画 (实测 300 个约 1.7 ms, 比贴图集快), 每帧只切两次字体, 缩放只取几个固定档位。
import { FONT, mix, elementColor } from './util.js';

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

export function createNumbers() {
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
    draw(v) {
      const { ctx, S, offX, offY, pw, ph } = v;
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
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
    },
  };
}
