// 废土地面: 一张可无缝平铺的程序化纹理 (随镜头滚动) + 按世界格子哈希摆放的残骸贴花。
// 纹理和贴花都按当前画布缩放预渲染, 每帧只做 1:1 的整像素 drawImage。
import { TAU, makeSprite, mulberry32, hash2, shade, mix, rgba, spriteCfg, blit } from './util.js';

const TILE_WORLD = 800; // 一张纹理覆盖的世界单位 (近似, 实际取整到像素)。比视野宽, 同一处花纹在一屏里最多出现两次
const CELL = 300; // 贴花格子

/** 在平铺纹理上画东西: 靠近边缘时在对侧再画一遍, 保证无缝 */
function wrapDraw(g, W, x, y, rad, fn) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      const px = x + ox * W;
      const py = y + oy * W;
      if (px + rad < 0 || px - rad > W || py + rad < 0 || py - rad > W) continue;
      g.save();
      g.translate(px, py);
      fn(g);
      g.restore();
    }
  }
}

function buildTile(S, pal) {
  const T = Math.max(64, Math.round(TILE_WORLD * S));
  const W = T / S; // 世界单位
  const c = document.createElement('canvas');
  c.width = c.height = T;
  const g = c.getContext('2d', { alpha: false });
  const rnd = mulberry32(20261212);
  const base = pal.base;
  const detail = pal.detail;
  const dark = shade(base, -0.45);
  const light = mix(detail, '#aab6c8', 0.25);

  g.fillStyle = base;
  g.fillRect(0, 0, T, T);
  g.scale(S, S);

  // 大块的明暗斑
  for (let i = 0; i < 120; i++) {
    const x = rnd() * W, y = rnd() * W, r = 40 + rnd() * 120;
    const lighter = rnd() < 0.5;
    const a = lighter ? 0.1 + rnd() * 0.12 : 0.14 + rnd() * 0.16;
    wrapDraw(g, W, x, y, r, (h) => {
      const gr = h.createRadialGradient(0, 0, 0, 0, 0, r);
      gr.addColorStop(0, rgba(lighter ? detail : dark, a));
      gr.addColorStop(1, rgba(lighter ? detail : dark, 0));
      h.fillStyle = gr;
      h.beginPath();
      h.ellipse(0, 0, r, r * (0.55 + rnd() * 0.45), rnd() * TAU, 0, TAU);
      h.fill();
    });
  }

  // 沙纹: 几组平行的浅色短弧
  g.lineCap = 'round';
  for (let i = 0; i < 24; i++) {
    const x = rnd() * W, y = rnd() * W, rot = rnd() * TAU, n = 3 + ((rnd() * 4) | 0), len = 40 + rnd() * 70;
    wrapDraw(g, W, x, y, 120, (h) => {
      h.rotate(rot);
      h.strokeStyle = rgba(light, 0.085);
      h.lineWidth = 1.6;
      for (let k = 0; k < n; k++) {
        h.beginPath();
        h.moveTo(-len / 2, k * 7);
        h.quadraticCurveTo(0, k * 7 - 6, len / 2, k * 7 + 1);
        h.stroke();
      }
    });
  }

  // 细裂纹 (显眼的大裂纹放在贴花里, 平铺纹理里只放不抢眼的)
  for (let i = 0; i < 22; i++) {
    const x = rnd() * W, y = rnd() * W;
    const seed = (rnd() * 1e9) | 0;
    wrapDraw(g, W, x, y, 150, (h) => {
      h.globalAlpha = 0.5 + (seed % 5) * 0.1;
      drawCrack(h, mulberry32(seed), 34 + (seed % 60), dark);
    });
  }

  // 沙石颗粒
  for (let i = 0; i < 6500; i++) {
    const x = rnd() * W, y = rnd() * W, s = 0.8 + rnd() * 1.6;
    g.fillStyle = rnd() < 0.55 ? rgba(light, 0.18 + rnd() * 0.3) : rgba(dark, 0.25 + rnd() * 0.35);
    g.fillRect(x, y, s, s);
  }

  // 小石块
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W, y = rnd() * W, r = 2.2 + rnd() * 4.6;
    const seed = (rnd() * 1e9) | 0;
    wrapDraw(g, W, x, y, r + 4, (h) => drawRock(h, mulberry32(seed), r, mix(detail, '#7f8da1', 0.35), dark));
  }

  // 像素级的细噪点, 去掉"塑料感"
  g.setTransform(1, 0, 0, 1, 0, 0);
  const img = g.getImageData(0, 0, T, T);
  const d = img.data;
  const nr = mulberry32(77);
  for (let i = 0; i < d.length; i += 4) {
    const n = (nr() - 0.5) * 11;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return { img: c, T };
}

