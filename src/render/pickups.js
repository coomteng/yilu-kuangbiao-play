// 掉落物: 经验晶体 (按面值分小 / 中 / 大三种颜色)、金币、血包、磁铁、炸弹。都是预渲染精灵。
import { TAU, makeSprite, SpriteCache, blit } from './util.js';

function gem(size, c0, c1, c2) {
  return makeSprite(size * 2 + 8, size * 2.6 + 8, (g) => {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0, size * 1.15, size * 0.7, size * 0.24, 0, 0, TAU);
    g.fill();
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(0, -size * 1.15);
    g.lineTo(size * 0.82, -size * 0.1);
    g.lineTo(0, size * 1.05);
    g.lineTo(-size * 0.82, -size * 0.1);
    g.closePath();
    g.fillStyle = c1;
    g.lineWidth = Math.max(1.4, size * 0.22);
    g.strokeStyle = c2;
    g.stroke();
    g.fill();
    g.fillStyle = c0;
    g.beginPath();
    g.moveTo(0, -size * 1.15);
    g.lineTo(-size * 0.82, -size * 0.1);
    g.lineTo(0, -size * 0.1);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath();
    g.moveTo(0, -size * 0.1);
    g.lineTo(size * 0.82, -size * 0.1);
    g.lineTo(0, size * 1.05);
    g.closePath();
    g.globalAlpha = 0.25;
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(-size * 0.28, -size * 0.5, size * 0.14, 0, TAU);
    g.fill();
  });
}

function coin(frame) {
  const sx = [1, 0.72, 0.36, 0.72][frame];
  return makeSprite(30, 34, (g) => {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0, 12, 8, 3, 0, 0, TAU);
    g.fill();
    g.scale(sx, 1);
    g.beginPath();
    g.arc(0, 0, 9.5, 0, TAU);
    g.fillStyle = '#f7c531';
    g.lineWidth = 2.2;
    g.strokeStyle = '#7a4a00';
    g.stroke();
    g.fill();
    g.beginPath();
    g.arc(0, 0, 6, 0, TAU);
    g.lineWidth = 1.6;
    g.strokeStyle = '#c98a10';
    g.stroke();
    g.fillStyle = '#fff3b0';
    g.beginPath();
    g.ellipse(-3, -4, 3, 1.6, -0.6, 0, TAU);
    g.fill();
  });
}

function heal() {
  return makeSprite(44, 44, (g) => {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0, 16, 14, 4.5, 0, 0, TAU);
    g.fill();
    g.lineJoin = 'round';
    g.beginPath();
    g.rect(-14, -11, 28, 24);
    g.fillStyle = '#f4f6f8';
    g.lineWidth = 2.6;
    g.strokeStyle = '#3a1418';
    g.stroke();
    g.fill();
    g.fillStyle = '#d9dde2';
    g.fillRect(-14, 7, 28, 6);
    g.fillStyle = '#3a1418';
    g.fillRect(-6, -15, 12, 5);
    g.fillStyle = '#e8343c';
    g.fillRect(-3.5, -8, 7, 17);
    g.fillRect(-9, -3, 18, 7);
  });
}

function magnet() {
  return makeSprite(46, 46, (g) => {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0, 17, 13, 4, 0, 0, TAU);
    g.fill();
    g.rotate(-0.5);
    g.lineCap = 'butt';
    g.strokeStyle = '#2a0a10';
    g.lineWidth = 13;
    g.beginPath();
    g.arc(0, -2, 10, Math.PI, 0);
    g.lineTo(10, 12);
    g.moveTo(-10, -2);
    g.lineTo(-10, 12);
    g.stroke();
    g.strokeStyle = '#e8343c';
    g.lineWidth = 8.5;
    g.beginPath();
    g.arc(0, -2, 10, Math.PI, 0);
    g.lineTo(10, 6);
    g.moveTo(-10, -2);
    g.lineTo(-10, 6);
    g.stroke();
    g.fillStyle = '#eef2f6';
    g.fillRect(-14.2, 6, 8.5, 5.5);
    g.fillRect(5.8, 6, 8.5, 5.5);
    g.strokeStyle = 'rgba(255,255,255,0.6)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(0, -2, 12, Math.PI * 1.15, Math.PI * 1.6);
    g.stroke();
  });
}

function bomb() {
  return makeSprite(46, 50, (g) => {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(0, 17, 13, 4, 0, 0, TAU);
    g.fill();
    g.strokeStyle = '#8a6a3a';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(5, -11);
    g.quadraticCurveTo(12, -18, 9, -21);
    g.stroke();
    g.fillStyle = '#ffd24a';
    g.beginPath();
    g.arc(9, -21, 3.6, 0, TAU);
    g.fill();
    g.fillStyle = '#ff7a2f';
    g.beginPath();
    g.arc(9, -21, 2, 0, TAU);
    g.fill();
    g.fillStyle = '#3a3f48';
    g.fillRect(0, -15, 9, 6);
    g.beginPath();
    g.arc(0, 2, 13, 0, TAU);
    g.fillStyle = '#23262d';
    g.lineWidth = 2.6;
    g.strokeStyle = '#07080a';
    g.stroke();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.beginPath();
    g.ellipse(-5, -4, 4.5, 2.6, -0.7, 0, TAU);
    g.fill();
    // 骷髅标记 = 清屏
    g.fillStyle = '#ff5a4a';
    g.beginPath();
    g.arc(1, 3, 4.6, 0, TAU);
    g.fill();
  });
}

export function createPickupLayer() {
  const cache = new SpriteCache();
  let drawn = 0;
  return {
    get drawn() {
      return drawn;
    },
    draw(v, state) {
      const { ctx, S, offX, offY, pw, ph, t } = v;
      const list = state.pickups;
      if (!list) return;
      const xpS = cache.get('xp0', () => gem(5.5, '#c8fbff', '#3fd0ff', '#0b4f7a'));
      const xpM = cache.get('xp1', () => gem(7.5, '#d8ffc8', '#5fe04a', '#14561a'));
      const xpL = cache.get('xp2', () => gem(10, '#f6d8ff', '#c05cff', '#4a147a'));
      const coins = cache.get('coin', () => [coin(0), coin(1), coin(2), coin(3)]);
      const m = 30 * S;
      const bobAmp = 2.5 * S;
      drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const sx = p.x * S + offX, sy = p.y * S + offY;
        if (sx < -m || sx > pw + m || sy < -m || sy > ph + m) continue;
        drawn++;
        const ph0 = p.x * 0.05 + p.y * 0.03;
        switch (p.kind) {
          case 'xp':
            blit(ctx, p.value >= 20 ? xpL : p.value >= 5 ? xpM : xpS, sx, sy + Math.sin(t * 4 + ph0) * bobAmp * 0.6);
            break;
          case 'coin':
            blit(ctx, coins[((t * 7 + ph0) | 0) & 3], sx, sy);
            break;
          case 'heal':
            blit(ctx, cache.get('heal', heal), sx, sy + Math.sin(t * 3 + ph0) * bobAmp);
            break;
          case 'magnet':
            blit(ctx, cache.get('magnet', magnet), sx, sy + Math.sin(t * 3 + ph0) * bobAmp);
            break;
          case 'bomb':
            blit(ctx, cache.get('bomb', bomb), sx, sy + Math.sin(t * 3 + ph0) * bobAmp);
            break;
          default:
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(Math.round(sx - 3 * S), Math.round(sy - 3 * S), Math.round(6 * S), Math.round(6 * S));
            break;
        }
      }
    },
  };
}
