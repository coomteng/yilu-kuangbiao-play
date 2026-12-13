// 自动玩的 bot (?autoplay=1 / __ylkb.setAutoPlay(true))。不碰 DOM, 只读 game.state。
// 做法: 每 0.1 秒给 16 个方向 + 原地不动打分 —— 离怪 / 敌方子弹 / 预警圈近扣分, 朝掉落物加分,
// 保持原方向和绕着怪群转各加一点分。三选一的策略见 choose() (SPEC M11)。

const TAU = Math.PI * 2;
const DIRS = [];
for (let i = 0; i < 16; i++) DIRS.push([Math.cos((i / 16) * TAU), Math.sin((i / 16) * TAU)]);

export function createAutoPlay({ think = 6 } = {}) {
  let counter = 0;
  let cur = { moveX: 0, moveY: 0 };
  let spin = 1;
  let lastHp = null;
  const near = [];
  const shots = [];
  const zones = [];

  function decide(state) {
    const p = state.player;
    const speed = (p.stats && p.stats.speed) || 230;
    const pr = p.r || 24;
    const T = 0.4;
    near.length = 0;
    shots.length = 0;
    zones.length = 0;
    let cx = 0, cy = 0, cw = 0;
    const enemies = state.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < 560 * 560) {
        near.push(e);
        const w = 1 / (d2 + 2500);
        cx += dx * w; cy += dy * w; cw += w;
      }
    }
    const projs = state.projectiles;
    for (let i = 0; i < projs.length; i++) {
      const s = projs[i];
      if (s.hostile && !s.dead && Math.abs(s.x - p.x) < 500 && Math.abs(s.y - p.y) < 500) shots.push(s);
    }
    const zs = state.zones;
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i];
      if (z.hostile && !z.dead) zones.push(z);
    }

    // 目标掉落物: 最近的 (血少时血包权重大)
    let tgt = null, tgtScore = Infinity, tgtW = 0;
    const hpFrac = p.hp / (p.maxHp || 1);
    const picks = state.pickups;
    for (let i = 0; i < picks.length; i++) {
      const g = picks[i];
      const d = Math.hypot(g.x - p.x, g.y - p.y);
      if (d > 650) continue;
      let w = 1.6;
      if (g.kind === 'heal') w = hpFrac < 0.6 ? 8 : 0.3;
      else if (g.kind === 'magnet' || g.kind === 'bomb') w = 3;
      else if (g.kind === 'coin') w = 1.4;
      const s = (d + 60) / w;
      if (s < tgtScore) { tgtScore = s; tgt = g; tgtW = w; }
    }
    let gx = 0, gy = 0;
    if (tgt) {
      const d = Math.hypot(tgt.x - p.x, tgt.y - p.y) || 1;
      gx = (tgt.x - p.x) / d; gy = (tgt.y - p.y) / d;
    }
    let ccx = 0, ccy = 0;
    if (cw > 0) { const d = Math.hypot(cx, cy) || 1; ccx = cx / d; ccy = cy / d; }
    const pl = Math.hypot(cur.moveX, cur.moveY);

    let best = -Infinity, bx = 0, by = 0;
    for (let i = 0; i <= DIRS.length; i++) {
      const ux = i < DIRS.length ? DIRS[i][0] : 0;
      const uy = i < DIRS.length ? DIRS[i][1] : 0;
      const qx = p.x + ux * speed * T, qy = p.y + uy * speed * T;
      let danger = 0;
      for (let k = 0; k < near.length; k++) {
        const e = near[k];
        const dist = Math.hypot(qx - e.x, qy - e.y);
        const frozen = e.frozenUntil > state.time;
        const adv = frozen ? 0 : Math.min(dist, (e.speed || 0) * T * 0.7);
        const gap = Math.max(dist - adv - (e.r || 12) - pr, 4);
        const w = e.boss ? 6 : e.elite ? 2.5 : e.type === 'exploder' ? 2 : 1;
        danger += (w * 10000) / (gap * gap);
      }
      for (let k = 0; k < shots.length; k++) {
        const s = shots[k];
        // 子弹在 T 秒内的轨迹上离落点最近的距离
        const vx = s.vx || 0, vy = s.vy || 0;
        const rx = qx - s.x, ry = qy - s.y;
        const vv = vx * vx + vy * vy;
        let t = vv > 0 ? (rx * vx + ry * vy) / vv : 0;
        if (t < 0) t = 0; else if (t > T * 1.5) t = T * 1.5;
        const gap = Math.max(Math.hypot(rx - vx * t, ry - vy * t) - (s.r || 8) - pr, 4);
        if (gap < 160) danger += 9000 / (gap * gap);
      }
      for (let k = 0; k < zones.length; k++) {
        const z = zones[k];
        const gap = Math.hypot(qx - z.x, qy - z.y) - z.r - pr * 0.5;
        if (gap < 30) danger += z.life < 0.7 ? 40 : 12;
      }
      let score = -danger;
      if (i === DIRS.length) score -= 0.6;
      if (tgt) score += tgtW * (ux * gx + uy * gy);
      if (pl > 0) score += 0.6 * ((ux * cur.moveX + uy * cur.moveY) / pl);
      if (cw > 0) score += 0.5 * spin * (ccx * uy - ccy * ux);
      if (score > best) { best = score; bx = ux; by = uy; }
    }
    // 被打了就换个绕圈方向, 免得一直往同一堆怪里蹭
    if (lastHp !== null && p.hp < lastHp - 0.5) spin = -spin;
    lastHp = p.hp;
    cur = { moveX: bx, moveY: by };
  }

  return {
    /** 每个模拟步调用一次 */
    input(state) {
      if (counter++ % think === 0) decide(state);
      return cur;
    },
    /**
     * 三选一 (SPEC M11, 取代 5.6 的"选第 0 个"): 融合 > 升已有武器 > 新武器 > 被动 (已有被动先于新被动)。
     * 同一档里: 已有武器取等级高的, 其余取第一个。与 dev/bot.js 的 chooseIndex 是同一个策略。
     */
    choose(choices) {
      if (!choices || !choices.length) return 0;
      const rank = (c) => {
        if (c.kind === 'fusion') return 0;
        if (c.kind === 'weapon') return c.isNew ? 2 : 1;
        return c.isNew ? 4 : 3;
      };
      let best = 0;
      for (let i = 1; i < choices.length; i++) {
        const ra = rank(choices[i]), rb = rank(choices[best]);
        if (ra < rb || (ra === rb && ra === 1 && (choices[i].level || 0) > (choices[best].level || 0))) best = i;
      }
      return best;
    },
    /** 新的一局: 全部状态归零, 同一个 seed 的自动局每次走法都一样 */
    reset() {
      counter = 0;
      cur = { moveX: 0, moveY: 0 };
      spin = 1;
      lastHp = null;
    },
  };
}
