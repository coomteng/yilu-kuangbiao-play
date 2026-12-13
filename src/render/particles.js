// 粒子: 一个定长的对象池 (结构体数组), 三种画法:
//   SQUARE 实心小方块 (击杀碎屑)        — 普通混合
//   SMOKE  灰色烟团 (导弹尾烟、爆炸余烟) — 普通混合
//   GLOW   发光小球 (火星、幽魂、冰屑…)  — 叠加混合 'lighter'
// 贴图都是按当前缩放预渲染的精灵, 每个粒子一次整像素 drawImage。
import { makeSprite, SpriteCache, rgba, parseColor, blit, gblit, glowScale, TAU } from './util.js';

export const P_SQUARE = 0;
export const P_SMOKE = 1;
export const P_GLOW = 2;

const CAP = 900;
const GLOW_SIZES = [4, 6, 9, 13, 19, 27, 38];
const SMOKE_SIZES = [6, 9, 13, 19, 27];

function nearestIdx(sizes, s) {
  let best = 0;
  for (let i = 1; i < sizes.length; i++) {
    if (Math.abs(sizes[i] - s) < Math.abs(sizes[best] - s)) best = i;
  }
  return best;
}

export function createParticles() {
  const kind = new Uint8Array(CAP);
  const x = new Float32Array(CAP);
  const y = new Float32Array(CAP);
  const vx = new Float32Array(CAP);
  const vy = new Float32Array(CAP);
  const life = new Float32Array(CAP);
  const maxLife = new Float32Array(CAP);
  const size0 = new Float32Array(CAP);
  const size1 = new Float32Array(CAP);
  const drag = new Float32Array(CAP);
  const color = new Uint16Array(CAP);
  let count = 0;
  let cursor = 0;

  /** @type {string[]} */
  const colors = [];
  /** @type {Map<string, number>} */
  const colorIdx = new Map();
  const sprites = new SpriteCache();

  function colorId(c) {
    let i = colorIdx.get(c);
    if (i === undefined) {
      i = colors.length;
      colors.push(c);
      colorIdx.set(c, i);
    }
    return i;
  }

  /** 小火星 (半径 < 12) 按全分辨率直接画在主画布上; 大的光球按半分辨率画进发光层 */
  const BIG_FROM = 3; // GLOW_SIZES 的下标
  function glowSprite(ci, si) {
    return sprites.get('g' + ci + '|' + si, () => {
      const r = GLOW_SIZES[si];
      const c = colors[ci];
      const [cr, cg, cb] = parseColor(c);
      const hot = `rgba(${Math.min(255, cr + 110)},${Math.min(255, cg + 110)},${Math.min(255, cb + 110)},1)`;
      return makeSprite(r * 2 + 2, r * 2 + 2, (g) => {
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
        gr.addColorStop(0, hot);
        gr.addColorStop(0.28, rgba(c, 0.85));
        gr.addColorStop(0.6, rgba(c, 0.3));
        gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, r, 0, TAU);
        g.fill();
      }, si >= BIG_FROM ? glowScale() : undefined);
    });
  }

  function smokeSprite(ci, si) {
    return sprites.get('s' + ci + '|' + si, () => {
      const r = SMOKE_SIZES[si];
      const c = colors[ci];
      return makeSprite(r * 2 + 2, r * 2 + 2, (g) => {
        const gr = g.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r);
        gr.addColorStop(0, rgba(c, 0.75));
        gr.addColorStop(0.65, rgba(c, 0.45));
        gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, r, 0, TAU);
        g.fill();
      });
    });
  }

  return {
    get count() {
      return count;
    },
    clear() {
      count = 0;
      cursor = 0;
      life.fill(0);
    },
    /**
     * @param {number} k P_SQUARE | P_SMOKE | P_GLOW
     * @param {number} s0 初始半径 (世界单位)   @param {number} s1 结束时的半径
     * @param {string} c CSS 颜色              @param {number} dr 每秒速度衰减系数 (0 = 不减速)
     */
    spawn(k, px, py, pvx, pvy, lf, s0, s1, c, dr = 0) {
      // 找一个空位; 池满时覆盖游标处最老的
      let i = -1;
      for (let n = 0; n < 24; n++) {
        const j = (cursor + n) % CAP;
        if (life[j] <= 0) {
          i = j;
          break;
        }
      }
      if (i < 0) i = cursor;
      else count++;
      cursor = (i + 1) % CAP;
      kind[i] = k;
      x[i] = px;
      y[i] = py;
      vx[i] = pvx;
      vy[i] = pvy;
      life[i] = lf;
      maxLife[i] = lf;
      size0[i] = s0;
      size1[i] = s1;
      drag[i] = dr;
      color[i] = colorId(c);
    },
    update(dt) {
      if (dt <= 0) return;
      let alive = 0;
      for (let i = 0; i < CAP; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) continue;
        alive++;
        x[i] += vx[i] * dt;
        y[i] += vy[i] * dt;
        const d = drag[i];
        if (d > 0) {
          const k = Math.max(0, 1 - d * dt);
          vx[i] *= k;
          vy[i] *= k;
        }
      }
      count = alive;
    },
    /** 普通混合的那一层 (方块、烟) */
    drawNormal(v) {
      const { ctx, S, offX, offY, pw, ph } = v;
      let lastColor = -1;
      for (let i = 0; i < CAP; i++) {
        if (life[i] <= 0) continue;
        const k = kind[i];
        if (k === P_GLOW) continue;
        const sx = x[i] * S + offX, sy = y[i] * S + offY;
        if (sx < -40 || sx > pw + 40 || sy < -40 || sy > ph + 40) continue;
        const f = life[i] / maxLife[i];
        const sz = size1[i] + (size0[i] - size1[i]) * f;
        if (k === P_SQUARE) {
          if (color[i] !== lastColor) {
            lastColor = color[i];
            ctx.fillStyle = colors[lastColor];
          }
          const p = Math.max(1, Math.round(sz * 2 * S));
          ctx.fillRect(Math.round(sx - p / 2), Math.round(sy - p / 2), p, p);
        } else {
          ctx.globalAlpha = f < 0.6 ? f / 0.6 : 1;
          blit(ctx, smokeSprite(color[i], nearestIdx(SMOKE_SIZES, sz)), sx, sy);
        }
      }
      ctx.globalAlpha = 1;
    },
    /** 叠加混合的那一层 (调用者已经把主画布的 globalCompositeOperation 设成 'lighter'; v.g 是发光层) */
    drawAdd(v) {
      const { ctx, S, offX, offY, pw, ph } = v;
      const gv = v.g;
      for (let i = 0; i < CAP; i++) {
        if (life[i] <= 0 || kind[i] !== P_GLOW) continue;
        const sx = x[i] * S + offX, sy = y[i] * S + offY;
        if (sx < -50 || sx > pw + 50 || sy < -50 || sy > ph + 50) continue;
        const f = life[i] / maxLife[i];
        const sz = size1[i] + (size0[i] - size1[i]) * f;
        const si = nearestIdx(GLOW_SIZES, sz);
        const a = f < 0.5 ? f * 2 : 1;
        if (si >= BIG_FROM) {
          gv.ctx.globalAlpha = a;
          gblit(gv, glowSprite(color[i], si), x[i], y[i]);
        } else {
          ctx.globalAlpha = a;
          blit(ctx, glowSprite(color[i], si), sx, sy);
        }
      }
      ctx.globalAlpha = 1;
      gv.ctx.globalAlpha = 1;
    },
  };
}
