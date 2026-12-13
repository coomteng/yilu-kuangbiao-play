// 弹体的画法。SPEC 2.3 的每个 kind 一个专门的画法 (bullet / missile / dart / orb / snowball / blade / skull /
// iceorb / thunderorb); 敌方弹 (SPEC 7 M3: spit / bossorb, 带 hostile) 画成红 / 紫色警示;
// 不认识的 kind 用元素颜色画一个圆兜底 (敌方的用红色), 不抛异常。
//
// 性能: 所有贴图都按当前画布缩放预渲染; 有方向的弹体用 lazyRotSet 预先转好角度, 主画布上只做整像素直贴。
// 每帧两趟: 先画发光的部分 (彗尾、光晕 → 半分辨率的发光层, 之后一次性 'lighter' 合成), 再 'source-over' 画本体。
import {
  TAU, makeSprite, lazyRotSet, SpriteCache, blit, gblit, gblitRot, glowScale, rgba, shade, elementColor,
} from './util.js';
import { P_GLOW, P_SMOKE } from './particles.js';

// ================================================================ 幽魂骷髅 (截屏里的那个技能)

const SKULL_ANGLES = 48;
/**
 * 彗尾的三档长度 (世界单位)。尾巴不能比已经飞出的距离长 (否则会从车的另一侧穿出去),
 * 所以刚射出来时用短的, 飞远以后换长的。
 */
const SKULL_TAILS = [46, 112, 236];

/** 骷髅头, 朝 +x, 3/4 侧面, 张着嘴。R = 头的半径。 */
function paintSkullHead(g, R, angle) {
  // 往左飞的时候上下翻转, 下巴永远在下面
  if (Math.cos(angle) < -1e-6) g.scale(1, -1);
  const line = 'rgba(4,82,76,0.9)';
  g.lineJoin = 'round';
  g.lineCap = 'round';

  // 下颚 (张开)
  g.save();
  g.translate(0.12 * R, 0.5 * R);
  g.rotate(0.3);
  g.beginPath();
  g.moveTo(-0.3 * R, -0.06 * R);
  g.lineTo(0.62 * R, -0.02 * R);
  g.quadraticCurveTo(0.78 * R, 0.2 * R, 0.5 * R, 0.36 * R);
  g.quadraticCurveTo(0.0, 0.44 * R, -0.34 * R, 0.24 * R);
  g.closePath();
  const jg = g.createLinearGradient(0, -0.1 * R, 0, 0.44 * R);
  jg.addColorStop(0, 'rgba(170,255,236,0.95)');
  jg.addColorStop(1, 'rgba(48,214,186,0.9)');
  g.fillStyle = jg;
  g.lineWidth = 0.13 * R;
  g.strokeStyle = line;
  g.stroke();
  g.fill();
  // 下排牙
  g.fillStyle = '#f6fffc';
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.rect((0.02 + i * 0.15) * R, -0.2 * R, 0.11 * R, 0.19 * R);
    g.fill();
    g.lineWidth = 0.05 * R;
    g.stroke();
  }
  g.restore();

  // 颅骨 + 面部
  g.beginPath();
  g.moveTo(0.92 * R, 0.02 * R);
  g.bezierCurveTo(1.0 * R, -0.62 * R, 0.5 * R, -1.02 * R, -0.12 * R, -1.0 * R);
  g.bezierCurveTo(-0.84 * R, -0.98 * R, -1.14 * R, -0.42 * R, -1.02 * R, 0.06 * R);
  g.bezierCurveTo(-0.94 * R, 0.44 * R, -0.5 * R, 0.6 * R, -0.16 * R, 0.5 * R);
  g.lineTo(-0.08 * R, 0.62 * R);
  g.lineTo(0.76 * R, 0.56 * R);
  g.quadraticCurveTo(0.9 * R, 0.4 * R, 0.82 * R, 0.24 * R);
  g.closePath();
  const hg = g.createRadialGradient(0.1 * R, -0.5 * R, 0.1 * R, -0.1 * R, -0.2 * R, 1.2 * R);
  hg.addColorStop(0, 'rgba(240,255,251,0.98)');
  hg.addColorStop(0.4, 'rgba(150,255,232,0.94)');
  hg.addColorStop(1, 'rgba(40,214,184,0.86)');
  g.fillStyle = hg;
  g.lineWidth = 0.13 * R;
  g.strokeStyle = line;
  g.stroke();
  g.fill();

  // 后脑勺的暗面
  g.fillStyle = 'rgba(10,150,140,0.34)';
  g.beginPath();
  g.ellipse(-0.6 * R, -0.1 * R, 0.4 * R, 0.6 * R, 0.2, 0, TAU);
  g.fill();

  // 眼窝: 近处的大, 远处的只露一点
  g.fillStyle = '#04302f';
  g.beginPath();
  g.ellipse(0.26 * R, -0.2 * R, 0.3 * R, 0.33 * R, -0.25, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(0.8 * R, -0.24 * R, 0.1 * R, 0.24 * R, -0.1, 0, TAU);
  g.fill();
  // 眼窝里的鬼火
  const eg = g.createRadialGradient(0.3 * R, -0.18 * R, 0, 0.3 * R, -0.18 * R, 0.2 * R);
  eg.addColorStop(0, '#ffffff');
  eg.addColorStop(0.4, '#7dfff0');
  eg.addColorStop(1, 'rgba(79,240,208,0)');
  g.fillStyle = eg;
  g.beginPath();
  g.arc(0.3 * R, -0.18 * R, 0.2 * R, 0, TAU);
  g.fill();
  // 眉骨
  g.strokeStyle = line;
  g.lineWidth = 0.1 * R;
  g.beginPath();
  g.moveTo(-0.08 * R, -0.5 * R);
  g.quadraticCurveTo(0.3 * R, -0.72 * R, 0.66 * R, -0.5 * R);
  g.stroke();
  // 鼻孔
  g.fillStyle = '#04302f';
  g.beginPath();
  g.moveTo(0.7 * R, 0.08 * R);
  g.lineTo(0.84 * R, 0.24 * R);
  g.lineTo(0.62 * R, 0.26 * R);
  g.closePath();
  g.fill();
  // 上排牙
  g.fillStyle = '#f6fffc';
  g.strokeStyle = line;
  g.lineWidth = 0.05 * R;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.rect((0.0 + i * 0.155) * R, 0.42 * R, 0.115 * R, 0.2 * R);
    g.fill();
    g.stroke();
  }
  // 头顶的高光和一道裂纹
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath();
  g.ellipse(-0.2 * R, -0.72 * R, 0.34 * R, 0.1 * R, -0.25, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(6,74,70,0.6)';
  g.lineWidth = 0.05 * R;
  g.beginPath();
  g.moveTo(-0.62 * R, -0.78 * R);
  g.lineTo(-0.5 * R, -0.56 * R);
  g.lineTo(-0.6 * R, -0.42 * R);
  g.stroke();
}

