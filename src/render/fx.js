// 一次性特效 (SPEC 5.5 的 fx 事件) 和区域 (zone) 的画法。
//   fx:   explosion / frostburst / bolt / flame / beam / chain / ring   + 兜底 (元素色的圆环)
//   zone: poisoncloud; 敌方的预警圈 danger (SPEC 7 M3, 带 hostile → 红色) + 兜底 (元素色的半透明圆)
// 发光的部分都在 'lighter' 那一趟里画; 用到的光晕是预渲染的精灵, 路径只做纯色填充 / 描边, 不在每帧创建渐变。
import { TAU, makeSprite, SpriteCache, blit, gblitScaled, rgba, elementColor, mulberry32, fin, pos } from './util.js';
import { P_GLOW, P_SMOKE, P_SQUARE } from './particles.js';

const MAX_FX = 180;

const LIFE = { explosion: 0.42, frostburst: 0.5, bolt: 0.26, flame: 0.3, beam: 0.3, chain: 0.2, ring: 0.45 };

/** 一条锯齿闪电: 在 (x1,y1)-(x2,y2) 之间插入带随机偏移的点, 写进 out (扁平的 [x,y,...]) */
function jagged(out, x1, y1, x2, y2, rnd, amp, segLen = 34) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const n = Math.max(2, Math.min(48, Math.round(len / segLen)));
  const nx = -dy / len, ny = dx / len;
  out.push(x1, y1);
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const off = (rnd() - 0.5) * 2 * amp * Math.min(1, len / 120);
    out.push(x1 + dx * u + nx * off, y1 + dy * u + ny * off);
  }
  out.push(x2, y2);
}

function strokePolys(ctx, polys) {
  ctx.beginPath();
  for (let k = 0; k < polys.length; k++) {
    const p = polys[k];
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
  }
  ctx.stroke();
}

