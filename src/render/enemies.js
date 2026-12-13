// 怪的画法。每种怪按 ENEMY_TYPES[type] 的 shape / color / accent / r 预渲染成精灵 (朝左/朝右 × 两帧呼吸动画),
// 受击闪白、冻结、减速各有一套着色过的精灵; 感电 / 中毒 / 灼烧是头顶的小标记; 精英有金色光环, Boss 有红色光环。
// 每帧: 视野裁剪 → 按 y 排序 → 每只怪 1~3 次整像素 drawImage。
import { TAU, makeSprite, tintSprite, SpriteCache, shade, mix, rgba, blit, glowSprite } from './util.js';

const FALLBACK_DEF = { name: '?', r: 14, color: '#4f8fe0', accent: '#2b5aa6', shape: 'round' };

// ---------------------------------------------------------------- 小零件

function eye(g, x, y, rx, ry, look, opts = {}) {
  g.fillStyle = opts.sclera || '#ffffff';
  g.beginPath();
  g.ellipse(x, y, rx, ry, opts.tilt || 0, 0, TAU);
  g.fill();
  g.lineWidth = Math.max(0.8, rx * 0.22);
  g.strokeStyle = opts.line || '#0e1626';
  g.stroke();
  const pr = opts.pupil || rx * 0.5;
  g.fillStyle = opts.pupilColor || '#0b1020';
  g.beginPath();
  g.arc(x + look * rx * 0.38, y + ry * 0.12, pr, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.beginPath();
  g.arc(x + look * rx * 0.38 - pr * 0.35, y + ry * 0.12 - pr * 0.4, pr * 0.32, 0, TAU);
  g.fill();
}

function brow(g, x, y, len, slant, w, color) {
  g.strokeStyle = color;
  g.lineWidth = w;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - len / 2, y - slant);
  g.lineTo(x + len / 2, y + slant);
  g.stroke();
}

function shadow(g, r, wide = 1) {
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.ellipse(0, r * 0.88, r * 0.98 * wide, r * 0.36, 0, 0, TAU);
  g.fill();
}

function bodyGrad(g, r, color, accent) {
  const gr = g.createLinearGradient(0, -r, 0, r);
  gr.addColorStop(0, shade(color, 0.28));
  gr.addColorStop(0.5, color);
  gr.addColorStop(1, mix(color, accent, 0.75));
  return gr;
}

function outline(g, r, accent) {
  g.lineWidth = Math.max(1.4, r * 0.13);
  g.lineJoin = 'round';
  g.strokeStyle = shade(accent, -0.5);
  g.stroke();
}

function gloss(g, r) {
  g.fillStyle = 'rgba(255,255,255,0.2)';
  g.beginPath();
  g.ellipse(-r * 0.36, -r * 0.5, r * 0.34, r * 0.2, -0.5, 0, TAU);
  g.fill();
}

function fangMouth(g, y, w, h, teeth, dark = '#3a0d16') {
  g.fillStyle = dark;
  g.beginPath();
  g.moveTo(-w / 2, y);
  g.quadraticCurveTo(0, y + h * 1.7, w / 2, y);
  g.quadraticCurveTo(0, y + h * 0.35, -w / 2, y);
  g.fill();
  g.fillStyle = '#f4f1e4';
  const step = w / teeth;
  for (let i = 0; i < teeth; i++) {
    const x = -w / 2 + step * (i + 0.5);
    const yy = y + (1 - Math.abs((i + 0.5) / teeth - 0.5) * 2) * h * 0.32;
    g.beginPath();
    g.moveTo(x - step * 0.36, yy);
    g.lineTo(x, yy + h * 0.55);
    g.lineTo(x + step * 0.36, yy);
    g.fill();
  }
}

// ---------------------------------------------------------------- 各种外形 (原点 = 怪的中心, r = 半径, look = ±1 看向哪边)

function drawRound(g, r, d, look) {
  const { color, accent } = d;
  shadow(g, r);
  // 脚
  g.fillStyle = mix(color, accent, 0.8);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(s * r * 0.44, r * 0.86, r * 0.3, r * 0.2, 0, 0, TAU);
    g.fill();
    outline(g, r * 0.7, accent);
  }
  // 举着的手
  for (const s of [-1, 1]) {
    g.fillStyle = mix(color, accent, 0.35);
    g.beginPath();
    g.ellipse(s * r * 0.98, -r * 0.05 - (s === look ? r * 0.18 : 0), r * 0.3, r * 0.36, s * 0.5, 0, TAU);
    g.fill();
    outline(g, r * 0.8, accent);
  }
  // 头顶的乱毛
  g.fillStyle = mix(color, accent, 0.6);
  g.beginPath();
  g.moveTo(-r * 0.4, -r * 0.82);
  g.lineTo(-r * 0.28, -r * 1.28);
  g.lineTo(-r * 0.08, -r * 0.95);
  g.lineTo(r * 0.06, -r * 1.36);
  g.lineTo(r * 0.24, -r * 0.94);
  g.lineTo(r * 0.44, -r * 1.2);
  g.lineTo(r * 0.5, -r * 0.78);
  g.closePath();
  g.fill();
  outline(g, r * 0.7, accent);
  // 身体
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.ellipse(0, 0, r, r * 1.02, 0, 0, TAU);
  g.fill();
  outline(g, r, accent);
  gloss(g, r);
  // 肚皮上的缝线
  g.strokeStyle = rgba(shade(accent, -0.3), 0.55);
  g.lineWidth = Math.max(0.8, r * 0.06);
  g.beginPath();
  g.moveTo(r * 0.3, r * 0.52);
  g.lineTo(r * 0.62, r * 0.3);
  g.stroke();
  // 脸
  eye(g, -r * 0.36 + look * r * 0.06, -r * 0.2, r * 0.27, r * 0.31, look);
  eye(g, r * 0.36 + look * r * 0.06, -r * 0.2, r * 0.27, r * 0.31, look);
  const bc = shade(accent, -0.5);
  brow(g, -r * 0.38 + look * r * 0.06, -r * 0.56, r * 0.5, r * 0.12, r * 0.13, bc);
  brow(g, r * 0.38 + look * r * 0.06, -r * 0.56, r * 0.5, -r * 0.12, r * 0.13, bc);
  fangMouth(g, r * 0.3, r * 0.92, r * 0.32, 4);
}

