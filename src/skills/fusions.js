// @ts-check
/**
 * 2 个融合技能 (SPEC 2.3)。结构同 weapons.js 的 WeaponImpl, 多一个 fusionOf。
 * 融合技能最高 3 级, 融合即 1 级 (SPEC 7 M4)。1 级的强度按"两个 3 级原技能之和"来定。
 */
import { TAU, alive, emitFx, cumulative } from './util.js';
import { frostBurst } from './weapons.js';

/** @typedef {import('./weapons.js').WeaponImpl & {fusionOf: [string, string]}} FusionImpl */

// ───────────────────────────── 追踪冰球 ─────────────────────────────

const OPT_ICE = Object.freeze({ element: 'ice', source: 'iceorb' });

/** @type {FusionImpl} */
const iceorb = {
  id: 'iceorb', name: '追踪冰球', glyph: '冰', color: '#8fdcff', element: 'ice',
  fusionOf: ['energyball', 'snowman'],
  desc: '发射追踪冰球, 命中后冻结敌人并爆开冰霜',
  levelDescs: [
    '每次 4 个追踪冰球, 命中冻结 1 秒并爆开冰霜',
    '每次 6 个冰球, 伤害与爆开范围提升',
    '极寒: 每次 8 个冰球, 冻结 1.6 秒, 爆开范围再扩大, 冷却缩短',
  ],
  levels: cumulative([
    { cd: 1.5, count: 4, dmg: 1.8, burst: 1.6, r: 110, freeze: 1.0, slow: 0.45, slowDur: 3 },
    { count: 6, dmg: 2.2, burst: 2.0, r: 125 },
    { cd: 1.2, count: 8, dmg: 2.6, burst: 2.4, r: 140, freeze: 1.6 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 700);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      // 向四周散开再追踪, 画面上是一朵绽开的冰花
      const a = aim + (i * TAU) / p.count;
      world.spawnProjectile({
        kind: 'iceorb', skill: 'iceorb', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 440, vy: Math.sin(a) * 440, angle: a, r: 13,
        damage: dmg, element: 'ice', pierce: 1, life: 3, homing: 6,
        data: { p, done: false },
        onHit: iceHit, onExpire: iceExpire,
      });
    }
    return true;
  },
};

function iceHit(world, proj, enemy) {
  if (proj.data.done) return;
  proj.data.done = true;
  const p = proj.data.p;
  if (alive(enemy)) world.applyStatus(enemy, 'freeze', p.freeze, 1);
  iceBurst(world, enemy.x, enemy.y, p, enemy);
}
function iceExpire(world, proj) {
  if (proj.data.done) return;
  proj.data.done = true;
  iceBurst(world, proj.x, proj.y, proj.data.p, null);
}
function iceBurst(world, x, y, p, exclude) {
  const atk = world.state.player.stats.attack;
  frostBurst(world, x, y, p.r, atk * p.burst, OPT_ICE, p.slow, p.slowDur, p.freeze, exclude);
}

// ───────────────────────────── 雷霆贯通 ─────────────────────────────

const OPT_TORB = Object.freeze({ element: 'lightning', source: 'thunderorb' });

/** @type {FusionImpl} */
const thunderorb = {
  id: 'thunderorb', name: '雷霆贯通', glyph: '霆', color: '#ffe94a', element: 'lightning',
  fusionOf: ['thunder', 'energyball'],
  desc: '射出贯穿全屏的雷电球, 沿途不断向周围敌人放电',
  levelDescs: [
    '射出 1 个贯穿全屏的雷电球, 沿途不断向 4 个敌人放电',
    '前后各 1 个雷电球, 伤害提升',
    '雷霆风暴: 3 个巨型雷电球, 每次向 6 个敌人放电, 放电范围扩大, 冷却缩短',
  ],
  levels: cumulative([
    { cd: 2.2, count: 1, dmg: 1.8, r: 28, zaps: 4, zapDmg: 1.1, zapR: 230, zapEvery: 0.2, shock: 2 },
    { count: 2, dmg: 2.0, zapDmg: 1.2 },
    { cd: 1.8, count: 3, dmg: 2.4, r: 34, zaps: 6, zapDmg: 1.5, zapR: 270 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 760);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      const a = aim + (i * TAU) / p.count;
      world.spawnProjectile({
        kind: 'thunderorb', skill: 'thunderorb', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 330, vy: Math.sin(a) * 330, angle: a, r: p.r,
        damage: dmg, element: 'lightning', pierce: Infinity, life: 3, homing: 0,
        hitInterval: 0.3,
        data: { p, t: p.zapEvery * 0.5 },
        update: torbUpdate, onHit: torbHit,
      });
    }
    return true;
  },
};

function torbHit(world, proj, enemy) {
  if (alive(enemy)) world.applyStatus(enemy, 'shock', proj.data.p.shock, 1);
}

/** 沿途放电: 每隔 zapEvery 秒电一次周围的若干只怪。 */
function torbUpdate(world, proj, dt) {
  const d = proj.data;
  d.t -= dt;
  if (d.t > 0) return;
  const p = d.p;
  d.t += p.zapEvery;
  const list = world.enemiesInCircle(proj.x, proj.y, p.zapR);
  const n = list.length;
  if (n === 0) return;
  const amount = world.state.player.stats.attack * p.zapDmg;
  const take = Math.min(p.zaps, n);
  const stride = n / take; // 在列表里均匀取样, 不排序、不用随机数
  const x = proj.x, y = proj.y;
  // 一次放电只发一个 chain 特效: 折线 球→怪→球→怪…, 画出来是从球心放射的电弧
  /** @type {number[][]} */
  const points = [[x, y]];
  for (let k = 0; k < take; k++) {
    const e = list[Math.floor(k * stride)];
    if (!alive(e)) continue;
    if (points.length > 1) points.push([x, y]);
    points.push([e.x, e.y]);
    world.damageEnemy(e, amount, OPT_TORB);
    if (alive(e)) world.applyStatus(e, 'shock', p.shock, 1);
  }
  if (points.length > 1) emitFx(world, 'chain', x, y, { points });
}

/** @type {FusionImpl[]} */
export const FUSIONS = [iceorb, thunderorb];