export function createFxLayer(particles) {
  /** @type {any[]} */
  const list = [];
  const sprites = new SpriteCache();
  /** @type {WeakMap<object, {life0: number, seed: number}>} */
  const zoneInfo = new WeakMap();
  const rnd = mulberry32(99);

  /** 归一化的光晕贴图 (128×128 像素), 画的时候缩放着贴进半分辨率的发光层 —— 数量少, 缩放贴图的开销可以接受 */
  function glow(key, stops) {
    return sprites.get('glow' + key, () =>
      makeSprite(128, 128, (g) => {
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, 64);
        for (const [o, c] of stops) gr.addColorStop(o, c);
        g.fillStyle = gr;
        g.fillRect(-64, -64, 128, 128);
      }, 1),
    );
  }
  const fireGlow = () => glow('fire', [[0, 'rgba(255,255,235,1)'], [0.25, 'rgba(255,214,110,0.95)'], [0.55, 'rgba(255,110,30,0.6)'], [1, 'rgba(200,30,0,0)']]);
  const evilGlow = () => glow('evil', [[0, 'rgba(255,240,255,1)'], [0.25, 'rgba(255,120,150,0.95)'], [0.55, 'rgba(210,30,90,0.6)'], [1, 'rgba(90,0,60,0)']]);
  const iceGlow = () => glow('ice', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(190,236,255,0.85)'], [0.6, 'rgba(110,190,255,0.45)'], [1, 'rgba(60,130,230,0)']]);
  const boltGlow = () => glow('bolt', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,244,150,0.9)'], [0.6, 'rgba(255,214,60,0.4)'], [1, 'rgba(255,190,0,0)']]);
  const beamGlow = () => glow('beam', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(232,190,255,0.9)'], [0.6, 'rgba(170,100,255,0.45)'], [1, 'rgba(110,40,220,0)']]);

  /** 以 (wx, wy) 为中心、半径 r (世界单位) 往发光层贴一张归一化光晕 */
  function drawGlow(v, sp, wx, wy, r) {
    gblitScaled(v.g, sp, wx, wy, r * 2);
  }

  function cloudSprite(rk) {
    return sprites.get('cloud' + rk, () => {
      const r = rk;
      const rr = mulberry32(rk * 13 + 5);
      return makeSprite(r * 2.3, r * 2.3, (g) => {
        // 底: 半透明的毒绿, 边缘渐隐
        const gr = g.createRadialGradient(0, 0, r * 0.15, 0, 0, r * 1.05);
        gr.addColorStop(0, 'rgba(150,235,80,0.5)');
        gr.addColorStop(0.7, 'rgba(96,190,50,0.4)');
        gr.addColorStop(1, 'rgba(60,150,40,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, r * 1.05, 0, TAU);
        g.fill();
        // 一团团的雾
        for (let i = 0; i < 16; i++) {
          const a = rr() * TAU, d = Math.sqrt(rr()) * r * 0.78, s = r * (0.16 + rr() * 0.2);
          const pg = g.createRadialGradient(Math.cos(a) * d, Math.sin(a) * d, 0, Math.cos(a) * d, Math.sin(a) * d, s);
          pg.addColorStop(0, i % 3 ? 'rgba(190,255,120,0.34)' : 'rgba(110,60,170,0.26)');
          pg.addColorStop(1, 'rgba(120,220,70,0)');
          g.fillStyle = pg;
          g.beginPath();
          g.arc(Math.cos(a) * d, Math.sin(a) * d, s, 0, TAU);
          g.fill();
        }
        // 虚线边界: 让玩家看清范围
        g.setLineDash([r * 0.16, r * 0.12]);
        g.lineWidth = Math.max(1.5, r * 0.035);
        g.strokeStyle = 'rgba(190,255,120,0.6)';
        g.beginPath();
        g.arc(0, 0, r * 0.97, 0, TAU);
        g.stroke();
      });
    });
  }

  function push(f) {
    if (list.length >= MAX_FX) list.shift();
    list.push(f);
  }

  /** 把一个 fx 事件变成一条特效记录。返回建议的震屏强度 (0 = 不震)。 */
  function spawn(ev, inView) {
    const kind = ev.kind;
    const x = fin(ev.x), y = fin(ev.y);
    const f = { kind, x, y, age: 0, life: LIFE[kind] || 0.4, seed: (rnd() * 1e9) | 0, polys: null, r: pos(ev.r, 0, 2000), color: '' };
    let shake = 0;
    switch (kind) {
      case 'explosion': {
        const r = f.r || 70;
        f.r = r;
        f.hostile = !!ev.hostile;
        if (inView) {
          const n = Math.min(14, 5 + Math.round(r / 14));
          for (let i = 0; i < n; i++) {
            const a = rnd() * TAU, sp = (0.6 + rnd() * 1.3) * r * 2.2;
            particles.spawn(P_GLOW, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.25 + rnd() * 0.3, 7 + rnd() * 6, 1, f.hostile ? '#ff5a8a' : rnd() < 0.5 ? '#ffb03a' : '#ff6a1f', 4);
          }
          for (let i = 0; i < 4; i++) {
            const a = rnd() * TAU, d = rnd() * r * 0.5;
            particles.spawn(P_SMOKE, x + Math.cos(a) * d, y + Math.sin(a) * d, Math.cos(a) * 30, Math.sin(a) * 30 - 24, 0.6 + rnd() * 0.4, r * 0.2, r * 0.42, i % 2 ? '#5b5f68' : '#3c3f47', 1);
          }
          shake = Math.min(7, r / 22) * (f.hostile ? 1.6 : 1);
        }
        break;
      }
      case 'frostburst': {
        const r = f.r || 90;
        f.r = r;
        // 冰刺的角度和长度
        const spikes = [];
        const n = 9 + ((rnd() * 4) | 0);
        for (let i = 0; i < n; i++) spikes.push((i / n) * TAU + rnd() * 0.3, 0.55 + rnd() * 0.45);
        f.polys = spikes;
        if (inView) {
          for (let i = 0; i < 10; i++) {
            const a = rnd() * TAU, sp = (0.5 + rnd()) * r * 1.6;
            particles.spawn(P_GLOW, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.4 + rnd() * 0.3, 6 + rnd() * 4, 1, i % 2 ? '#dff4ff' : '#8fdcff', 3);
          }
          for (let i = 0; i < 6; i++) {
            const a = rnd() * TAU, sp = (0.4 + rnd()) * r * 1.2;
            particles.spawn(P_SQUARE, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.5 + rnd() * 0.3, 3, 0.5, '#e8f8ff', 3);
          }
        }
        break;
      }
      case 'bolt': {
        // 从画面上方劈到 (x, y): 一条主干 + 两三条分叉
        const r2 = mulberry32(f.seed);
        const main = [];
        const topX = x + (r2() - 0.5) * 220, topY = y - 760;
        jagged(main, topX, topY, x, y, r2, 46, 60);
        const polys = [main];
        const branches = 2 + ((r2() * 2) | 0);
        for (let b = 0; b < branches; b++) {
          const i = 2 * (2 + ((r2() * (main.length / 2 - 4)) | 0));
          const bx = main[i], by = main[i + 1];
          const br = [];
          jagged(br, bx, by, bx + (r2() - 0.5) * 220, by + 60 + r2() * 130, r2, 22, 40);
          polys.push(br);
        }
        f.polys = polys;
        if (inView) {
          for (let i = 0; i < 8; i++) {
            const a = rnd() * TAU, sp = 120 + rnd() * 260;
            particles.spawn(P_GLOW, x, y, Math.cos(a) * sp, Math.sin(a) * sp * 0.7, 0.2 + rnd() * 0.25, 5.5, 1, '#ffe94a', 4);
          }
          shake = 2.2;
        }
        break;
      }
      case 'flame': {
        const ang = fin(ev.angle);
        const len = pos(ev.length, 220, 2000);
        const half = pos(ev.halfAngle, 0.3, Math.PI);
        f.angle = ang;
        f.len = len;
        f.half = half;
        if (inView) {
          // 一团团往外喷的火: 近处亮黄, 远处橙红, 尽头是烟
          const n = 15;
          for (let i = 0; i < n; i++) {
            const a = ang + (rnd() - 0.5) * 2 * half * 0.92;
            const sp = len * (2.1 + rnd() * 1.5);
            const col = i % 5 === 0 ? '#fff0a0' : i % 2 ? '#ff9a2a' : '#ff5a1f';
            particles.spawn(P_GLOW, x + Math.cos(a) * 34, y + Math.sin(a) * 34, Math.cos(a) * sp, Math.sin(a) * sp, 0.26 + rnd() * 0.16, 9 + rnd() * 5, 24 + rnd() * 12, col, 3.2);
          }
          for (let i = 0; i < 2; i++) {
            const a = ang + (rnd() - 0.5) * 2 * half;
            particles.spawn(P_SMOKE, x + Math.cos(a) * len * 0.8, y + Math.sin(a) * len * 0.8, Math.cos(a) * 70, Math.sin(a) * 70 - 20, 0.5, 9, 22, '#3a3d45', 1);
          }
        }
        break;
      }
      case 'beam': {
        f.x2 = fin(ev.x2, x);
        f.y2 = fin(ev.y2, y);
        f.width = pos(ev.width, 26, 400);
        if (inView) {
          // 沿着光束撒几颗棱镜碎光
          const dx = f.x2 - x, dy = f.y2 - y;
          for (let i = 0; i < 12; i++) {
            const u = 0.04 + rnd() * 0.6;
            particles.spawn(P_GLOW, x + dx * u + (rnd() - 0.5) * f.width, y + dy * u + (rnd() - 0.5) * f.width, (rnd() - 0.5) * 120, (rnd() - 0.5) * 120, 0.3 + rnd() * 0.3, 5.5, 1, i % 3 ? '#c58bff' : '#8ff0ff', 2);
          }
          shake = 1.5;
        }
        break;
      }
      case 'chain': {
        const pts = Array.isArray(ev.points) ? ev.points : [];
        const r2 = mulberry32(f.seed);
        const polys = [];
        const nodes = [];
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1];
          if (!a || !b) continue;
          const ax = fin(a[0], NaN), ay = fin(a[1], NaN), bx = fin(b[0], NaN), by = fin(b[1], NaN);
          if (!(ax === ax && ay === ay && bx === bx && by === by)) continue; // 坐标不是数: 跳过这一段
          const poly = [];
          jagged(poly, ax, ay, bx, by, r2, 20, 30);
          polys.push(poly);
          nodes.push(bx, by);
          if (polys.length >= 40) break;
        }
        f.polys = polys;
        f.nodes = nodes;
        if (inView && nodes.length) {
          for (let i = 0; i < nodes.length && i < 12; i += 2) {
            const a = rnd() * TAU;
            particles.spawn(P_GLOW, nodes[i], nodes[i + 1], Math.cos(a) * 110, Math.sin(a) * 110, 0.22, 5, 1, '#fff3a0', 3);
          }
        }
        break;
      }
      case 'ring': {
        f.r = f.r || 80;
        f.life = Math.min(0.75, 0.3 + f.r / 1400);
        f.color = typeof ev.color === 'string' ? ev.color : f.r > 400 ? '#ffb45a' : '#4ff0d0';
        if (f.r > 400) shake = 9; // 清屏炸弹
        break;
      }
      default: {
        // 不认识的 kind: 元素色的圆环
        f.kind = '?';
        f.r = f.r || 50;
        f.color = elementColor(ev.element, '#ffffff');
        break;
      }
    }
    push(f);
    return shake;
  }

  function update(dt) {
    if (dt <= 0) return;
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      f.age += dt;
      if (f.age < f.life) list[w++] = f;
    }
    list.length = w;
  }

  /** 'lighter' 那一趟: 所有 fx */
  function drawAdd(v) {
    const { ctx, S, offX, offY, pw, ph } = v;
    const n = list.length;
    if (n === 0) return;
    const m = 320 * S;

    // 1. 光晕贴图 → 发光层
    const gctx = v.g.ctx;
    for (let i = 0; i < n; i++) {
      const f = list[i];
      const u = f.age / f.life;
      const sx = f.x * S + offX, sy = f.y * S + offY;
      switch (f.kind) {
        case 'explosion': {
          if (sx < -m || sx > pw + m || sy < -m || sy > ph + m) break;
          const grow = 0.45 + 0.75 * (1 - (1 - u) * (1 - u));
          gctx.globalAlpha = u < 0.25 ? 1 : Math.max(0, (1 - u) / 0.75);
          drawGlow(v, f.hostile ? evilGlow() : fireGlow(), f.x, f.y, f.r * grow * 1.25);
          break;
        }
        case 'frostburst': {
          if (sx < -m || sx > pw + m || sy < -m || sy > ph + m) break;
          gctx.globalAlpha = Math.max(0, 1 - u) * 0.8;
          drawGlow(v, iceGlow(), f.x, f.y, f.r * (0.6 + 0.6 * u));
          break;
        }
        case 'bolt': {
          if (sx < -m || sx > pw + m || sy < -m || sy > ph + m + 800 * S) break;
          gctx.globalAlpha = Math.max(0, 1 - u);
          drawGlow(v, boltGlow(), f.x, f.y, 70 + 40 * u);
          break;
        }
        case 'beam': {
          gctx.globalAlpha = Math.max(0, 1 - u * 1.4);
          drawGlow(v, beamGlow(), f.x, f.y, f.width * 2.2);
          break;
        }
        case 'chain': {
          const nodes = f.nodes;
          gctx.globalAlpha = Math.max(0, 1 - u);
          const sp = boltGlow();
          for (let k = 0; k < nodes.length; k += 2) drawGlow(v, sp, nodes[k], nodes[k + 1], 22);
          break;
        }
        default:
          break;
      }
    }
    gctx.globalAlpha = 1;

    // 2. 路径 (在世界坐标里画)
    ctx.setTransform(S, 0, 0, S, offX, offY);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const f = list[i];
      const u = f.age / f.life;
      const fade = Math.max(0, 1 - u);
      switch (f.kind) {
        case 'explosion': {
          // 冲击波环
          const rr = f.r * (0.3 + 0.75 * Math.sqrt(u));
          ctx.globalAlpha = fade * 0.9;
          ctx.strokeStyle = f.hostile ? '#ff7aa8' : '#ffd08a';
          ctx.lineWidth = Math.max(1.5, f.r * 0.14 * fade);
          ctx.beginPath();
          ctx.arc(f.x, f.y, rr, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'frostburst': {
          // 冰环 + 一圈向外刺出的冰凌
          const rr = f.r * (0.25 + 0.75 * (1 - (1 - u) * (1 - u)));
          ctx.globalAlpha = fade;
          ctx.strokeStyle = '#bfeaff';
          ctx.lineWidth = Math.max(1.5, f.r * 0.07);
          ctx.beginPath();
          ctx.arc(f.x, f.y, rr, 0, TAU);
          ctx.stroke();
          ctx.fillStyle = 'rgba(214,244,255,0.75)';
          const sp = f.polys;
          const grow = Math.min(1, u * 4);
          ctx.beginPath();
          for (let k = 0; k < sp.length; k += 2) {
            const a = sp[k], l = f.r * sp[k + 1] * grow;
            const ca = Math.cos(a), sa = Math.sin(a);
            const w = f.r * 0.085;
            ctx.moveTo(f.x + ca * f.r * 0.12 - sa * w, f.y + sa * f.r * 0.12 + ca * w);
            ctx.lineTo(f.x + ca * l, f.y + sa * l);
            ctx.lineTo(f.x + ca * f.r * 0.12 + sa * w, f.y + sa * f.r * 0.12 - ca * w);
          }
          ctx.fill();
          break;
        }
        case 'bolt': {
          ctx.globalAlpha = fade * 0.5;
          ctx.strokeStyle = '#ffd83a';
          ctx.lineWidth = 15;
          strokePolys(ctx, f.polys);
          ctx.globalAlpha = Math.min(1, fade * 1.6);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 4.5 * (0.5 + 0.5 * fade);
          strokePolys(ctx, f.polys);
          // 落点的环
          ctx.globalAlpha = fade;
          ctx.strokeStyle = '#fff3a0';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(f.x, f.y, 20 + 46 * u, (20 + 46 * u) * 0.55, 0, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'flame': {
          // 火焰的主体是粒子; 这里只垫一层扇形的底光
          const l = f.len * (0.55 + 0.45 * Math.min(1, u * 3));
          ctx.globalAlpha = fade * 0.2;
          ctx.fillStyle = '#ff8a2a';
          ctx.beginPath();
          ctx.moveTo(f.x + Math.cos(f.angle) * 26, f.y + Math.sin(f.angle) * 26);
          ctx.arc(f.x, f.y, l, f.angle - f.half, f.angle + f.half);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = fade * 0.2;
          ctx.fillStyle = '#ffe08a';
          ctx.beginPath();
          ctx.moveTo(f.x + Math.cos(f.angle) * 26, f.y + Math.sin(f.angle) * 26);
          ctx.arc(f.x, f.y, l * 0.62, f.angle - f.half * 0.6, f.angle + f.half * 0.6);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'beam': {
          const k = u < 0.15 ? u / 0.15 : fade / 0.85; // 先涨后收
          const w = f.width * Math.max(0.05, k);
          ctx.lineCap = 'butt';
          ctx.globalAlpha = 0.34 * Math.min(1, k * 1.5);
          ctx.strokeStyle = '#9a5cff';
          ctx.lineWidth = w * 2.1;
          ctx.beginPath();
          ctx.moveTo(f.x, f.y);
          ctx.lineTo(f.x2, f.y2);
          ctx.stroke();
          ctx.globalAlpha = 0.6 * Math.min(1, k * 1.5);
          ctx.strokeStyle = '#d7a8ff';
          ctx.lineWidth = w * 1.15;
          ctx.stroke();
          ctx.globalAlpha = Math.min(1, k * 1.6);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = w * 0.42;
          ctx.stroke();
          // 棱镜的色散: 两条错开的细彩线
          const dx = f.x2 - f.x, dy = f.y2 - f.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * w * 0.82, ny = (dx / len) * w * 0.82;
          ctx.globalAlpha = 0.6 * Math.min(1, k * 1.5);
          ctx.lineWidth = Math.max(1.2, w * 0.1);
          ctx.strokeStyle = '#7ff3ff';
          ctx.beginPath();
          ctx.moveTo(f.x + nx, f.y + ny);
          ctx.lineTo(f.x2 + nx, f.y2 + ny);
          ctx.stroke();
          ctx.strokeStyle = '#ff8ad8';
          ctx.beginPath();
          ctx.moveTo(f.x - nx, f.y - ny);
          ctx.lineTo(f.x2 - nx, f.y2 - ny);
          ctx.stroke();
          ctx.lineCap = 'round';
          break;
        }
        case 'chain': {
          ctx.globalAlpha = fade * 0.55;
          ctx.strokeStyle = '#ffd83a';
          ctx.lineWidth = 9;
          strokePolys(ctx, f.polys);
          ctx.globalAlpha = Math.min(1, fade * 1.7);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.6;
          strokePolys(ctx, f.polys);
          break;
        }
        case 'ring': {
          const e = 1 - (1 - u) * (1 - u);
          const rr = f.r * (0.15 + 0.85 * e);
          ctx.globalAlpha = fade * 0.4;
          ctx.strokeStyle = f.color;
          ctx.lineWidth = Math.max(6, f.r * 0.16) * (0.4 + 0.6 * fade);
          ctx.beginPath();
          ctx.arc(f.x, f.y, rr, 0, TAU);
          ctx.stroke();
          ctx.globalAlpha = fade;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(2, f.r * 0.035);
          ctx.beginPath();
          ctx.arc(f.x, f.y, rr, 0, TAU);
          ctx.stroke();
          break;
        }
        default: {
          const rr = f.r * (0.3 + 0.7 * u);
          ctx.globalAlpha = fade * 0.8;
          ctx.strokeStyle = f.color || '#ffffff';
          ctx.lineWidth = 5 * (0.4 + 0.6 * fade);
          ctx.beginPath();
          ctx.arc(f.x, f.y, rr, 0, TAU);
          ctx.stroke();
          break;
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** 区域: 画在地面上、怪的下面 (普通混合) */
  function drawZones(v, state, dt) {
    const { ctx, S, offX, offY, pw, ph, t } = v;
    const zones = state.zones;
    if (!zones || zones.length === 0) return;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (z.dead) continue;
      const r = pos(z.r, 40, 2000);
      const sx = z.x * S + offX, sy = z.y * S + offY;
      const m = r * S + 20;
      if (!(sx >= -m && sx <= pw + m && sy >= -m && sy <= ph + m)) continue; // 视野外, 或坐标不是数
      const life = fin(z.life, 1);
      let zi = zoneInfo.get(z);
      if (!zi) {
        zi = { life0: Math.max(0.001, pos(z.maxLife, 0, 1e6) || pos(z.life, 1, 1e6)), seed: Math.random() };
        zoneInfo.set(z, zi);
      }
      const age = zi.life0 - life;
      if (z.kind === 'poisoncloud' && r <= 320) {
        const rk = Math.max(20, Math.round(r / 5) * 5);
        const fadeIn = Math.min(1, age / 0.25), fadeOut = Math.min(1, life / 0.5);
        ctx.globalAlpha = Math.max(0, Math.min(fadeIn, fadeOut)) * (0.8 + 0.2 * Math.sin(t * 3 + zi.seed * 20));
        blit(ctx, cloudSprite(rk), sx, sy);
        ctx.globalAlpha = 1;
        // 冒泡
        if (dt > 0 && Math.random() < 5 * dt) {
          const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * r * 0.85;
          particles.spawn(P_GLOW, z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, 0, -26 - Math.random() * 30, 0.55, 5 + Math.random() * 4, 1, '#a6ee5a', 0);
        }
      } else if (z.kind === 'danger' || z.hostile) {
        // 敌方的预警圈: 红色外圈 + 随倒计时填满的内圈
        const prog = Math.max(0, Math.min(1, age / zi.life0));
        ctx.setTransform(S, 0, 0, S, offX, offY);
        ctx.globalAlpha = 0.16 + 0.1 * Math.sin(t * 22);
        ctx.fillStyle = '#ff2a2a';
        ctx.beginPath();
        ctx.arc(z.x, z.y, r, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 0.36;
        ctx.beginPath();
        ctx.arc(z.x, z.y, r * prog, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = '#ff5a4a';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(z.x, z.y, r, 0, TAU);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else {
        // 兜底: 元素色的半透明圆
        const c = elementColor(z.element, '#ffffff');
        ctx.setTransform(S, 0, 0, S, offX, offY);
        ctx.globalAlpha = Math.max(0, Math.min(1, life / 0.4));
        ctx.fillStyle = rgba(c, 0.2);
        ctx.beginPath();
        ctx.arc(z.x, z.y, r, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = rgba(c, 0.75);
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
  }

  return {
    spawn,
    update,
    drawAdd,
    drawZones,
    clear() {
      list.length = 0;
    },
    get count() {
      return list.length;
    },
    /** 认识的 kind (自查用) */
    kinds: Object.keys(LIFE),
    zoneKinds: ['poisoncloud', 'danger'],
  };
}