function drawSpiky(g, r, d, look) {
  const { color, accent } = d;
  shadow(g, r, 0.9);
  // 速度线
  g.strokeStyle = rgba(shade(color, 0.4), 0.55);
  g.lineWidth = Math.max(1, r * 0.1);
  g.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    g.beginPath();
    g.moveTo(-look * r * (1.15 + i * 0.12), -r * 0.35 + i * r * 0.4);
    g.lineTo(-look * r * (1.7 + (i % 2) * 0.25), -r * 0.35 + i * r * 0.4);
    g.stroke();
  }
  g.save();
  g.rotate(look * 0.2);
  // 背刺
  g.fillStyle = mix(color, accent, 0.7);
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a0 = -Math.PI * 0.5 - look * (0.15 + i * 0.42);
    const a1 = a0 - look * 0.21;
    const a2 = a0 - look * 0.42;
    g.moveTo(Math.cos(a0) * r * 0.9, Math.sin(a0) * r * 0.9);
    g.lineTo(Math.cos(a1) * r * 1.55, Math.sin(a1) * r * 1.55);
    g.lineTo(Math.cos(a2) * r * 0.9, Math.sin(a2) * r * 0.9);
  }
  g.fill();
  outline(g, r * 0.7, accent);
  // 爪子
  for (const s of [-1, 1]) {
    g.fillStyle = mix(color, accent, 0.5);
    g.beginPath();
    g.ellipse(look * r * 0.75, s * r * 0.55 + r * 0.25, r * 0.36, r * 0.2, look * s * 0.4, 0, TAU);
    g.fill();
    outline(g, r * 0.7, accent);
  }
  // 身体 (前倾的水滴形)
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.ellipse(0, 0, r * 1.02, r * 0.92, 0, 0, TAU);
  g.fill();
  outline(g, r, accent);
  gloss(g, r);
  // 脸: 细长的黄眼
  const ex = look * r * 0.22;
  eye(g, ex - r * 0.3, -r * 0.16, r * 0.26, r * 0.19, look, { sclera: '#ffe066', tilt: 0.35, pupil: r * 0.08 });
  eye(g, ex + r * 0.3, -r * 0.16, r * 0.26, r * 0.19, look, { sclera: '#ffe066', tilt: -0.35, pupil: r * 0.08 });
  g.fillStyle = '#2a0a12';
  g.beginPath();
  g.moveTo(ex - r * 0.42, r * 0.3);
  g.quadraticCurveTo(ex, r * 0.72, ex + r * 0.42, r * 0.3);
  g.quadraticCurveTo(ex, r * 0.44, ex - r * 0.42, r * 0.3);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(ex - r * 0.26, r * 0.36);
  g.lineTo(ex - r * 0.18, r * 0.52);
  g.lineTo(ex - r * 0.1, r * 0.4);
  g.moveTo(ex + r * 0.26, r * 0.36);
  g.lineTo(ex + r * 0.18, r * 0.52);
  g.lineTo(ex + r * 0.1, r * 0.4);
  g.fill();
  g.restore();
}

function drawBig(g, r, d, look) {
  const { color, accent } = d;
  shadow(g, r, 1.15);
  // 拳头
  for (const s of [-1, 1]) {
    g.fillStyle = mix(color, accent, 0.3);
    g.beginPath();
    g.ellipse(s * r * 1.08, r * 0.28, r * 0.4, r * 0.46, 0, 0, TAU);
    g.fill();
    outline(g, r * 0.8, accent);
    g.strokeStyle = rgba(shade(accent, -0.4), 0.6);
    g.lineWidth = Math.max(1, r * 0.05);
    g.beginPath();
    g.moveTo(s * r * 0.9, r * 0.5);
    g.lineTo(s * r * 1.26, r * 0.5);
    g.stroke();
  }
  // 躯干: 宽肩
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.moveTo(-r * 0.62, -r * 0.98);
  g.quadraticCurveTo(0, -r * 1.22, r * 0.62, -r * 0.98);
  g.quadraticCurveTo(r * 1.2, -r * 0.7, r * 1.06, r * 0.1);
  g.quadraticCurveTo(r * 0.98, r * 0.98, 0, r * 1.02);
  g.quadraticCurveTo(-r * 0.98, r * 0.98, -r * 1.06, r * 0.1);
  g.quadraticCurveTo(-r * 1.2, -r * 0.7, -r * 0.62, -r * 0.98);
  g.closePath();
  g.fill();
  outline(g, r, accent);
  gloss(g, r);
  // 腰带和铆钉
  g.fillStyle = shade(accent, -0.35);
  g.fillRect(-r * 0.86, r * 0.48, r * 1.72, r * 0.2);
  g.fillStyle = '#c9b46a';
  g.fillRect(-r * 0.14, r * 0.44, r * 0.28, r * 0.28);
  // 伤疤
  g.strokeStyle = rgba(shade(accent, -0.5), 0.8);
  g.lineWidth = Math.max(1, r * 0.06);
  g.beginPath();
  g.moveTo(r * 0.3, -r * 0.92);
  g.lineTo(r * 0.62, -r * 0.5);
  for (let i = 0; i < 3; i++) {
    g.moveTo(r * (0.3 + i * 0.1), -r * (0.8 - i * 0.13));
    g.lineTo(r * (0.44 + i * 0.1), -r * (0.9 - i * 0.13));
  }
  g.stroke();
  // 脸: 小眼睛 + 下颚獠牙
  const ex = look * r * 0.08;
  eye(g, ex - r * 0.3, -r * 0.34, r * 0.17, r * 0.15, look, { sclera: '#ffd9d0', pupil: r * 0.07 });
  eye(g, ex + r * 0.3, -r * 0.34, r * 0.2, r * 0.18, look, { sclera: '#ffd9d0', pupil: r * 0.08 });
  const bc = shade(accent, -0.55);
  brow(g, ex - r * 0.3, -r * 0.56, r * 0.46, r * 0.11, r * 0.11, bc);
  brow(g, ex + r * 0.3, -r * 0.58, r * 0.5, -r * 0.11, r * 0.11, bc);
  g.fillStyle = '#2a0a12';
  g.beginPath();
  g.ellipse(ex, r * 0.08, r * 0.46, r * 0.17, 0, 0, TAU);
  g.fill();
  g.fillStyle = '#f4f1e4';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(ex + s * r * 0.36, r * 0.16);
    g.lineTo(ex + s * r * 0.28, -r * 0.14);
    g.lineTo(ex + s * r * 0.16, r * 0.16);
    g.fill();
  }
}