/**
 * 彗尾, 朝 +x (尾巴伸向 -x), 原点 = 骷髅头的中心。用 'lighter' 贴。variant 0/1 是两种摆动相位。
 * 画法: 沿着尾巴摆一串越来越小、越来越暗的柔边光球 (叠加), 所以边缘是虚的; 再加一条亮芯和几缕魂丝。
 */
function paintSkullTail(g, R, L, variant) {
  const W = R * 1.12;
  const ph = variant ? 2.1 : 0;
  const sway = (u) => Math.sin(u * 6.5 + ph) * W * 0.42 * u;
  g.globalCompositeOperation = 'lighter';

  // 1. 外焰: 青绿色的柔光
  const step = Math.max(3, W * 0.22);
  const n = Math.max(6, Math.round(L / step));
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const x = -u * L, y = sway(u);
    const r = W * (0.3 + 0.7 * Math.pow(1 - u, 0.75)) + 1;
    const a = 0.115 * Math.pow(1 - u, 1.15) + 0.008;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(120,255,232,${a})`);
    gr.addColorStop(0.5, `rgba(40,226,206,${a * 0.6})`);
    gr.addColorStop(1, 'rgba(20,190,200,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }

  // 2. 亮芯: 一条从头到尾渐细的近白色光带
  const core = (width, len, c0, c1) => {
    g.beginPath();
    const m = 16;
    for (let i = 0; i <= m; i++) {
      const u = (i / m) * len;
      const x = -u * L, w = width * Math.pow(1 - u / len, 0.9);
      if (i === 0) g.moveTo(x, sway(u) + w);
      else g.lineTo(x, sway(u) + w);
    }
    for (let i = m; i >= 0; i--) {
      const u = (i / m) * len;
      g.lineTo(-u * L, sway(u) - width * Math.pow(1 - u / len, 0.9));
    }
    g.closePath();
    const gr = g.createLinearGradient(0, 0, -L * len, 0);
    gr.addColorStop(0, c0);
    gr.addColorStop(1, c1);
    g.fillStyle = gr;
    g.fill();
  };
  core(W * 0.62, 0.86, 'rgba(110,255,236,0.34)', 'rgba(60,230,214,0)');
  core(W * 0.3, 0.62, 'rgba(225,255,250,0.5)', 'rgba(150,255,240,0)');

  // 3. 魂丝: 几缕甩出去的细线
  g.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    const side = k - 1;
    const gr = g.createLinearGradient(-L * 0.08, 0, -L * 0.98, 0);
    gr.addColorStop(0, 'rgba(170,255,240,0)');
    gr.addColorStop(0.25, 'rgba(170,255,240,0.3)');
    gr.addColorStop(1, 'rgba(79,240,208,0)');
    g.strokeStyle = gr;
    g.lineWidth = Math.max(1, R * 0.13);
    const dir = (k + variant) % 2 ? 1 : -1;
    g.beginPath();
    g.moveTo(-L * 0.08, side * W * 0.5);
    g.bezierCurveTo(-L * 0.36, side * W * 0.5 + dir * W * 0.85, -L * 0.64, side * W * 0.2 - dir * W * 0.6, -L * 0.98, sway(1) + side * W * 0.12);
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
}

function skullSprites(rk) {
  const R = rk * 1.5;
  const heads = lazyRotSet(SKULL_ANGLES, [-R * 1.25, -R * 1.2, R * 1.12, R * 1.2], (g, a) => paintSkullHead(g, R, a));
  // 彗尾 (连同头部的光晕) 是给发光层用的, 半分辨率。先画一张不旋转的底图 (里面有几十个渐变),
  // 各个朝向再从底图转出来, 第一次齐射时不会卡。
  const gs = glowScale();
  const hr = R * 2.0; // 头部光晕的半径
  const tails = SKULL_TAILS.map((L, li) => {
    const bx0 = -L - 4, by0 = -hr, bw = L + 4 + hr, bh = hr * 2;
    const base = makeSprite(bw, bh, (g) => {
      g.translate(-(bx0 + bw / 2), 0);
      paintSkullTail(g, R, L, li & 1);
      g.globalCompositeOperation = 'lighter';
      const hg = g.createRadialGradient(0, 0, R * 0.3, 0, 0, hr);
      hg.addColorStop(0, 'rgba(110,255,232,0.42)');
      hg.addColorStop(0.45, 'rgba(60,236,206,0.2)');
      hg.addColorStop(1, 'rgba(40,220,200,0)');
      g.fillStyle = hg;
      g.beginPath();
      g.arc(0, 0, hr, 0, TAU);
      g.fill();
    }, gs * 2);
    return lazyRotSet(SKULL_ANGLES, [bx0, by0, bx0 + bw, by0 + bh], (g) => {
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(base.img, bx0, by0, bw, bh);
    }, gs);
  });
  return { R, heads, tails };
}

// ================================================================ 其他弹体的贴图

function bulletSet() {
  return lazyRotSet(32, [-30, -6, 9, 6], (g) => {
    const gr = g.createLinearGradient(-30, 0, 8, 0);
    gr.addColorStop(0, 'rgba(255,170,60,0)');
    gr.addColorStop(0.55, 'rgba(255,200,90,0.75)');
    gr.addColorStop(1, 'rgba(255,246,216,1)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(-30, 0);
    g.lineTo(2, -4.2);
    g.quadraticCurveTo(9, 0, 2, 4.2);
    g.closePath();
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(2, 0, 5.5, 2.2, 0, 0, TAU);
    g.fill();
  });
}

function missileSet(frame) {
  return lazyRotSet(32, [-34, -11, 19, 11], (g) => {
    // 尾焰
    const fl = frame ? 20 : 15;
    const fg = g.createLinearGradient(-12, 0, -12 - fl, 0);
    fg.addColorStop(0, '#fff7c2');
    fg.addColorStop(0.4, '#ffb03a');
    fg.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = fg;
    g.beginPath();
    g.moveTo(-11, -4.5);
    g.quadraticCurveTo(-14 - fl * 0.6, frame ? -3 : -1, -12 - fl, 0);
    g.quadraticCurveTo(-14 - fl * 0.6, frame ? 1 : 3, -11, 4.5);
    g.closePath();
    g.fill();
    g.lineJoin = 'round';
    g.lineWidth = 1.8;
    g.strokeStyle = '#1c1f26';
    // 尾翼
    g.fillStyle = '#c8322b';
    g.beginPath();
    g.moveTo(-6, -4);
    g.lineTo(-14, -10);
    g.lineTo(-13, -4);
    g.closePath();
    g.moveTo(-6, 4);
    g.lineTo(-14, 10);
    g.lineTo(-13, 4);
    g.closePath();
    g.stroke();
    g.fill();
    // 弹体
    g.beginPath();
    g.moveTo(-12, -4.6);
    g.lineTo(7, -4.6);
    g.quadraticCurveTo(17, -3, 18, 0);
    g.quadraticCurveTo(17, 3, 7, 4.6);
    g.lineTo(-12, 4.6);
    g.closePath();
    const bg = g.createLinearGradient(0, -5, 0, 5);
    bg.addColorStop(0, '#ffffff');
    bg.addColorStop(0.5, '#dfe5ec');
    bg.addColorStop(1, '#8e98a6');
    g.fillStyle = bg;
    g.stroke();
    g.fill();
    // 红色弹头和色带
    g.fillStyle = '#e2443a';
    g.beginPath();
    g.moveTo(8, -4.5);
    g.quadraticCurveTo(17, -3, 18, 0);
    g.quadraticCurveTo(17, 3, 8, 4.5);
    g.closePath();
    g.fill();
    g.fillStyle = '#2a2f38';
    g.fillRect(-4, -4.6, 3, 9.2);
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.fillRect(-10, -3.4, 16, 1.4);
  });
}

function dartSet() {
  return lazyRotSet(32, [-24, -8, 17, 8], (g) => {
    g.lineJoin = 'round';
    g.lineWidth = 1.6;
    g.strokeStyle = '#18300c';
    // 毒液拖痕
    const tg = g.createLinearGradient(-24, 0, -6, 0);
    tg.addColorStop(0, 'rgba(139,224,74,0)');
    tg.addColorStop(1, 'rgba(139,224,74,0.55)');
    g.fillStyle = tg;
    g.beginPath();
    g.moveTo(-24, 0);
    g.lineTo(-6, -3.5);
    g.lineTo(-6, 3.5);
    g.closePath();
    g.fill();
    // 尾羽
    g.fillStyle = '#b44be0';
    g.beginPath();
    g.moveTo(-6, 0);
    g.lineTo(-15, -7);
    g.lineTo(-10, 0);
    g.lineTo(-15, 7);
    g.closePath();
    g.stroke();
    g.fill();
    // 镖身
    g.fillStyle = '#8be04a';
    g.beginPath();
    g.moveTo(-8, -2.6);
    g.lineTo(4, -3.4);
    g.lineTo(4, 3.4);
    g.lineTo(-8, 2.6);
    g.closePath();
    g.stroke();
    g.fill();
    // 针尖
    g.fillStyle = '#e9f3f8';
    g.beginPath();
    g.moveTo(4, -3.6);
    g.lineTo(16, 0);
    g.lineTo(4, 3.6);
    g.closePath();
    g.stroke();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.fillRect(-6, -1.6, 9, 1.1);
    // 针尖上的一滴毒
    g.fillStyle = '#d6ff8a';
    g.beginPath();
    g.arc(13, 0, 1.5, 0, TAU);
    g.fill();
  });
}

/** 球类的通用底图: 暗边 → 本色 → 近白的核 */
function paintBall(g, r, color, rim, hot = '#ffffff') {
  const gr = g.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.05, 0, 0, r);
  gr.addColorStop(0, hot);
  gr.addColorStop(0.4, color);
  gr.addColorStop(1, rim);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fill();
}

/** 圆形光晕 (给发光层用, 半分辨率) */
function halo(r, color, a0 = 0.6) {
  return makeSprite(r * 2 + 2, r * 2 + 2, (g) => {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
    gr.addColorStop(0, rgba(color, a0));
    gr.addColorStop(0.4, rgba(color, a0 * 0.42));
    gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.fill();
  }, glowScale());
}

function orbFrame(r, frame) {
  const R = r * 1.15;
  return makeSprite(R * 2 + 8, R * 2 + 8, (g) => {
    paintBall(g, R, '#b56bff', '#3a1470', '#fbf2ff');
    g.lineWidth = Math.max(1.2, R * 0.12);
    g.strokeStyle = '#2a0c56';
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.stroke();
    // 内部旋转的能量弧
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = Math.max(1, R * 0.13);
    for (let k = 0; k < 3; k++) {
      const a = frame * 0.7 + (k * TAU) / 3;
      g.beginPath();
      g.arc(0, 0, R * 0.62, a, a + 0.9);
      g.stroke();
    }
    g.strokeStyle = 'rgba(120,230,255,0.8)';
    g.lineWidth = Math.max(0.8, R * 0.08);
    for (let k = 0; k < 2; k++) {
      const a = -frame * 0.9 + k * Math.PI;
      g.beginPath();
      g.arc(0, 0, R * 0.86, a, a + 0.7);
      g.stroke();
    }
  });
}

function snowballSprite(r) {
  const R = r * 1.2;
  return makeSprite(R * 2 + 8, R * 2 + 16, (g) => {
    // 投在地上的影子 (它是抛出去的)
    g.fillStyle = 'rgba(0,0,0,0.26)';
    g.beginPath();
    g.ellipse(2, R + 4, R * 0.8, R * 0.3, 0, 0, TAU);
    g.fill();
    paintBall(g, R, '#eaf7ff', '#6fb6e6');
    g.lineWidth = Math.max(1.2, R * 0.12);
    g.strokeStyle = '#2c6fa6';
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.stroke();
    // 雪粒的凹凸
    g.fillStyle = 'rgba(120,180,225,0.55)';
    for (const [x, y, s] of [[0.3, 0.35, 0.2], [-0.4, 0.2, 0.14], [0.1, -0.5, 0.12], [0.55, -0.15, 0.1]]) {
      g.beginPath();
      g.arc(x * R, y * R, s * R, 0, TAU);
      g.fill();
    }
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(-R * 0.35, -R * 0.42, R * 0.28, R * 0.16, -0.6, 0, TAU);
    g.fill();
  });
}

function bladeSet(r) {
  const R = r * 1.55;
  return lazyRotSet(36, [-R * 1.1, -R * 1.1, R * 1.1, R * 1.1], (g) => {
    // 两片对称的月牙刃, 合起来是一个旋转的风轮
    for (let k = 0; k < 2; k++) {
      g.save();
      g.rotate(k * Math.PI);
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(R * 0.2, -R * 0.75, R * 0.85, -R * 0.9, R * 1.05, -R * 0.2);
      g.bezierCurveTo(R * 0.8, -R * 0.52, R * 0.42, -R * 0.36, 0, 0);
      g.closePath();
      const gr = g.createLinearGradient(0, 0, R, -R * 0.6);
      gr.addColorStop(0, 'rgba(185,245,224,0.5)');
      gr.addColorStop(0.5, '#e8fff6');
      gr.addColorStop(1, '#ffffff');
      g.fillStyle = gr;
      g.lineWidth = Math.max(1.2, R * 0.09);
      g.lineJoin = 'round';
      g.strokeStyle = '#1f8f78';
      g.stroke();
      g.fill();
      g.restore();
    }
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, 0, R * 0.17, 0, TAU);
    g.fill();
    g.lineWidth = Math.max(1, R * 0.07);
    g.strokeStyle = '#1f8f78';
    g.stroke();
  });
}

function iceorbFrame(r, frame) {
  const R = r * 1.2;
  return makeSprite(R * 3.4 + 6, R * 3.4 + 6, (g) => {
    g.rotate((frame * Math.PI) / 9); // 6 根冰刺, 60° 一周期, 3 帧
    g.lineJoin = 'round';
    for (let k = 0; k < 6; k++) {
      g.save();
      g.rotate((k * TAU) / 6);
      g.beginPath();
      g.moveTo(R * 0.7, -R * 0.26);
      g.lineTo(R * 1.6, 0);
      g.lineTo(R * 0.7, R * 0.26);
      g.closePath();
      g.fillStyle = k % 2 ? '#d6f3ff' : '#ffffff';
      g.lineWidth = Math.max(1, R * 0.09);
      g.strokeStyle = '#2b78b8';
      g.stroke();
      g.fill();
      g.restore();
    }
    paintBall(g, R, '#8fdcff', '#1e6fb0');
    g.lineWidth = Math.max(1.2, R * 0.11);
    g.strokeStyle = '#144d85';
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.stroke();
    // 冰面上的切面线
    g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.lineWidth = Math.max(0.8, R * 0.07);
    g.beginPath();
    g.moveTo(-R * 0.5, -R * 0.1);
    g.lineTo(-R * 0.05, -R * 0.55);
    g.lineTo(R * 0.4, -R * 0.2);
    g.moveTo(-R * 0.05, -R * 0.55);
    g.lineTo(R * 0.05, R * 0.3);
    g.stroke();
  });
}

function thunderorbSprite(r) {
  const R = r * 1.05;
  return makeSprite(R * 2 + 8, R * 2 + 8, (g) => {
    const gr = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.35, '#fff6a8');
    gr.addColorStop(0.75, '#ffd21f');
    gr.addColorStop(1, '#a8650a');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.fill();
    g.lineWidth = Math.max(1.5, R * 0.08);
    g.strokeStyle = '#5a3200';
    g.stroke();
    // 球面上的电纹
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = Math.max(1, R * 0.07);
    g.lineJoin = 'bevel';
    for (let k = 0; k < 3; k++) {
      g.save();
      g.rotate(k * 2.1 + 0.4);
      g.beginPath();
      g.moveTo(-R * 0.7, 0);
      g.lineTo(-R * 0.3, -R * 0.22);
      g.lineTo(-R * 0.05, R * 0.14);
      g.lineTo(R * 0.34, -R * 0.12);
      g.lineTo(R * 0.7, R * 0.1);
      g.stroke();
      g.restore();
    }
  });
}

/** 喷吐者的酸液 (敌方)。SPEC 7 M3: 敌方的东西一律红 / 紫色警示 —— 玩家自己的毒镖和毒雾是绿色的, 不能混。 */
function spitSet(r) {
  const R = r * 1.25;
  return lazyRotSet(16, [-R * 2.3, -R * 1.25, R * 1.25, R * 1.25], (g) => {
    g.beginPath();
    g.moveTo(-R * 2.2, 0);
    g.quadraticCurveTo(-R * 0.6, -R * 1.05, R * 0.3, -R * 0.98);
    g.arc(R * 0.1, 0, R, -1.37, 1.37);
    g.quadraticCurveTo(-R * 0.6, R * 1.05, -R * 2.2, 0);
    g.closePath();
    const gr = g.createRadialGradient(R * 0.2, -R * 0.3, R * 0.1, 0, 0, R * 1.4);
    gr.addColorStop(0, '#ffd0f4');
    gr.addColorStop(0.4, '#e23ad0');
    gr.addColorStop(1, '#6a0f8a');
    g.fillStyle = gr;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(1.8, R * 0.22);
    g.strokeStyle = '#2a0636';
    g.stroke();
    g.fill();
    // 里面翻滚的毒泡
    g.fillStyle = 'rgba(255,90,120,0.85)';
    g.beginPath();
    g.arc(-R * 0.2, R * 0.3, R * 0.26, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.beginPath();
    g.arc(R * 0.38, -R * 0.36, R * 0.2, 0, TAU);
    g.fill();
  });
}

function bossorbFrame(r, frame) {
  const R = r * 1.25;
  return makeSprite(R * 2 + 10, R * 2 + 10, (g) => {
    const gr = g.createRadialGradient(0, 0, R * 0.05, 0, 0, R);
    gr.addColorStop(0, '#ffe6da');
    gr.addColorStop(0.22, '#ff8a6a');
    gr.addColorStop(0.55, '#ff2a2a');
    gr.addColorStop(1, '#5a0014');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.fill();
    g.lineWidth = Math.max(2, R * 0.18);
    g.strokeStyle = '#2a0010';
    g.stroke();
    g.strokeStyle = frame ? 'rgba(255,230,200,0.95)' : 'rgba(255,160,120,0.9)';
    g.lineWidth = Math.max(1, R * 0.1);
    g.beginPath();
    g.arc(0, 0, R * (frame ? 0.7 : 0.56), 0, TAU);
    g.stroke();
  });
}

// ================================================================ 图层

export function createProjectileLayer(particles) {
  const cache = new SpriteCache();
  /** 渲染端自己记的弹体状态 (出生位置、发射粒子的节拍) */
  /** @type {WeakMap<object, {x0: number, y0: number, seed: number}>} */
  const track = new WeakMap();
  /** @type {Record<string, any[]>} */
  const buckets = {};
  const order = [];
  let drawn = 0;

  function info(p) {
    let o = track.get(p);
    if (!o) {
      o = { x0: p.x, y0: p.y, seed: Math.random() };
      track.set(p, o);
    }
    return o;
  }

  // ---- 每个 kind: add(v, list, dt, state) 画发光部分 (柔光贴进发光层 v.g, 细线直接在主画布上 'lighter'),
  //                body(v, list, dt, state) 画本体 ('source-over')
  const KINDS = {
    skull: {
      add(v, list) {
        const gv = v.g, gctx = gv.ctx, t = v.t;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const o = info(p);
          const sp = cache.get('skull' + Math.round(p.r), () => skullSprites(Math.round(p.r)));
          // 尾巴不能比已经飞出的距离长, 否则会从车的另一侧穿出去
          const dist = Math.hypot(p.x - o.x0, p.y - o.y0) + 30;
          let li = 0;
          while (li < SKULL_TAILS.length - 1 && dist > SKULL_TAILS[li + 1]) li++;
          // 快消失时整体淡出; 平时亮度轻轻起伏
          gctx.globalAlpha = p.life < 0.25 ? Math.max(0, p.life / 0.25) : 0.86 + 0.14 * Math.sin(t * 17 + o.seed * 40);
          gblitRot(gv, sp.tails[li], p.angle, p.x, p.y);
        }
        gctx.globalAlpha = 1;
      },
      body(v, list, dt) {
        const { ctx, S, offX, offY, t } = v;
        const wisp = Math.min(7, 500 / list.length);
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const o = info(p);
          const sp = cache.get('skull' + Math.round(p.r), () => skullSprites(Math.round(p.r)));
          // 半透明的幽灵: 透明度轻轻起伏
          const a = 0.8 + 0.1 * Math.sin(t * 11 + o.seed * 30);
          ctx.globalAlpha = p.life < 0.25 ? Math.max(0, p.life / 0.25) * a : a;
          blit(ctx, sp.heads.get(p.angle), p.x * S + offX, p.y * S + offY);
          // 尾巴里飘散的魂火 (骷髅很多时每个少出一点, 总量封顶在每秒 500 颗左右)
          if (dt > 0 && Math.random() < wisp * dt) {
            const back = 20 + Math.random() * 90;
            const ca = Math.cos(p.angle), sa = Math.sin(p.angle);
            particles.spawn(P_GLOW, p.x - ca * back + (Math.random() - 0.5) * 22, p.y - sa * back + (Math.random() - 0.5) * 22,
              p.vx * 0.25 + (Math.random() - 0.5) * 40, p.vy * 0.25 + (Math.random() - 0.5) * 40, 0.3 + Math.random() * 0.3, 6 + Math.random() * 5, 1, '#4ff0d0', 2);
          }
        }
        ctx.globalAlpha = 1;
      },
    },

    bullet: {
      body(v, list) {
        const { ctx, S, offX, offY } = v;
        const set = cache.get('bullet', bulletSet);
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          blit(ctx, set.get(p.angle), p.x * S + offX, p.y * S + offY);
        }
      },
    },

    missile: {
      add(v, list) {
        const h = cache.get('missileHalo', () => halo(26, '#ff9a3a', 0.55));
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          gblit(v.g, h, p.x - Math.cos(p.angle) * 16, p.y - Math.sin(p.angle) * 16);
        }
      },
      body(v, list, dt) {
        const { ctx, S, offX, offY, t } = v;
        const sets = cache.get('missile', () => [missileSet(0), missileSet(1)]);
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const o = info(p);
          blit(ctx, sets[((t * 22 + o.seed * 9) | 0) & 1].get(p.angle), p.x * S + offX, p.y * S + offY);
          if (dt > 0 && Math.random() < 34 * dt) {
            const ca = Math.cos(p.angle), sa = Math.sin(p.angle);
            particles.spawn(P_SMOKE, p.x - ca * 24, p.y - sa * 24, -ca * 30 + (Math.random() - 0.5) * 30, -sa * 30 + (Math.random() - 0.5) * 30,
              0.42, 5, 13, Math.random() < 0.5 ? '#c9ccd2' : '#8e939c', 1.5);
          }
        }
      },
    },

    dart: {
      body(v, list, dt) {
        const { ctx, S, offX, offY } = v;
        const set = cache.get('dart', dartSet);
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          blit(ctx, set.get(p.angle), p.x * S + offX, p.y * S + offY);
          if (dt > 0 && Math.random() < 14 * dt) {
            particles.spawn(P_GLOW, p.x, p.y, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, 0.3, 4.5, 1, '#8be04a', 1);
          }
        }
      },
    },

    orb: {
      add(v, list) {
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          gblit(v.g, cache.get('orbHalo' + rk, () => halo(rk * 2.9, '#a45cff', 0.6)), p.x, p.y);
        }
      },
      body(v, list, dt) {
        const { ctx, S, offX, offY, t } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          const frames = cache.get('orb' + rk, () => [orbFrame(rk, 0), orbFrame(rk, 1), orbFrame(rk, 2)]);
          blit(ctx, frames[((t * 14) | 0) % 3], p.x * S + offX, p.y * S + offY);
          if (dt > 0 && Math.random() < 16 * dt) {
            particles.spawn(P_GLOW, p.x + (Math.random() - 0.5) * p.r, p.y + (Math.random() - 0.5) * p.r, -p.vx * 0.12, -p.vy * 0.12, 0.28, p.r * 0.7, 1, '#c58bff', 0);
          }
        }
      },
    },

    snowball: {
      body(v, list, dt) {
        const { ctx, S, offX, offY } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          blit(ctx, cache.get('snow' + rk, () => snowballSprite(rk)), p.x * S + offX, (p.y - 6) * S + offY);
          if (dt > 0 && Math.random() < 22 * dt) {
            particles.spawn(P_GLOW, p.x + (Math.random() - 0.5) * 12, p.y + (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 50, (Math.random() - 0.5) * 50 + 20, 0.4, 4, 1, '#dff4ff', 1);
          }
        }
      },
    },

    blade: {
      add(v, list, dt, state) {
        // 风刃后面的弧形残影: 绕着汽车转的画成圆弧, 其他的画成直线
        const { ctx, S, offX, offY } = v;
        const pl = state.player;
        ctx.setTransform(S, 0, 0, S, offX, offY);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(185,245,224,0.3)';
        for (let pass = 0; pass < 2; pass++) {
          ctx.lineWidth = pass ? 5 : 15;
          ctx.beginPath();
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            const sp = Math.hypot(p.vx, p.vy);
            if (sp < 1) continue;
            const rx = p.x - pl.x, ry = p.y - pl.y;
            const orbit = Math.hypot(rx, ry);
            if (p.manual && orbit > 20) {
              const a = Math.atan2(ry, rx);
              const ccw = rx * p.vy - ry * p.vx < 0;
              const sweep = Math.min(1.1, (sp / orbit) * (pass ? 0.3 : 0.2));
              ctx.moveTo(p.x, p.y);
              ctx.arc(pl.x, pl.y, orbit, a, a + (ccw ? sweep : -sweep), !ccw);
            } else {
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(p.x - (p.vx / sp) * 46, p.y - (p.vy / sp) * 46);
            }
          }
          ctx.stroke();
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        void dt;
      },
      body(v, list) {
        const { ctx, S, offX, offY, t } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          const set = cache.get('blade' + rk, () => bladeSet(rk));
          const o = info(p);
          blit(ctx, set.get(t * 19 + o.seed * 6), p.x * S + offX, p.y * S + offY);
        }
      },
    },

    iceorb: {
      add(v, list) {
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          gblit(v.g, cache.get('iceHalo' + rk, () => halo(rk * 3, '#7fd0ff', 0.55)), p.x, p.y);
        }
      },
      body(v, list, dt) {
        const { ctx, S, offX, offY, t } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          const frames = cache.get('ice' + rk, () => [iceorbFrame(rk, 0), iceorbFrame(rk, 1), iceorbFrame(rk, 2)]);
          const o = info(p);
          blit(ctx, frames[((t * 10 + o.seed * 3) | 0) % 3], p.x * S + offX, p.y * S + offY);
          if (dt > 0 && Math.random() < 24 * dt) {
            particles.spawn(P_GLOW, p.x + (Math.random() - 0.5) * 14, p.y + (Math.random() - 0.5) * 14, -p.vx * 0.1 + (Math.random() - 0.5) * 40, -p.vy * 0.1 + (Math.random() - 0.5) * 40, 0.45, 5.5, 1, '#bfe9ff', 1);
          }
        }
      },
    },

    thunderorb: {
      add(v, list) {
        const { ctx, S, offX, offY } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          gblit(v.g, cache.get('thHalo' + rk, () => halo(rk * 2.7, '#ffe14a', 0.6)), p.x, p.y);
        }
        // 噼啪乱跳的电弧, 每帧重新随机
        ctx.setTransform(S, 0, 0, S, offX, offY);
        ctx.lineJoin = 'bevel';
        ctx.lineCap = 'round';
        // 游戏里同时最多几个雷电球, 每个 5 条电弧; 数量反常地多时减少每个球的电弧数, 总数封顶
        const arcs = Math.max(1, Math.min(5, Math.floor(40 / list.length)));
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass ? 'rgba(255,255,255,0.95)' : 'rgba(255,225,74,0.55)';
          ctx.lineWidth = pass ? 1.6 : 5;
          ctx.beginPath();
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            const o = info(p);
            // 两趟要画同一组电弧: 用按帧取整的种子
            let s = ((v.frame * 2654435761) ^ ((o.seed * 1e9) | 0)) >>> 0;
            const rnd = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296);
            for (let k = 0; k < arcs; k++) {
              const a = rnd() * TAU;
              const len = p.r * (1.5 + rnd() * 1.1);
              let x = p.x + Math.cos(a) * p.r * 0.7, y = p.y + Math.sin(a) * p.r * 0.7;
              ctx.moveTo(x, y);
              for (let j = 1; j <= 4; j++) {
                const d = p.r * 0.7 + ((len - p.r * 0.7) * j) / 4;
                const aa = a + (rnd() - 0.5) * 0.8;
                x = p.x + Math.cos(aa) * d;
                y = p.y + Math.sin(aa) * d;
                ctx.lineTo(x, y);
              }
            }
          }
          ctx.stroke();
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      },
      body(v, list) {
        const { ctx, S, offX, offY } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          blit(ctx, cache.get('th' + rk, () => thunderorbSprite(rk)), p.x * S + offX, p.y * S + offY);
        }
      },
    },

    // ---- 敌方弹 (core 的 enemyShot): 喷吐者的酸液、Boss 的弹幕
    spit: {
      add(v, list) {
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          gblit(v.g, cache.get('spitHalo' + rk, () => halo(rk * 2.4, '#e23ad0', 0.5)), p.x, p.y);
        }
      },
      body(v, list) {
        const { ctx, S, offX, offY } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          blit(ctx, cache.get('spit' + rk, () => spitSet(rk)).get(p.angle), p.x * S + offX, p.y * S + offY);
        }
      },
    },
    bossorb: {
      add(v, list) {
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          gblit(v.g, cache.get('bossHalo' + rk, () => halo(rk * 2.6, '#ff3b30', 0.6)), p.x, p.y);
        }
      },
      body(v, list) {
        const { ctx, S, offX, offY, t } = v;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const rk = Math.round(p.r);
          const frames = cache.get('boss' + rk, () => [bossorbFrame(rk, 0), bossorbFrame(rk, 1)]);
          blit(ctx, frames[((t * 8) | 0) & 1], p.x * S + offX, p.y * S + offY);
        }
      },
    },
  };

  /** 兜底: 不认识的 kind → 元素颜色的圆; 带 hostile 的一律画成红色 (SPEC 7 M3) */
  function fallbackBody(v, list) {
    const { ctx, S, offX, offY } = v;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const r = Math.max(2, (Number(p.r) || 8) * S);
      const c = p.hostile ? '#ff3b6a' : elementColor(p.element, '#ffffff');
      ctx.beginPath();
      ctx.arc(p.x * S + offX, p.y * S + offY, r, 0, TAU);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.22);
      ctx.strokeStyle = p.hostile ? '#2a0636' : shade(c, -0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x * S + offX - r * 0.3, p.y * S + offY - r * 0.3, r * 0.3, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fill();
    }
  }

  return {
    get drawn() {
      return drawn;
    },
    /** 认识的 kind 列表 (自查用) */
    kinds: Object.keys(KINDS),
    /** 分桶 + 视野裁剪。每帧在 drawAdd / drawBody 之前调用一次。 */
    prepare(v, state) {
      const { S, offX, offY, pw, ph } = v;
      for (let i = 0; i < order.length; i++) buckets[order[i]].length = 0;
      const list = state.projectiles;
      drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.dead) continue;
        const sx = p.x * S + offX, sy = p.y * S + offY;
        // 彗尾很长, 骷髅的裁剪边距放大
        const m = (p.kind === 'skull' ? 270 : 70) * S;
        if (!(sx >= -m && sx <= pw + m && sy >= -m && sy <= ph + m)) continue; // 视野外, 或坐标不是数
        // 不认识的 kind, 或者半径不是一个正常的数 (贴图按半径生成): 走兜底
        const k = typeof p.kind === 'string' && KINDS.hasOwnProperty(p.kind) && p.r > 0 && p.r <= 120 ? p.kind : '?';
        let b = buckets[k];
        if (!b) {
          b = buckets[k] = [];
          order.push(k);
        }
        b.push(p);
        drawn++;
      }
    },
    /** 'lighter' 那一趟 */
    drawAdd(v, state, dt) {
      for (let i = 0; i < order.length; i++) {
        const k = order[i];
        const b = buckets[k];
        if (b.length && k !== '?' && KINDS[k].add) KINDS[k].add(v, b, dt, state);
      }
    },
    /** 'source-over' 那一趟 */
    drawBody(v, state, dt) {
      for (let i = 0; i < order.length; i++) {
        const k = order[i];
        const b = buckets[k];
        if (!b.length) continue;
        if (k === '?') fallbackBody(v, b);
        else KINDS[k].body(v, b, dt, state);
      }
    },
  };
}