function drawCrack(g, rnd, len, color) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const branch = (x, y, a, l, w, depth) => {
    const pts = [[x, y]];
    let n = Math.max(3, (l / 12) | 0);
    for (let i = 0; i < n; i++) {
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * (l / n);
      y += Math.sin(a) * (l / n);
      pts.push([x, y]);
      if (depth < 2 && rnd() < 0.3) branch(x, y, a + (rnd() < 0.5 ? 0.9 : -0.9), l * 0.5, w * 0.7, depth + 1);
    }
    g.strokeStyle = 'rgba(255,255,255,0.045)';
    g.lineWidth = w + 1.4;
    g.beginPath();
    g.moveTo(pts[0][0] + 0.8, pts[0][1] + 1);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] + 0.8, pts[i][1] + 1);
    g.stroke();
    g.strokeStyle = rgba(color, 0.8);
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  };
  const arms = 2 + ((rnd() * 2) | 0);
  const a0 = rnd() * TAU;
  for (let i = 0; i < arms; i++) branch(0, 0, a0 + (i * TAU) / arms + (rnd() - 0.5), len * (0.6 + rnd() * 0.5), 1.4 + rnd() * 1.2, 0);
}

function drawRock(g, rnd, r, color, dark) {
  const n = 5 + ((rnd() * 3) | 0);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd() * 0.5;
    const rr = r * (0.7 + rnd() * 0.4);
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.85]);
  }
  const path = (ox, oy) => {
    g.beginPath();
    g.moveTo(pts[0][0] + ox, pts[0][1] + oy);
    for (let i = 1; i < n; i++) g.lineTo(pts[i][0] + ox, pts[i][1] + oy);
    g.closePath();
  };
  g.fillStyle = rgba(dark, 0.55);
  path(1.4, 2);
  g.fill();
  g.fillStyle = color;
  path(0, 0);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.13)';
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  g.lineTo(pts[n - 1][0], pts[n - 1][1]);
  g.lineTo(pts[n - 2][0], pts[n - 2][1]);
  g.lineTo(0, 0);
  g.closePath();
  g.fill();
}

// ---------------------------------------------------------------- 贴花 (残骸)