function drawBlob(g, r, d, look) {
  const { color, accent } = d;
  shadow(g, r, 1.05);
  // 眼柄
  for (const s of [-1, 1]) {
    g.strokeStyle = mix(color, accent, 0.5);
    g.lineWidth = r * 0.2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(s * r * 0.36, -r * 0.6);
    g.quadraticCurveTo(s * r * 0.5, -r * 1.0, s * r * 0.56 + look * r * 0.08, -r * 1.14);
    g.stroke();
  }
  // 粘液身体: 底边是波浪
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.moveTo(-r * 1.02, r * 0.3);
  g.bezierCurveTo(-r * 1.1, -r * 0.9, r * 1.1, -r * 0.9, r * 1.02, r * 0.3);
  g.quadraticCurveTo(r * 1.04, r * 0.96, r * 0.7, r * 0.82);
  g.quadraticCurveTo(r * 0.5, r * 1.14, r * 0.28, r * 0.84);
  g.quadraticCurveTo(0, r * 1.2, -r * 0.3, r * 0.84);
  g.quadraticCurveTo(-r * 0.52, r * 1.1, -r * 0.72, r * 0.82);
  g.quadraticCurveTo(-r * 1.04, r * 0.96, -r * 1.02, r * 0.3);
  g.closePath();
  g.fill();
  outline(g, r, accent);
  gloss(g, r);
  // 眼球
  for (const s of [-1, 1]) eye(g, s * r * 0.56 + look * r * 0.08, -r * 1.14, r * 0.25, r * 0.25, look, { sclera: '#f6ffd0' });
  // 大嘴 (里面是亮绿色的酸液)
  g.fillStyle = '#10261f';
  g.beginPath();
  g.ellipse(look * r * 0.12, r * 0.08, r * 0.46, r * 0.42, 0, 0, TAU);
  g.fill();
  g.lineWidth = Math.max(1, r * 0.1);
  g.strokeStyle = shade(accent, -0.4);
  g.stroke();
  g.fillStyle = '#b6f04a';
  g.beginPath();
  g.ellipse(look * r * 0.12, r * 0.2, r * 0.3, r * 0.2, 0, 0, TAU);
  g.fill();
  g.fillStyle = '#e8ffb0';
  g.beginPath();
  g.arc(look * r * 0.12 - r * 0.1, r * 0.16, r * 0.07, 0, TAU);
  g.fill();
  // 脓包
  g.fillStyle = rgba('#d8ff9a', 0.7);
  for (const [x, y, s] of [[-0.62, -0.1, 0.1], [0.66, 0.3, 0.08], [-0.4, 0.5, 0.07], [0.5, -0.4, 0.07]]) {
    g.beginPath();
    g.arc(x * r, y * r, s * r, 0, TAU);
    g.fill();
  }
}

function drawBomb(g, r, d, look) {
  const { color, accent } = d;
  shadow(g, r);
  // 小短腿
  g.fillStyle = shade(accent, -0.2);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(s * r * 0.42, r * 0.9, r * 0.24, r * 0.17, 0, 0, TAU);
    g.fill();
  }
  // 引信
  g.strokeStyle = '#3b2b1c';
  g.lineWidth = r * 0.16;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0, -r * 0.92);
  g.quadraticCurveTo(r * 0.3, -r * 1.25, r * 0.12, -r * 1.48);
  g.stroke();
  // 火星
  g.fillStyle = '#fff3a0';
  star(g, r * 0.12, -r * 1.52, r * 0.34, r * 0.13, 6);
  g.fill();
  g.fillStyle = '#ff8a2a';
  star(g, r * 0.12, -r * 1.52, r * 0.2, r * 0.08, 6);
  g.fill();
  // 身体
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fill();
  outline(g, r, accent);
  // 发光的裂纹
  g.strokeStyle = '#ffe07a';
  g.lineWidth = Math.max(1, r * 0.09);
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-r * 0.9, r * 0.1);
  g.lineTo(-r * 0.58, r * 0.3);
  g.lineTo(-r * 0.66, r * 0.58);
  g.moveTo(r * 0.92, -r * 0.2);
  g.lineTo(r * 0.62, -r * 0.02);
  g.lineTo(r * 0.72, r * 0.36);
  g.moveTo(-r * 0.2, r * 0.96);
  g.lineTo(-r * 0.06, r * 0.7);
  g.stroke();
  gloss(g, r);
  // 金属箍
  g.fillStyle = shade(accent, -0.3);
  g.fillRect(-r * 0.28, -r * 1.02, r * 0.56, r * 0.2);
  // 脸: 惊恐的大眼 + 咬牙
  eye(g, -r * 0.34 + look * r * 0.05, -r * 0.18, r * 0.29, r * 0.33, look, { pupil: r * 0.08 });
  eye(g, r * 0.34 + look * r * 0.05, -r * 0.18, r * 0.29, r * 0.33, look, { pupil: r * 0.08 });
  g.fillStyle = '#f4f1e4';
  g.beginPath();
  g.rect(-r * 0.4, r * 0.36, r * 0.8, r * 0.24);
  g.fill();
  g.lineWidth = Math.max(0.8, r * 0.07);
  g.strokeStyle = '#3a0d16';
  g.stroke();
  g.beginPath();
  for (let i = 1; i < 4; i++) {
    g.moveTo(-r * 0.4 + i * r * 0.2, r * 0.36);
    g.lineTo(-r * 0.4 + i * r * 0.2, r * 0.6);
  }
  g.stroke();
}

function star(g, x, y, ro, ri, n) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU - Math.PI / 2;
    const rr = i % 2 ? ri : ro;
    if (i === 0) g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/** Boss 的特征。没列出的 Boss 类型用 default。 */
const BOSS_FEATURES = {
  butcher: { apron: true, cleaver: true, tusks: true, eyes: 2 },
  broodmother: { sacs: true, eyes: 6, mandibles: true, legs: true },
  crusher: { hammer: true, visor: true, plates: true },
  roadking: { crown: true, tires: true, tusks: true, eyes: 2, scar: true },
  hivequeen: { wings: true, antennae: true, stripes: true, eyes: 4, crown: true },
  sandtyrant: { horns: true, wraps: true, eyes: 2, glowEyes: '#ffe38a', spikes: true },
  frostcolossus: { crystals: true, eyes: 2, glowEyes: '#d6f6ff', plates: true },
  doomlord: { crown: true, horns: true, eyes: 3, glowEyes: '#ff5ad0', cape: true, spikes: true },
  default: { horns: true, eyes: 2, tusks: true, spikes: true },
};

function drawBoss(g, r, d, look, type) {
  const f = BOSS_FEATURES[type] || BOSS_FEATURES.default;
  const { color, accent } = d;
  const dark = shade(accent, -0.5);
  shadow(g, r, 1.2);

  if (f.cape) {
    g.fillStyle = shade(accent, -0.25);
    g.beginPath();
    g.moveTo(-r * 0.9, -r * 0.5);
    g.lineTo(-r * 1.3, r * 0.9);
    g.lineTo(-r * 0.86, r * 0.7);
    g.lineTo(-r * 0.5, r * 1.08);
    g.lineTo(0, r * 0.8);
    g.lineTo(r * 0.5, r * 1.08);
    g.lineTo(r * 0.86, r * 0.7);
    g.lineTo(r * 1.3, r * 0.9);
    g.lineTo(r * 0.9, -r * 0.5);
    g.closePath();
    g.fill();
    outline(g, r * 0.6, accent);
  }
  if (f.wings) {
    for (const s of [-1, 1]) {
      for (const k of [0, 1]) {
        g.fillStyle = rgba('#dff7ff', 0.45);
        g.beginPath();
        g.ellipse(s * r * (1.0 + k * 0.1), -r * (0.5 - k * 0.6), r * 0.62, r * 0.26, s * (-0.5 + k * 0.9), 0, TAU);
        g.fill();
        g.lineWidth = Math.max(1, r * 0.04);
        g.strokeStyle = rgba('#ffffff', 0.6);
        g.stroke();
      }
    }
  }
  if (f.legs) {
    g.strokeStyle = dark;
    g.lineWidth = r * 0.12;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.moveTo(s * r * 0.7, -r * 0.2 + i * r * 0.36);
        g.lineTo(s * r * 1.25, -r * 0.5 + i * r * 0.42);
        g.lineTo(s * r * 1.42, r * 0.02 + i * r * 0.42);
        g.stroke();
      }
    }
  }
  if (f.spikes) {
    g.fillStyle = mix(color, accent, 0.8);
    g.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = Math.PI + (i + 0.5) * (Math.PI / 7);
      const a0 = a - 0.14, a1 = a + 0.14;
      g.moveTo(Math.cos(a0) * r * 0.95, Math.sin(a0) * r * 0.95);
      g.lineTo(Math.cos(a) * r * 1.34, Math.sin(a) * r * 1.34);
      g.lineTo(Math.cos(a1) * r * 0.95, Math.sin(a1) * r * 0.95);
    }
    g.fill();
    outline(g, r * 0.5, accent);
  }
  if (f.tires) {
    for (const s of [-1, 1]) {
      g.fillStyle = '#16181d';
      g.beginPath();
      g.ellipse(s * r * 0.98, -r * 0.5, r * 0.36, r * 0.3, s * 0.4, 0, TAU);
      g.fill();
      g.strokeStyle = '#3c424d';
      g.lineWidth = r * 0.06;
      g.stroke();
      g.fillStyle = '#5b6470';
      g.beginPath();
      g.ellipse(s * r * 0.98, -r * 0.5, r * 0.14, r * 0.12, s * 0.4, 0, TAU);
      g.fill();
    }
  }
  // 手臂 / 武器
  for (const s of [-1, 1]) {
    if (f.hammer) {
      g.fillStyle = '#7d8794';
      g.beginPath();
      g.rect(s * r * 1.1 - r * 0.36, r * 0.02, r * 0.72, r * 0.62);
      g.fill();
      g.lineWidth = Math.max(1.5, r * 0.07);
      g.strokeStyle = '#23272e';
      g.stroke();
      g.fillStyle = '#aab3bf';
      g.fillRect(s * r * 1.1 - r * 0.3, r * 0.08, r * 0.6, r * 0.12);
      g.fillStyle = '#f2c230';
      g.fillRect(s * r * 1.1 - r * 0.36, r * 0.46, r * 0.72, r * 0.08);
    } else {
      g.fillStyle = mix(color, accent, 0.3);
      g.beginPath();
      g.ellipse(s * r * 1.06, r * 0.26, r * 0.36, r * 0.42, 0, 0, TAU);
      g.fill();
      outline(g, r * 0.6, accent);
    }
  }
  if (f.cleaver) {
    g.save();
    g.translate(look * r * 1.12, r * 0.05);
    g.rotate(look * 0.5);
    g.fillStyle = '#6b4a2a';
    g.fillRect(-r * 0.07, 0, r * 0.14, r * 0.5);
    g.fillStyle = '#cfd6dd';
    g.beginPath();
    g.rect(-r * 0.12, -r * 0.72, r * 0.5, r * 0.74);
    g.fill();
    g.lineWidth = Math.max(1.5, r * 0.05);
    g.strokeStyle = '#23272e';
    g.stroke();
    g.fillStyle = '#a3222a';
    g.beginPath();
    g.ellipse(r * 0.2, -r * 0.52, r * 0.14, r * 0.08, 0.3, 0, TAU);
    g.fill();
    g.restore();
  }
  // 躯干
  g.fillStyle = bodyGrad(g, r, color, accent);
  g.beginPath();
  g.moveTo(-r * 0.6, -r * 0.96);
  g.quadraticCurveTo(0, -r * 1.16, r * 0.6, -r * 0.96);
  g.quadraticCurveTo(r * 1.16, -r * 0.66, r * 1.02, r * 0.14);
  g.quadraticCurveTo(r * 0.94, r * 0.98, 0, r * 1.02);
  g.quadraticCurveTo(-r * 0.94, r * 0.98, -r * 1.02, r * 0.14);
  g.quadraticCurveTo(-r * 1.16, -r * 0.66, -r * 0.6, -r * 0.96);
  g.closePath();
  g.fill();
  outline(g, r * 0.75, accent);
  gloss(g, r);

  if (f.stripes) {
    g.save();
    g.clip();
    g.fillStyle = rgba(dark, 0.55);
    for (let i = 0; i < 3; i++) g.fillRect(-r * 1.2, r * (0.18 + i * 0.3), r * 2.4, r * 0.14);
    g.restore();
  }
  if (f.sacs) {
    for (const [x, y, s] of [[-0.56, 0.5, 0.2], [0.5, 0.56, 0.22], [0, 0.72, 0.18], [-0.74, 0.1, 0.14], [0.76, 0.14, 0.15]]) {
      g.fillStyle = rgba('#e9ffb8', 0.85);
      g.beginPath();
      g.arc(x * r, y * r, s * r, 0, TAU);
      g.fill();
      g.lineWidth = Math.max(1, r * 0.04);
      g.strokeStyle = rgba(dark, 0.7);
      g.stroke();
      g.fillStyle = rgba('#5d8a2a', 0.8);
      g.beginPath();
      g.arc(x * r + s * r * 0.2, y * r + s * r * 0.1, s * r * 0.4, 0, TAU);
      g.fill();
    }
  }
  if (f.apron) {
    g.fillStyle = '#e6dcc4';
    g.beginPath();
    g.moveTo(-r * 0.5, r * 0.1);
    g.lineTo(r * 0.5, r * 0.1);
    g.lineTo(r * 0.66, r * 0.96);
    g.lineTo(-r * 0.66, r * 0.96);
    g.closePath();
    g.fill();
    g.lineWidth = Math.max(1.2, r * 0.05);
    g.strokeStyle = '#4a3a2a';
    g.stroke();
    g.fillStyle = 'rgba(160,24,32,0.85)';
    for (const [x, y, s] of [[-0.2, 0.4, 0.14], [0.26, 0.66, 0.18], [0.06, 0.3, 0.07], [-0.36, 0.8, 0.1]]) {
      g.beginPath();
      g.arc(x * r, y * r, s * r, 0, TAU);
      g.fill();
    }
  }
  if (f.plates) {
    g.fillStyle = rgba('#aab6c4', 0.9);
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(s * r * 0.36, -r * 1.0);
      g.lineTo(s * r * 1.02, -r * 0.72);
      g.lineTo(s * r * 1.06, -r * 0.24);
      g.lineTo(s * r * 0.5, -r * 0.5);
      g.closePath();
      g.fill();
      g.lineWidth = Math.max(1.2, r * 0.05);
      g.strokeStyle = '#2b3038';
      g.stroke();
    }
  }
  if (f.wraps) {
    g.strokeStyle = rgba('#efe2c2', 0.85);
    g.lineWidth = r * 0.1;
    g.beginPath();
    g.moveTo(-r * 0.96, r * 0.32);
    g.lineTo(r * 0.98, r * 0.52);
    g.moveTo(-r * 0.92, r * 0.62);
    g.lineTo(r * 0.9, r * 0.3);
    g.stroke();
  }
  if (f.crystals) {
    for (const [x, y, h, a] of [[-0.86, -0.7, 0.8, -0.5], [-0.5, -0.98, 0.62, -0.2], [0.86, -0.7, 0.8, 0.5], [0.5, -0.98, 0.62, 0.2], [0, -1.04, 0.5, 0]]) {
      g.save();
      g.translate(x * r, y * r);
      g.rotate(a);
      g.fillStyle = '#e4f8ff';
      g.beginPath();
      g.moveTo(-r * 0.15, 0);
      g.lineTo(0, -h * r);
      g.lineTo(r * 0.15, 0);
      g.closePath();
      g.fill();
      g.fillStyle = '#9cd4f2';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -h * r);
      g.lineTo(r * 0.15, 0);
      g.closePath();
      g.fill();
      g.lineWidth = Math.max(1, r * 0.035);
      g.strokeStyle = '#27507e';
      g.beginPath();
      g.moveTo(-r * 0.15, 0);
      g.lineTo(0, -h * r);
      g.lineTo(r * 0.15, 0);
      g.stroke();
      g.restore();
    }
  }
  if (f.horns) {
    for (const s of [-1, 1]) {
      g.fillStyle = '#efe6cf';
      g.beginPath();
      g.moveTo(s * r * 0.34, -r * 0.94);
      g.quadraticCurveTo(s * r * 0.9, -r * 1.2, s * r * 0.98, -r * 1.7);
      g.quadraticCurveTo(s * r * 0.56, -r * 1.36, s * r * 0.64, -r * 0.82);
      g.closePath();
      g.fill();
      g.lineWidth = Math.max(1.2, r * 0.05);
      g.strokeStyle = '#4a3f2a';
      g.stroke();
    }
  }
  if (f.antennae) {
    g.strokeStyle = dark;
    g.lineWidth = r * 0.07;
    g.lineCap = 'round';
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(s * r * 0.24, -r * 1.0);
      g.quadraticCurveTo(s * r * 0.4, -r * 1.5, s * r * 0.74, -r * 1.56);
      g.stroke();
      g.fillStyle = '#ffe38a';
      g.beginPath();
      g.arc(s * r * 0.74, -r * 1.56, r * 0.1, 0, TAU);
      g.fill();
    }
  }
  if (f.crown) {
    g.fillStyle = '#f5c842';
    g.beginPath();
    g.moveTo(-r * 0.5, -r * 0.92);
    g.lineTo(-r * 0.56, -r * 1.42);
    g.lineTo(-r * 0.28, -r * 1.14);
    g.lineTo(0, -r * 1.56);
    g.lineTo(r * 0.28, -r * 1.14);
    g.lineTo(r * 0.56, -r * 1.42);
    g.lineTo(r * 0.5, -r * 0.92);
    g.closePath();
    g.fill();
    g.lineWidth = Math.max(1.2, r * 0.05);
    g.strokeStyle = '#6a4a08';
    g.stroke();
    g.fillStyle = '#e23b4a';
    g.beginPath();
    g.arc(0, -r * 1.12, r * 0.09, 0, TAU);
    g.fill();
  }

  // 脸
  const ex = look * r * 0.07;
  const n = f.eyes || 2;
  const sclera = f.glowEyes || '#ffe9c9';
  if (f.visor) {
    g.fillStyle = '#16181d';
    g.beginPath();
    g.rect(-r * 0.62 + ex, -r * 0.52, r * 1.24, r * 0.3);
    g.fill();
    g.fillStyle = '#ff4a3a';
    g.fillRect(-r * 0.5 + ex + look * r * 0.1, -r * 0.44, r * 1.0, r * 0.12);
    g.fillStyle = '#ffd0c0';
    g.fillRect(-r * 0.1 + ex + look * r * 0.3, -r * 0.44, r * 0.3, r * 0.12);
  } else if (n >= 4) {
    const pos = n >= 6
      ? [[-0.42, -0.36, 0.17], [0.42, -0.36, 0.17], [-0.16, -0.5, 0.13], [0.16, -0.5, 0.13], [-0.6, -0.12, 0.1], [0.6, -0.12, 0.1]]
      : [[-0.4, -0.34, 0.19], [0.4, -0.34, 0.19], [-0.14, -0.56, 0.12], [0.14, -0.56, 0.12]];
    for (const [x, y, s] of pos) eye(g, x * r + ex, y * r, s * r, s * r, look, { sclera: '#ffd6d6', pupilColor: '#5a0a12' });
  } else {
    eye(g, ex - r * 0.34, -r * 0.3, r * 0.21, r * 0.18, look, { sclera, pupil: r * 0.07, tilt: 0.3 });
    eye(g, ex + r * 0.34, -r * 0.3, r * 0.21, r * 0.18, look, { sclera, pupil: r * 0.07, tilt: -0.3 });
    if (n === 3) eye(g, ex, -r * 0.62, r * 0.15, r * 0.17, look, { sclera, pupil: r * 0.06 });
    brow(g, ex - r * 0.34, -r * 0.52, r * 0.52, r * 0.13, r * 0.1, dark);
    brow(g, ex + r * 0.34, -r * 0.52, r * 0.52, -r * 0.13, r * 0.1, dark);
  }
  if (f.scar) {
    g.strokeStyle = rgba(dark, 0.85);
    g.lineWidth = Math.max(1, r * 0.05);
    g.beginPath();
    g.moveTo(r * 0.14, -r * 0.7);
    g.lineTo(r * 0.52, r * 0.02);
    g.stroke();
  }
  if (f.mandibles) {
    g.fillStyle = '#2a0a12';
    g.beginPath();
    g.ellipse(ex, r * 0.12, r * 0.3, r * 0.2, 0, 0, TAU);
    g.fill();
    g.fillStyle = '#efe6cf';
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(ex + s * r * 0.36, r * 0.02);
      g.quadraticCurveTo(ex + s * r * 0.3, r * 0.42, ex + s * r * 0.04, r * 0.4);
      g.quadraticCurveTo(ex + s * r * 0.2, r * 0.3, ex + s * r * 0.22, r * 0.04);
      g.fill();
    }
  } else {
    fangMouth(g, r * 0.04, r * 0.86, r * 0.3, 6);
    if (f.tusks) {
      g.fillStyle = '#f4f1e4';
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(ex + s * r * 0.44, r * 0.2);
        g.lineTo(ex + s * r * 0.4, -r * 0.14);
        g.lineTo(ex + s * r * 0.26, r * 0.2);
        g.fill();
      }
    }
  }
}