/** 每个贴花: [宽, 高, draw(g, rnd, pal)] (世界单位, 原点在中心)。颜色压得很暗, 只当背景。 */
const DECALS = [
  // 大裂纹
  [300, 300, (g, rnd, p) => drawCrack(g, rnd, 120, shade(p.base, -0.55))],
  // 碎石堆
  [130, 110, (g, rnd, p) => {
    for (let i = 0; i < 9; i++) {
      g.save();
      g.translate((rnd() - 0.5) * 80, (rnd() - 0.5) * 60);
      drawRock(g, rnd, 6 + rnd() * 12, mix(p.detail, '#8793a6', 0.3 + rnd() * 0.2), shade(p.base, -0.5));
      g.restore();
    }
  }],
  // 废弃的车壳
  [170, 120, (g, rnd, p) => {
    g.rotate((rnd() - 0.5) * 1.6);
    const body = mix(p.detail, '#6d5a4a', 0.45);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    rr(g, -52, -24, 110, 56, 12);
    g.fill();
    g.fillStyle = shade(p.base, -0.6);
    for (const [wx, wy] of [[-36, -30], [30, -30], [-36, 24]]) g.fillRect(wx, wy, 20, 7);
    g.fillStyle = body;
    rr(g, -56, -27, 110, 54, 13);
    g.fill();
    g.strokeStyle = shade(body, -0.45);
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = shade(p.base, -0.5);
    rr(g, -22, -20, 44, 40, 6);
    g.fill();
    g.fillStyle = rgba('#9fb4c8', 0.16);
    g.fillRect(8, -18, 10, 36);
    g.fillRect(-20, -18, 8, 36);
    // 锈斑和弹孔
    for (let i = 0; i < 8; i++) {
      g.fillStyle = rgba(i % 2 ? '#7a4a2c' : '#1a1410', 0.35 + rnd() * 0.3);
      g.beginPath();
      g.arc((rnd() - 0.5) * 96, (rnd() - 0.5) * 44, 1.5 + rnd() * 4, 0, TAU);
      g.fill();
    }
    g.strokeStyle = shade(body, -0.5);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(26, -27);
    g.lineTo(26, 27);
    g.moveTo(-30, -27);
    g.lineTo(-30, 27);
    g.stroke();
  }],
  // 旧轮胎 + 油渍
  [110, 100, (g, rnd, p) => {
    g.fillStyle = 'rgba(8,10,14,0.38)';
    g.beginPath();
    g.ellipse(8, 6, 36, 24, rnd() * 3, 0, TAU);
    g.fill();
    for (let i = 0; i < 2; i++) {
      const x = -18 + i * 30 + rnd() * 6, y = (rnd() - 0.5) * 30;
      g.strokeStyle = '#14171c';
      g.lineWidth = 8;
      g.beginPath();
      g.arc(x, y, 13, 0, TAU);
      g.stroke();
      g.strokeStyle = rgba('#5a6676', 0.5);
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(x, y, 17, 0, TAU);
      g.stroke();
      g.beginPath();
      g.arc(x, y, 9, 0, TAU);
      g.stroke();
    }
  }],
  // 倒下的油桶和一滩毒液
  [120, 100, (g, rnd, p) => {
    g.fillStyle = rgba('#5fae4c', 0.2);
    g.beginPath();
    g.ellipse(14, 10, 38, 22, 0.4, 0, TAU);
    g.fill();
    g.fillStyle = rgba('#8be04a', 0.14);
    g.beginPath();
    g.ellipse(20, 12, 20, 11, 0.4, 0, TAU);
    g.fill();
    g.rotate(-0.5 + rnd());
    g.fillStyle = 'rgba(0,0,0,0.3)';
    rr(g, -24, -9, 44, 26, 5);
    g.fill();
    g.fillStyle = mix(p.detail, '#7c6a3c', 0.5);
    rr(g, -26, -13, 44, 26, 5);
    g.fill();
    g.strokeStyle = shade(p.base, -0.55);
    g.lineWidth = 1.8;
    g.stroke();
    g.beginPath();
    g.moveTo(-12, -13);
    g.lineTo(-12, 13);
    g.moveTo(4, -13);
    g.lineTo(4, 13);
    g.stroke();
  }],
  // 白骨
  [100, 90, (g, rnd, p) => {
    const bone = mix(p.detail, '#c9cfd6', 0.55);
    g.strokeStyle = bone;
    g.lineCap = 'round';
    g.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      const x = (rnd() - 0.5) * 60, y = (rnd() - 0.5) * 50, a = rnd() * TAU, l = 8 + rnd() * 10;
      g.beginPath();
      g.moveTo(x - Math.cos(a) * l, y - Math.sin(a) * l);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    g.fillStyle = bone;
    g.beginPath();
    g.arc(4, -2, 9, 0, TAU);
    g.fill();
    g.fillRect(-1, 3, 10, 7);
    g.fillStyle = shade(p.base, -0.5);
    g.beginPath();
    g.arc(1, -2, 2.6, 0, TAU);
    g.arc(8, -2, 2.6, 0, TAU);
    g.fill();
  }],
  // 弹坑
  [170, 150, (g, rnd, p) => {
    const r = 38 + rnd() * 22;
    const gr = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.25);
    gr.addColorStop(0, rgba(shade(p.base, -0.6), 0.85));
    gr.addColorStop(0.7, rgba(shade(p.base, -0.4), 0.55));
    gr.addColorStop(0.84, rgba(mix(p.detail, '#9aa7b8', 0.3), 0.4));
    gr.addColorStop(1, rgba(p.detail, 0));
    g.fillStyle = gr;
    g.beginPath();
    g.ellipse(0, 0, r * 1.25, r * 1.05, 0, 0, TAU);
    g.fill();
    for (let i = 0; i < 7; i++) {
      const a = rnd() * TAU;
      g.save();
      g.translate(Math.cos(a) * r * 1.1, Math.sin(a) * r * 0.95);
      drawRock(g, rnd, 3 + rnd() * 5, mix(p.detail, '#8793a6', 0.3), shade(p.base, -0.5));
      g.restore();
    }
  }],
  // 枯树 (俯视的枝杈)
  [150, 150, (g, rnd, p) => {
    g.strokeStyle = shade(p.base, -0.62);
    g.lineCap = 'round';
    const twig = (x, y, a, l, w) => {
      const x2 = x + Math.cos(a) * l, y2 = y + Math.sin(a) * l;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x2, y2);
      g.stroke();
      if (l > 12) {
        twig(x2, y2, a + 0.4 + rnd() * 0.5, l * 0.62, w * 0.7);
        twig(x2, y2, a - 0.4 - rnd() * 0.5, l * 0.62, w * 0.7);
      }
    };
    for (let i = 0; i < 5; i++) twig(0, 0, (i / 5) * TAU + rnd(), 24 + rnd() * 10, 4);
    g.fillStyle = shade(p.base, -0.62);
    g.beginPath();
    g.arc(0, 0, 6, 0, TAU);
    g.fill();
  }],
  // 断裂的路面标线
  [220, 60, (g, rnd, p) => {
    g.rotate((rnd() - 0.5) * 0.5);
    for (let i = 0; i < 3; i++) {
      g.fillStyle = rgba('#c9c3a6', 0.12 + rnd() * 0.1);
      g.fillRect(-100 + i * 72, -5 + (rnd() - 0.5) * 4, 44 + rnd() * 10, 9);
    }
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 26; i++) {
      g.beginPath();
      g.arc((rnd() - 0.5) * 200, (rnd() - 0.5) * 16, 1 + rnd() * 3.5, 0, TAU);
      g.fill();
    }
  }],
  // 铁板和钢筋
  [130, 110, (g, rnd, p) => {
    for (let i = 0; i < 3; i++) {
      g.save();
      g.translate((rnd() - 0.5) * 60, (rnd() - 0.5) * 50);
      g.rotate(rnd() * TAU);
      const w = 24 + rnd() * 26, h = 14 + rnd() * 14;
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(-w / 2 + 2, -h / 2 + 3, w, h);
      g.fillStyle = mix(p.detail, i % 2 ? '#6b7686' : '#6d5446', 0.4);
      g.fillRect(-w / 2, -h / 2, w, h);
      g.strokeStyle = shade(p.base, -0.5);
      g.lineWidth = 1.4;
      g.strokeRect(-w / 2, -h / 2, w, h);
      g.fillStyle = shade(p.base, -0.5);
      g.fillRect(-w / 2 + 3, -h / 2 + 3, 2, 2);
      g.fillRect(w / 2 - 5, h / 2 - 5, 2, 2);
      g.restore();
    }
  }],
];

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function createGround() {
  let pal = { base: '#2b3542', detail: '#39465a' };
  let tile = null;
  let tileKey = '';
  /** @type {Map<string, any>} */
  const decalCache = new Map();
  let decalEpoch = -1;

  function decalSprite(type, variant) {
    if (decalEpoch !== spriteCfg.epoch) {
      decalCache.clear();
      decalEpoch = spriteCfg.epoch;
    }
    const k = type + '|' + variant;
    let s = decalCache.get(k);
    if (!s) {
      const [w, h, fn] = DECALS[type];
      const rnd = mulberry32(1000 + type * 31 + variant * 7);
      s = makeSprite(w, h, (g) => {
        g.globalAlpha = 0.9;
        fn(g, rnd, pal);
      });
      decalCache.set(k, s);
    }
    return s;
  }

  return {
    /** @param {{base?: string, detail?: string}} [p] 来自 STAGES[i].ground */
    setPalette(p) {
      const next = { base: (p && p.base) || '#2b3542', detail: (p && p.detail) || '#39465a' };
      if (next.base !== pal.base || next.detail !== pal.detail) {
        pal = next;
        tileKey = '';
        decalCache.clear();
      }
    },
    get base() {
      return pal.base;
    },
    /**
     * @param {CanvasRenderingContext2D} ctx 处于设备像素坐标 (单位矩阵)
     * @param {number} S 世界 → 像素的缩放
     * @param {number} offX 世界原点在画布上的像素 x (整数)
     * @param {number} offY
     */
    draw(ctx, S, offX, offY, pw, ph) {
      const key = S + '|' + pal.base + '|' + pal.detail;
      if (key !== tileKey) {
        tile = buildTile(S, pal);
        tileKey = key;
      }
      const T = tile.T;
      const x0 = (((offX % T) + T) % T) - T;
      const y0 = (((offY % T) + T) % T) - T;
      for (let x = x0; x < pw; x += T) {
        for (let y = y0; y < ph; y += T) ctx.drawImage(tile.img, x, y);
      }
      // 贴花: 只看视野内的格子
      const wx0 = -offX / S, wy0 = -offY / S;
      const cx0 = Math.floor((wx0 - 160) / CELL), cx1 = Math.floor((wx0 + pw / S + 160) / CELL);
      const cy0 = Math.floor((wy0 - 160) / CELL), cy1 = Math.floor((wy0 + ph / S + 160) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const h = hash2(cx, cy);
          if (h % 100 >= 46) continue;
          const type = (h >>> 8) % DECALS.length;
          const variant = (h >>> 16) % 3;
          const wx = cx * CELL + ((h >>> 4) % 200) + 50;
          const wy = cy * CELL + ((h >>> 12) % 200) + 50;
          blit(ctx, decalSprite(type, variant), wx * S + offX, wy * S + offY);
        }
      }
    },
  };
}