const SHAPES = { round: drawRound, spiky: drawSpiky, big: drawBig, blob: drawBlob, bomb: drawBomb, boss: drawBoss };

// ---------------------------------------------------------------- 精灵组

function buildSet(type, def, r) {
  const shape = SHAPES[def.shape] || (def.boss ? drawBoss : drawRound);
  const isBoss = shape === drawBoss;
  const w = r * (isBoss ? 3.3 : 3.6) + 8;
  const h = r * (isBoss ? 3.9 : 3.5) + 8;
  const oy = isBoss ? r * 0.36 : r * 0.24; // 身体中心在精灵里略偏下, 给角 / 引信留位置
  const frame = (look, squash) =>
    makeSprite(w, h, (g) => {
      g.translate(0, oy);
      if (squash) {
        g.translate(0, r * 0.9);
        g.scale(1.045, 0.93);
        g.translate(0, -r * 0.9);
      }
      shape(g, r, def, look, type);
    });
  const base = [frame(-1, false), frame(-1, true), frame(1, false), frame(1, true)];
  const set = { r, oy, base, flash: null, frozen: null, chill: null };
  set.getFlash = () => set.flash || (set.flash = [tintSprite(base[0], 'rgba(255,255,255,0.88)'), tintSprite(base[2], 'rgba(255,255,255,0.88)')]);
  set.getFrozen = () =>
    set.frozen ||
    (set.frozen = [0, 2].map((i) =>
      tintSprite(base[i], 'rgba(150,214,255,0.66)', (g) => {
        g.translate(0, oy);
        // 冰晶
        g.fillStyle = 'rgba(235,250,255,0.92)';
        g.strokeStyle = 'rgba(70,140,200,0.9)';
        g.lineWidth = Math.max(0.8, r * 0.05);
        for (const [x, y, s, a] of [[-0.8, 0.5, 0.5, -0.5], [0.78, 0.56, 0.44, 0.5], [0.1, -0.98, 0.4, 0.1], [-0.62, -0.7, 0.3, -0.7], [0.7, -0.5, 0.32, 0.8]]) {
          g.save();
          g.translate(x * r, y * r);
          g.rotate(a);
          g.beginPath();
          g.moveTo(0, -s * r);
          g.lineTo(s * r * 0.34, 0);
          g.lineTo(0, s * r * 0.5);
          g.lineTo(-s * r * 0.34, 0);
          g.closePath();
          g.fill();
          g.stroke();
          g.restore();
        }
        g.fillStyle = 'rgba(255,255,255,0.85)';
        g.beginPath();
        g.ellipse(-r * 0.3, -r * 0.45, r * 0.3, r * 0.1, -0.6, 0, TAU);
        g.fill();
      }),
    ));
  set.getChill = () => set.chill || (set.chill = base.map((b) => tintSprite(b, 'rgba(130,200,255,0.36)')));
  return set;
}

function ringSprite(r, color, core) {
  const R = r * 1.9;
  return makeSprite(R * 2, R * 2, (g) => {
    const gr = g.createRadialGradient(0, 0, r * 0.6, 0, 0, R);
    gr.addColorStop(0, rgba(color, 0));
    gr.addColorStop(0.42, rgba(color, 0.5));
    gr.addColorStop(0.62, rgba(core, 0.75));
    gr.addColorStop(0.8, rgba(color, 0.28));
    gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr;
    g.scale(1, 0.62);
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.fill();
  });
}

function buildMarkers() {
  const spark = (flip) =>
    makeSprite(20, 22, (g) => {
      g.scale(flip, 1);
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(2, -9);
      g.lineTo(-4, 0);
      g.lineTo(0, 0);
      g.lineTo(-3, 9);
      g.lineTo(5, -2);
      g.lineTo(1, -2);
      g.closePath();
      g.fillStyle = '#fff59a';
      g.strokeStyle = '#7a5a00';
      g.lineWidth = 1.6;
      g.stroke();
      g.fill();
    });
  const flame = (k) =>
    makeSprite(20, 26, (g) => {
      g.scale(k ? -1 : 1, 1);
      g.beginPath();
      g.moveTo(0, -11);
      g.bezierCurveTo(7, -4, 8, 4, 0, 10);
      g.bezierCurveTo(-8, 5, -6, -2, -3, -4);
      g.bezierCurveTo(-3, 0, 0, -2, 0, -11);
      g.fillStyle = '#ff7a2f';
      g.strokeStyle = '#7a1c00';
      g.lineWidth = 1.5;
      g.stroke();
      g.fill();
      g.beginPath();
      g.moveTo(0, -3);
      g.bezierCurveTo(4, 1, 4, 5, 0, 8);
      g.bezierCurveTo(-4, 5, -3, 1, 0, -3);
      g.fillStyle = '#ffe58a';
      g.fill();
    });
  const bubble = (k) =>
    makeSprite(24, 22, (g) => {
      for (const [x, y, s] of k ? [[-5, 2, 4.5], [4, -4, 3.4], [6, 5, 2.4]] : [[-4, -3, 3.6], [5, 1, 4.6], [-3, 6, 2.4]]) {
        g.beginPath();
        g.arc(x, y, s, 0, TAU);
        g.fillStyle = 'rgba(139,224,74,0.9)';
        g.fill();
        g.strokeStyle = '#2d5a10';
        g.lineWidth = 1.2;
        g.stroke();
        g.fillStyle = 'rgba(240,255,210,0.9)';
        g.beginPath();
        g.arc(x - s * 0.3, y - s * 0.3, s * 0.3, 0, TAU);
        g.fill();
      }
    });
  return { spark: [spark(1), spark(-1)], flame: [flame(0), flame(1)], bubble: [bubble(0), bubble(1)] };
}

export function createEnemyLayer(ENEMY_TYPES) {
  const sets = new SpriteCache();
  const misc = new SpriteCache();
  /** @type {any[]} */
  const visible = [];
  let drawn = 0;

  /** 怪的半径 → 精灵用的整数半径 (不是正常的数就给 14; 上限 160, 免得建出巨大的画布) */
  function radiusKey(e) {
    return e.r > 0 ? Math.max(4, Math.min(160, Math.round(e.r))) : 14;
  }

  function getSet(e) {
    const rk = radiusKey(e);
    return sets.get(e.type + '|' + rk, () => buildSet(e.type, ENEMY_TYPES[e.type] || FALLBACK_DEF, rk));
  }

  function byY(a, b) {
    return a.y - b.y;
  }

  return {
    get drawn() {
      return drawn;
    },
    /** @param {any} v 视图 {ctx, S, offX, offY, pw, ph, t} */
    draw(v, state) {
      const { ctx, S, offX, offY, pw, ph, t } = v;
      const list = state.enemies;
      const gt = state.time;
      const px = state.player.x;
      visible.length = 0;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.dead) continue;
        const m = (e.r > 0 ? Math.min(160, e.r) : 14) * 2.2 * S + 8;
        const sx = e.x * S + offX, sy = e.y * S + offY;
        if (!(sx >= -m && sx <= pw + m && sy >= -m && sy <= ph + m)) continue; // 视野外, 或坐标不是数
        visible.push(e);
      }
      visible.sort(byY);
      drawn = visible.length;
      const markers = misc.get('markers', buildMarkers);
      const flick = (t * 12) | 0;

      // 1. 光环 (叠加混合)
      let anyAura = false;
      for (let i = 0; i < visible.length; i++) {
        const e = visible[i];
        if (!e.elite && !e.boss) continue;
        if (!anyAura) {
          ctx.globalCompositeOperation = 'lighter';
          anyAura = true;
        }
        const rk = radiusKey(e);
        const ring = misc.get((e.boss ? 'b' : 'e') + rk, () => (e.boss ? ringSprite(rk, '#ff3b30', '#ffb09a') : ringSprite(rk, '#ffc83a', '#fff3b0')));
        ctx.globalAlpha = 0.62 + 0.38 * Math.sin(t * 5 + e.id);
        blit(ctx, ring, e.x * S + offX, (e.y + e.r * 0.62) * S + offY);
      }
      if (anyAura) {
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }

      // 2. 身体
      for (let i = 0; i < visible.length; i++) {
        const e = visible[i];
        const set = getSet(e);
        const dir = e.x > px ? 0 : 2; // 看向玩家
        const sx = e.x * S + offX, sy = (e.y - set.oy) * S + offY;
        const frozen = e.frozenUntil > gt;
        let sp;
        if (e.hitFlash > 0 || (e.state === 'fuse' && (flick & 1))) sp = set.getFlash()[dir >> 1];
        else if (frozen) sp = set.getFrozen()[dir >> 1];
        else {
          const fr = ((t * 4.2 + e.id * 0.37) | 0) & 1;
          sp = e.slowUntil > gt ? set.getChill()[dir + fr] : set.base[dir + fr];
        }
        if (e.boss && (e.state === 'windup' || e.state === 'charge')) {
          // 蓄力时抖动, 冲锋时拖残影
          if (e.state === 'windup') {
            blit(ctx, sp, sx + Math.sin(t * 70) * 2.5 * S, sy);
          } else {
            const cx = e._cvx || 0, cy = e._cvy || 0;
            ctx.globalAlpha = 0.25;
            blit(ctx, sp, sx - cx * 46 * S, sy - cy * 46 * S);
            ctx.globalAlpha = 0.45;
            blit(ctx, sp, sx - cx * 22 * S, sy - cy * 22 * S);
            ctx.globalAlpha = 1;
            blit(ctx, sp, sx, sy);
          }
        } else {
          blit(ctx, sp, sx, sy);
        }

        // 3. 状态小标记
        if (e.shockedUntil > gt) blit(ctx, markers.spark[(flick + e.id) & 1], sx + ((flick + e.id) % 3 - 1) * e.r * 0.5 * S, (e.y - e.r * 0.9) * S + offY);
        if (e.burnUntil > gt) blit(ctx, markers.flame[(flick >> 1) & 1], sx + e.r * 0.5 * S, (e.y - e.r * 1.15) * S + offY);
        if (e.poisonUntil > gt) blit(ctx, markers.bubble[(flick >> 2) & 1], sx - e.r * 0.55 * S, (e.y - e.r * 1.1) * S + offY);

        // 4. 精英 / Boss 头顶血条
        if ((e.elite || e.boss) && e.hp < e.maxHp) {
          const bw = Math.round(e.r * 2 * S), bh = Math.max(3, Math.round(4 * S));
          const bx = Math.round(sx - bw / 2), by = Math.round((e.y - e.r * (e.boss ? 2.1 : 1.75)) * S + offY);
          ctx.fillStyle = 'rgba(8,10,14,0.8)';
          ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
          ctx.fillStyle = e.boss ? '#ff4a3a' : '#ffc83a';
          ctx.fillRect(bx, by, Math.max(0, Math.round((bw * e.hp) / e.maxHp)), bh);
        }
      }

      // 5. Boss 冲锋预警: 指向玩家的红色箭头
      for (let i = 0; i < visible.length; i++) {
        const e = visible[i];
        if (!e.boss || e.state !== 'windup') continue;
        const dx = state.player.x - e.x, dy = state.player.y - e.y;
        const a = Math.atan2(dy, dx);
        const L = 360;
        ctx.setTransform(S, 0, 0, S, e.x * S + offX, e.y * S + offY);
        ctx.rotate(a);
        ctx.globalAlpha = 0.28 + 0.2 * Math.sin(t * 26);
        ctx.fillStyle = '#ff3b30';
        ctx.beginPath();
        ctx.moveTo(e.r * 0.8, -e.r * 0.7);
        ctx.lineTo(L - 50, -e.r * 0.7);
        ctx.lineTo(L - 50, -e.r * 1.1);
        ctx.lineTo(L, 0);
        ctx.lineTo(L - 50, e.r * 1.1);
        ctx.lineTo(L - 50, e.r * 0.7);
        ctx.lineTo(e.r * 0.8, e.r * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    },
  };
}

/** 给调试 / 图鉴用: 单独画一只怪 */
export function drawEnemyShape(g, type, def, r, look = 1) {
  const shape = SHAPES[def.shape] || (def.boss ? drawBoss : drawRound);
  shape(g, r, def, look, type);
}
