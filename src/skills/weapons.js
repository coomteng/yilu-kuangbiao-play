// @ts-check
/**
 * 11 个武器技能 (SPEC 2.3)。
 *
 * 每个武器是一个 WeaponImpl:
 *   levels  每一级的完整参数 (cumulative() 把"只写变化"的表合并好)。cd = 基础冷却秒数。
 *   fire    冷却到了就调用; 返回 true = 开火了 (进入冷却), false = 没目标 (下一步再试)。
 *   tick    可选, 每步调用 (连发队列、环绕弹体的维护)。
 *   onLevel 可选, 等级变化后调用。
 *   onRemove 可选, 被融合吃掉时调用。
 *
 * 伤害约定: 传给 world.damageEnemy / Projectile.damage 的是暴击前基础值 = stats.attack × 倍率。
 * 不持有 world 查询函数返回的数组跨越另一次查询 (core 可能复用同一个数组)。
 */
import { TAU, alive, emitFx, cumulative } from './util.js';

/**
 * @typedef {object} WeaponImpl
 * @property {string} id
 * @property {string} name
 * @property {string} glyph
 * @property {string} color
 * @property {string} element
 * @property {string} desc
 * @property {string[]} levelDescs
 * @property {number} [weight]  三选一里作为新技能出现的权重 (缺省 1)
 * @property {any[]} levels
 * @property {(world:any, inst:any, p:any) => boolean} fire
 * @property {(world:any, inst:any, p:any, dt:number) => void} [tick]
 * @property {(world:any, inst:any, p:any) => void} [onLevel]
 * @property {(world:any, inst:any) => void} [onRemove]
 */

/** @param {string} element @param {string} source */
const opt = (element, source) => Object.freeze({ element, source });

// ───────────────────────────── 通用 ─────────────────────────────

/**
 * 对圆内每只怪结算一次伤害。
 * @param {any} world @param {number} x @param {number} y @param {number} r
 * @param {number} amount @param {object} opts @param {any} [exclude]
 * @returns {number} 命中的怪数
 */
export function areaDamage(world, x, y, r, amount, opts, exclude) {
  const list = world.enemiesInCircle(x, y, r);
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e === exclude || !alive(e)) continue;
    world.damageEnemy(e, amount, opts);
    n++;
  }
  return n;
}

/**
 * 冰霜爆裂: 伤害 + 减速 (+ 冻结)。
 * @param {any} world @param {number} x @param {number} y @param {number} r
 * @param {number} amount @param {object} opts
 * @param {number} slow 速度系数 0..1  @param {number} slowDur  @param {number} freeze 冻结秒数, 0 = 不冻
 * @param {any} [exclude] 这只怪不再吃伤害 (弹体直击已经结算过), 但照样吃控制
 */
export function frostBurst(world, x, y, r, amount, opts, slow, slowDur, freeze, exclude) {
  emitFx(world, 'frostburst', x, y, { r });
  const list = world.enemiesInCircle(x, y, r);
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!alive(e)) continue;
    if (e !== exclude) world.damageEnemy(e, amount, opts);
    if (!alive(e)) continue;
    world.applyStatus(e, 'slow', slowDur, slow);
    if (freeze > 0) world.applyStatus(e, 'freeze', freeze, 1);
  }
}

// ───────────────────────────── 机枪扫射 ─────────────────────────────

const OPT_MG = opt('physical', 'machinegun');

/** @type {WeaponImpl} */
const machinegun = {
  id: 'machinegun', name: '机枪扫射', glyph: '枪', color: '#f2e6c9', element: 'physical',
  desc: '向最近的敌人连射子弹',
  levelDescs: [
    '向最近的敌人连射子弹',
    '子弹伤害 +25%',
    '双管齐射: 每次 2 发',
    '射速 +25%, 子弹穿透 2 个敌人',
    '四管加特林: 双管 + 两侧扇形共 4 发, 伤害再提升',
  ],
  levels: cumulative([
    { cd: 0.25, dmg: 0.6, parallel: 1, fan: 0, pierce: 1, spread: 0.05 },
    { dmg: 0.75 },
    { parallel: 2 },
    { cd: 0.2, pierce: 2 },
    { dmg: 0.85, fan: 2 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 560);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x) + (world.rng() - 0.5) * p.spread;
    const dmg = pl.stats.attack * p.dmg;
    const nx = -Math.sin(aim), ny = Math.cos(aim);
    for (let i = 0; i < p.parallel; i++) {
      const off = (i - (p.parallel - 1) / 2) * 12;
      bullet(world, pl.x + nx * off, pl.y + ny * off, aim, dmg, p.pierce);
    }
    for (let i = 0; i < p.fan; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      bullet(world, pl.x, pl.y, aim + side * ((i >> 1) + 1) * 0.22, dmg, p.pierce);
    }
    return true;
  },
};

function bullet(world, x, y, a, dmg, pierce) {
  world.spawnProjectile({
    kind: 'bullet', skill: 'machinegun', x, y,
    vx: Math.cos(a) * 950, vy: Math.sin(a) * 950, angle: a, r: 5,
    damage: dmg, element: 'physical', pierce, life: 0.65, homing: 0,
  });
}

// ───────────────────────────── 导弹 ─────────────────────────────

const OPT_MISSILE = opt('fire', 'missile');

/** @type {WeaponImpl} */
const missile = {
  id: 'missile', name: '导弹', glyph: '导', color: '#ff7a2f', element: 'fire',
  desc: '发射追踪导弹, 命中后范围爆炸',
  levelDescs: [
    '发射 1 枚追踪导弹, 命中后范围爆炸',
    '导弹与爆炸伤害 +30%',
    '每次发射 2 枚',
    '爆炸范围 +24%, 冷却缩短, 伤害提升',
    '集束导弹: 每次 4 枚, 每次爆炸再引发 3 次子爆炸',
  ],
  levels: cumulative([
    { cd: 1.7, count: 1, dmg: 1.0, blast: 1.0, blastR: 85, cluster: 0, clusterR: 60, clusterDmg: 0.8 },
    { dmg: 1.3, blast: 1.3 },
    { count: 2 },
    { cd: 1.5, dmg: 1.6, blast: 1.6, blastR: 105 },
    { count: 4, cluster: 3 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 680);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      const a = aim + (i - (p.count - 1) / 2) * 0.5;
      world.spawnProjectile({
        kind: 'missile', skill: 'missile', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 480, vy: Math.sin(a) * 480, angle: a, r: 9,
        damage: dmg, element: 'fire', pierce: 1, life: 2.6, homing: 7,
        data: { p, done: false },
        onHit: missileHit, onExpire: missileExpire,
      });
    }
    return true;
  },
};

function missileHit(world, proj, enemy) {
  if (proj.data.done) return;
  proj.data.done = true;
  missileExplode(world, enemy.x, enemy.y, proj.data.p);
}
function missileExpire(world, proj) {
  if (proj.data.done) return;
  proj.data.done = true;
  missileExplode(world, proj.x, proj.y, proj.data.p);
}
/** 爆炸对范围内所有怪结算, 包括被直击的那只 (直击 + 爆炸两段伤害)。 */
function missileExplode(world, x, y, p) {
  const atk = world.state.player.stats.attack;
  emitFx(world, 'explosion', x, y, { r: p.blastR });
  areaDamage(world, x, y, p.blastR, atk * p.blast, OPT_MISSILE);
  if (p.cluster > 0) {
    const base = world.rng() * TAU;
    for (let i = 0; i < p.cluster; i++) {
      const a = base + (i * TAU) / p.cluster;
      const cx = x + Math.cos(a) * p.blastR * 0.85;
      const cy = y + Math.sin(a) * p.blastR * 0.85;
      emitFx(world, 'explosion', cx, cy, { r: p.clusterR });
      areaDamage(world, cx, cy, p.clusterR, atk * p.clusterDmg, OPT_MISSILE);
    }
  }
}

// ───────────────────────────── 毒镖 ─────────────────────────────

/** @type {WeaponImpl} */
const poisondart = {
  id: 'poisondart', name: '毒镖', glyph: '毒', color: '#8be04a', element: 'poison',
  desc: '掷出毒镖, 命中后留下持续伤害的毒雾',
  levelDescs: [
    '掷出 1 支毒镖, 命中后留下毒雾',
    '毒镖伤害 +25%, 毒雾更毒、更持久',
    '每次掷出 2 支',
    '毒雾范围 +40%, 冷却缩短',
    '剧毒连片: 每次 3 支, 毒镖穿透 2 个敌人, 每次命中都留下大片毒雾',
  ],
  levels: cumulative([
    { cd: 1.8, count: 1, dmg: 0.8, pierce: 1, cloudR: 60, cloudLife: 3, cloudDmg: 0.16, poison: 0.12 },
    { dmg: 1.0, cloudDmg: 0.21, cloudLife: 3.5 },
    { count: 2 },
    { cd: 1.6, cloudR: 80, cloudDmg: 0.26 },
    { count: 3, pierce: 2, cloudR: 100, cloudDmg: 0.3, poison: 0.2 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 560);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      const a = aim + (i - (p.count - 1) / 2) * 0.12;
      world.spawnProjectile({
        kind: 'dart', skill: 'poisondart', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 700, vy: Math.sin(a) * 700, angle: a, r: 6,
        damage: dmg, element: 'poison', pierce: p.pierce, life: 0.9, homing: 0,
        data: { p }, onHit: dartHit,
      });
    }
    return true;
  },
};

function dartHit(world, proj, enemy) {
  const p = proj.data.p;
  const atk = world.state.player.stats.attack;
  world.spawnZone({
    kind: 'poisoncloud', skill: 'poisondart', x: enemy.x, y: enemy.y, r: p.cloudR,
    life: p.cloudLife, tick: 0.5, damage: atk * p.cloudDmg, element: 'poison',
    status: { kind: 'poison', duration: 2, power: atk * p.poison },
    follow: false,
  });
}

// ───────────────────────────── 能量球 ─────────────────────────────

/** @type {WeaponImpl} */
const energyball = {
  id: 'energyball', name: '能量球', glyph: '能', color: '#c58bff', element: 'energy',
  desc: '射出能量球, 在敌人之间弹射',
  levelDescs: [
    '射出 1 个能量球, 在敌人之间弹射 4 次',
    '伤害 +27%, 弹射 5 次',
    '每次射出 2 个',
    '弹射 7 次, 球体更大, 冷却缩短',
    '裂变: 每次 3 个巨型能量球, 弹射 9 次, 消散时分裂成 3 个小球',
  ],
  levels: cumulative([
    { cd: 1.7, count: 1, dmg: 1.1, bounces: 4, r: 11, split: 0 },
    { dmg: 1.4, bounces: 5 },
    { count: 2 },
    { cd: 1.4, dmg: 1.6, bounces: 7, r: 13 },
    { count: 3, dmg: 1.8, bounces: 9, r: 17, split: 3 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 600);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      const a = aim + (i - (p.count - 1) / 2) * 0.16;
      world.spawnProjectile({
        kind: 'orb', skill: 'energyball', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 520, vy: Math.sin(a) * 520, angle: a, r: p.r,
        damage: dmg, element: 'energy', pierce: p.bounces + 1, life: 3, homing: 0,
        data: { p, hit: new Set() },
        onHit: orbHit, onExpire: p.split > 0 ? orbExpire : undefined,
      });
    }
    return true;
  },
};

function orbHit(world, proj, enemy) {
  const d = proj.data;
  d.hit.add(enemy);
  const next = world.nearestEnemy(proj.x, proj.y, 340, d.hit);
  if (!next) return; // 附近没有新目标: 沿原方向继续飞 (穿透)
  const speed = Math.hypot(proj.vx, proj.vy) || 520;
  const a = Math.atan2(next.y - proj.y, next.x - proj.x);
  proj.vx = Math.cos(a) * speed;
  proj.vy = Math.sin(a) * speed;
  proj.angle = a;
}

function orbExpire(world, proj) {
  const p = proj.data.p;
  const dmg = world.state.player.stats.attack * p.dmg * 0.4;
  const base = world.rng() * TAU;
  for (let i = 0; i < p.split; i++) {
    const a = base + (i * TAU) / p.split;
    world.spawnProjectile({
      kind: 'orb', skill: 'energyball', x: proj.x, y: proj.y,
      vx: Math.cos(a) * 520, vy: Math.sin(a) * 520, angle: a, r: 8,
      damage: dmg, element: 'energy', pierce: 3, life: 0.7, homing: 0,
    });
  }
}

// ───────────────────────────── 雪人 ─────────────────────────────

const OPT_SNOW = opt('ice', 'snowman');

/** @type {WeaponImpl} */
const snowman = {
  id: 'snowman', name: '雪人', glyph: '雪', color: '#8fdcff', element: 'ice',
  desc: '扔出雪球, 炸开冰霜, 减速范围内的敌人',
  levelDescs: [
    '扔出 1 个雪球, 炸开冰霜并减速',
    '伤害 +30%, 减速更强, 范围扩大',
    '每次 2 个雪球, 冰霜会短暂冻结敌人',
    '范围 +15%, 冷却缩短, 冻结更久',
    '暴风雪: 每次 4 个大雪球, 范围再扩大, 冻结 1.5 秒',
  ],
  levels: cumulative([
    { cd: 2.0, count: 1, dmg: 1.3, r: 90, slow: 0.6, slowDur: 2, freeze: 0 },
    { dmg: 1.7, r: 100, slow: 0.5 },
    { count: 2, freeze: 0.5 },
    { cd: 1.8, dmg: 2.0, r: 115, freeze: 0.8 },
    { count: 4, dmg: 2.4, r: 135, freeze: 1.5, slowDur: 3 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    let t = world.nearestEnemy(pl.x, pl.y, 560);
    if (!t) return false;
    const dmg = pl.stats.attack * p.dmg;
    for (let i = 0; i < p.count; i++) {
      if (i > 0) t = world.randomEnemy(520) || t;
      const dx = t.x - pl.x, dy = t.y - pl.y;
      const dist = Math.hypot(dx, dy) || 1;
      const a = Math.atan2(dy, dx);
      world.spawnProjectile({
        kind: 'snowball', skill: 'snowman', x: pl.x, y: pl.y,
        vx: Math.cos(a) * 430, vy: Math.sin(a) * 430, angle: a, r: 10,
        damage: dmg, element: 'ice', pierce: 1,
        life: dist / 430 + 0.05, // 没撞到怪就在目标点炸开
        homing: 0, data: { p, done: false },
        onHit: snowHit, onExpire: snowExpire,
      });
    }
    return true;
  },
};

function snowHit(world, proj, enemy) {
  if (proj.data.done) return;
  proj.data.done = true;
  snowBurst(world, enemy.x, enemy.y, proj.data.p, enemy);
}
function snowExpire(world, proj) {
  if (proj.data.done) return;
  proj.data.done = true;
  snowBurst(world, proj.x, proj.y, proj.data.p, null);
}
function snowBurst(world, x, y, p, exclude) {
  const atk = world.state.player.stats.attack;
  frostBurst(world, x, y, p.r, atk * p.dmg, OPT_SNOW, p.slow, p.slowDur, p.freeze, exclude);
}

// ───────────────────────────── 雷暴 ─────────────────────────────

const OPT_THUNDER = opt('lightning', 'thunder');

/** @type {WeaponImpl} */
const thunder = {
  id: 'thunder', name: '雷暴', glyph: '雷', color: '#ffe94a', element: 'lightning',
  desc: '召唤落雷劈中随机敌人并使其感电',
  levelDescs: [
    '每次落下 1 道雷, 劈中随机敌人, 小范围溅射并感电',
    '每次 2 道雷',
    '伤害 +33%, 溅射范围扩大',
    '每次 3 道雷, 冷却缩短',
    '雷暴领域: 每次 6 道雷, 溅射范围和伤害大幅提升',
  ],
  levels: cumulative([
    { cd: 1.4, count: 1, dmg: 1.8, splashR: 50, splash: 0.6, shock: 2 },
    { count: 2 },
    { dmg: 2.4, splashR: 65 },
    { cd: 1.2, count: 3 },
    { count: 6, dmg: 2.6, splashR: 95, splash: 0.8 },
  ]),
  fire(world, inst, p) {
    const atk = world.state.player.stats.attack;
    let fired = false;
    for (let i = 0; i < p.count; i++) {
      const e = world.randomEnemy(560);
      if (!e) break;
      fired = true;
      const x = e.x, y = e.y;
      emitFx(world, 'bolt', x, y);
      world.damageEnemy(e, atk * p.dmg, OPT_THUNDER);
      if (alive(e)) world.applyStatus(e, 'shock', p.shock, 1);
      if (p.splashR > 0) {
        const list = world.enemiesInCircle(x, y, p.splashR);
        for (let j = 0; j < list.length; j++) {
          const o = list[j];
          if (o === e || !alive(o)) continue;
          world.damageEnemy(o, atk * p.dmg * p.splash, OPT_THUNDER);
          if (alive(o)) world.applyStatus(o, 'shock', p.shock, 1);
        }
      }
    }
    return fired;
  },
};

// ───────────────────────────── 火焰喷射器 ─────────────────────────────

const OPT_FLAME = opt('fire', 'flamethrower');

/** @type {WeaponImpl} */
const flamethrower = {
  id: 'flamethrower', name: '火焰喷射器', glyph: '火', color: '#ff5a1f', element: 'fire',
  desc: '向最近的敌人锥形喷火, 点燃敌人',
  levelDescs: [
    '向最近的敌人锥形喷火并点燃',
    '火焰伤害 +30%',
    '喷射更远、更宽, 灼烧更强',
    '火焰伤害 +30%, 喷射更快',
    '三向烈焰: 同时向三个方向喷火, 射程和灼烧大幅提升',
  ],
  levels: cumulative([
    { cd: 0.25, dmg: 0.28, length: 200, half: 0.3, burn: 0.1, burnDur: 2, cones: 1 },
    { dmg: 0.36 },
    { length: 250, half: 0.38, burn: 0.15 },
    { cd: 0.22, dmg: 0.46 },
    { cones: 3, dmg: 0.5, length: 300, half: 0.42, burn: 0.22 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, p.length + 30);
    if (!t) return false;
    // 最近的怪的身体还够不着火舌: 不喷 (和下面的命中判定用同一个条件)
    if (Math.hypot(t.x - pl.x, t.y - pl.y) - (t.r || 0) > p.length) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const atk = pl.stats.attack;
    const step = TAU / p.cones;
    for (let c = 0; c < p.cones; c++) {
      emitFx(world, 'flame', pl.x, pl.y, { angle: aim + c * step, length: p.length, halfAngle: p.half });
    }
    const list = world.enemiesInCircle(pl.x, pl.y, p.length + 30);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!alive(e)) continue;
      const dx = e.x - pl.x, dy = e.y - pl.y;
      const d = Math.hypot(dx, dy);
      const er = e.r || 0;
      if (d - er > p.length) continue;
      if (d > er) {
        // 与最近一个喷口方向的夹角
        let diff = (Math.atan2(dy, dx) - aim) % step;
        if (diff < 0) diff += step;
        if (diff > step / 2) diff = step - diff;
        if (diff > p.half + Math.min(0.6, er / d)) continue;
      }
      world.damageEnemy(e, atk * p.dmg, OPT_FLAME);
      if (alive(e)) world.applyStatus(e, 'burn', p.burnDur, atk * p.burn);
    }
    return true;
  },
};

// ───────────────────────────── 光棱炮 ─────────────────────────────

const OPT_PRISM = opt('energy', 'prism');

/** @type {WeaponImpl} */
const prism = {
  id: 'prism', name: '光棱炮', glyph: '棱', color: '#e3b8ff', element: 'energy',
  desc: '射出贯穿整屏的光束',
  levelDescs: [
    '向最近的敌人射出 1 道贯穿整屏的光束',
    '光束伤害 +28%',
    '双光束: 第二道瞄准另一个随机敌人',
    '光束更粗, 伤害提升, 冷却缩短',
    '棱镜折射: 同时向 6 个方向射出粗光束',
  ],
  levels: cumulative([
    { cd: 1.8, beams: 1, dmg: 1.8, width: 30, length: 1000 },
    { dmg: 2.3 },
    { beams: 2 },
    { cd: 1.6, dmg: 2.8, width: 44 },
    { beams: 6, dmg: 3.4, width: 52 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const t = world.nearestEnemy(pl.x, pl.y, 760);
    if (!t) return false;
    const aim = Math.atan2(t.y - pl.y, t.x - pl.x);
    const dmg = pl.stats.attack * p.dmg;
    // 双光束: 第二道瞄准另一只随机的怪 (找不到别的怪就打向反方向)
    let aim2 = aim + Math.PI;
    if (p.beams === 2) {
      const o = world.randomEnemy(700);
      if (o && o !== t) aim2 = Math.atan2(o.y - pl.y, o.x - pl.x);
    }
    for (let b = 0; b < p.beams; b++) {
      const a = p.beams === 2 && b === 1 ? aim2 : aim + (b * TAU) / p.beams;
      const x2 = pl.x + Math.cos(a) * p.length;
      const y2 = pl.y + Math.sin(a) * p.length;
      emitFx(world, 'beam', pl.x, pl.y, { x2, y2, width: p.width });
      const list = world.enemiesOnSegment(pl.x, pl.y, x2, y2, p.width);
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (alive(e)) world.damageEnemy(e, dmg, OPT_PRISM);
      }
    }
    return true;
  },
};

// ───────────────────────────── 超导链接 ─────────────────────────────

const OPT_CHAIN = opt('lightning', 'chain');
/** 一次施放内已经被电过的怪; 每次施放前清空, 不跨步持有。 */
const chainSeen = new Set();

/** @type {WeaponImpl} */
const chain = {
  id: 'chain', name: '超导链接', glyph: '链', color: '#ffd23a', element: 'lightning',
  desc: '放出在敌人之间弹跳的闪电链',
  levelDescs: [
    '放出 1 条闪电链, 连接 5 个敌人',
    '闪电链连接 7 个敌人',
    '伤害 +30%, 连接 8 个敌人, 弹跳距离更远',
    '同时放出 2 条闪电链, 冷却缩短',
    '超导: 3 条闪电链各连接 10 个敌人, 每跳一次伤害递增',
  ],
  levels: cumulative([
    { cd: 1.3, chains: 1, jumps: 5, dmg: 1.0, range: 240, shock: 1.5, ramp: 0 },
    { jumps: 7 },
    { jumps: 8, dmg: 1.3, range: 270 },
    { cd: 1.15, chains: 2 },
    { chains: 3, jumps: 10, dmg: 1.5, range: 300, ramp: 0.04 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    const atk = pl.stats.attack;
    chainSeen.clear();
    let fired = false;
    for (let c = 0; c < p.chains; c++) {
      let e = world.nearestEnemy(pl.x, pl.y, 480, chainSeen);
      if (!e) break;
      fired = true;
      /** @type {number[][]} */
      const points = [[pl.x, pl.y]];
      for (let j = 0; j < p.jumps && e; j++) {
        chainSeen.add(e);
        const x = e.x, y = e.y;
        points.push([x, y]);
        world.damageEnemy(e, atk * p.dmg * (1 + p.ramp * j), OPT_CHAIN);
        if (alive(e)) world.applyStatus(e, 'shock', p.shock, 1);
        e = world.nearestEnemy(x, y, p.range, chainSeen);
      }
      emitFx(world, 'chain', pl.x, pl.y, { points });
    }
    chainSeen.clear();
    return fired;
  },
};

// ───────────────────────────── 风旋剑 ─────────────────────────────

/** @type {WeaponImpl} */
const windblade = {
  id: 'windblade', name: '风旋剑', glyph: '风', color: '#b9f5e0', element: 'wind',
  desc: '风刃环绕汽车旋转, 一张一缩地切割周围的敌人',
  levelDescs: [
    '2 把风刃环绕汽车旋转, 一张一缩地切割周围的敌人',
    '风刃增加到 3 把',
    '风刃 4 把, 伤害 +25%, 扫得更远',
    '风刃 5 把, 转速 +25%, 刃更大',
    '风暴之环: 内圈 6 把 + 反向旋转的外圈 6 把, 伤害提升',
  ],
  // cd 只是"检查风刃是否还在"的间隔; 真正受 cooldownMul 影响的是转速和同一只怪的受击间隔。
  // 每把风刃的环绕半径在 orbit..reach 之间来回 (各把错开相位), 所以扫到的是一个环带而不是一条线。
  levels: cumulative([
    { cd: 1, blades: 2, dmg: 0.6, orbit: 80, reach: 150, omega: 3.2, breath: 2.3, hit: 0.4, r: 22,
      outer: 0, outerOrbit: 190, outerReach: 300, knock: 8 },
    { blades: 3 },
    { blades: 4, dmg: 0.75, reach: 175 },
    { blades: 5, omega: 4.0, r: 24 },
    { blades: 6, outer: 6, dmg: 0.9, r: 26, knock: 12 },
  ]),
  fire() {
    return true; // 维护工作在 tick 里做
  },
  tick(world, inst, p, dt) {
    const d = inst.data;
    d.age = (d.age || 0) + dt;
    // 等级变了, 或者风刃超过 0.5 秒没被 core 推进 (被清掉了): 重新生成整圈
    if (d.gen === undefined || d.dirty || d.age > 0.5) spawnBlades(world, inst, p);
  },
  onLevel(world, inst) {
    inst.data.dirty = true;
  },
  onRemove(world, inst) {
    inst.data.gen = -1; // 旧风刃下一步自毁
  },
};

function spawnBlades(world, inst, p) {
  const d = inst.data;
  d.gen = (d.gen || 0) + 1; // 旧的一圈在自己的 update 里发现 gen 不对就自毁
  d.dirty = false;
  d.age = 0;
  const pl = world.state.player;
  const dmg = pl.stats.attack * p.dmg;
  const base = d.phase || 0;
  for (let ring = 0; ring < 2; ring++) {
    const n = ring === 0 ? p.blades : p.outer;
    const orbit = ring === 0 ? p.orbit : p.outerOrbit;
    const amp = (ring === 0 ? p.reach : p.outerReach) - orbit;
    const omega = ring === 0 ? p.omega : -p.omega * 0.7;
    for (let i = 0; i < n; i++) {
      const a = base + (i * TAU) / n;
      const b = (d.breath || 0) + (i * TAU) / n; // 各把错开相位
      const rad = orbit + amp * (0.5 - 0.5 * Math.cos(b));
      world.spawnProjectile({
        kind: 'blade', skill: 'windblade',
        x: pl.x + Math.cos(a) * rad, y: pl.y + Math.sin(a) * rad,
        vx: 0, vy: 0, angle: a + Math.PI / 2, r: p.r,
        damage: dmg, element: 'wind', pierce: Infinity, life: 2, homing: 0,
        hitInterval: p.hit * (pl.stats.cooldownMul || 1),
        manual: true,
        data: {
          owner: d, gen: d.gen, lead: ring === 0 && i === 0, a, b, orbit, amp, omega,
          breath: p.breath, hit: p.hit, mul: p.dmg, knock: p.knock,
        },
        update: bladeUpdate, onHit: bladeHit,
      });
    }
  }
}

/** 风刃把怪往外推一点, 贴身的怪会被扫开。 */
function bladeHit(world, proj, enemy) {
  if (!alive(enemy)) return;
  const pl = world.state.player;
  const dx = enemy.x - pl.x, dy = enemy.y - pl.y;
  const d = Math.hypot(dx, dy) || 1;
  world.knockback(enemy, dx / d, dy / d, proj.data.knock);
}

function bladeUpdate(world, proj, dt) {
  const d = proj.data;
  const owner = d.owner;
  if (d.gen !== owner.gen) {
    proj.dead = true;
    return;
  }
  proj.manual = true; // core 不移动它 (SPEC 5.3); 位置由这里每步重算
  const pl = world.state.player;
  const cdMul = Math.max(0.35, pl.stats.cooldownMul || 1);
  d.a += (d.omega / cdMul) * dt;
  d.b += (d.breath / cdMul) * dt;
  const rad = d.orbit + d.amp * (0.5 - 0.5 * Math.cos(d.b));
  proj.x = pl.x + Math.cos(d.a) * rad;
  proj.y = pl.y + Math.sin(d.a) * rad;
  proj.angle = d.a + (d.omega >= 0 ? Math.PI / 2 : -Math.PI / 2);
  proj.hitInterval = d.hit * cdMul;
  proj.damage = pl.stats.attack * d.mul; // 攻击力中途变了 (弹药改良) 也跟着变
  proj.life = 2; // 续命; 技能没了就不再续
  owner.age = 0;
  if (d.lead) {
    // 记下领头那把的相位: 升级重新生成整圈时从这里接着转, 不会跳一下
    owner.phase = d.a;
    owner.breath = d.b;
  }
}

// ───────────────────────────── 幽魂骷髅 ─────────────────────────────

const SKULL_VOLLEY_GAP = 0.16;
/** 性能保护: 场上弹体已经这么多时, 每圈骷髅减半 (冷却被压得很低时才会碰到)。 */
const SKULL_SOFT_CAP = 320;

/** @type {WeaponImpl} */
const ghostskull = {
  id: 'ghostskull', name: '幽魂骷髅', glyph: '魂', color: '#4ff0d0', element: 'dark',
  desc: '向四面八方齐射一圈幽魂骷髅, 穿透沿途所有敌人',
  weight: 1.5,
  levelDescs: [
    '向四面八方齐射一圈 8 个幽魂骷髅, 穿透所有敌人',
    '每圈 12 个骷髅',
    '每圈 16 个骷髅, 伤害提升',
    '连发 2 圈共 32 个骷髅, 冷却缩短, 伤害提升',
    '万魂齐出: 连发 3 圈共 72 个骷髅, 更大更快, 冷却再缩短, 满屏幽魂',
  ],
  levels: cumulative([
    { cd: 3.0, count: 8, volleys: 1, dmg: 0.4, speed: 420, life: 2.0, r: 13 },
    { count: 12 },
    { count: 16, dmg: 0.45 },
    { cd: 2.7, volleys: 2, dmg: 0.55 },
    { cd: 2.2, count: 24, volleys: 3, dmg: 0.75, speed: 460, life: 1.9, r: 15 },
  ]),
  fire(world, inst, p) {
    const pl = world.state.player;
    if (!world.nearestEnemy(pl.x, pl.y, 760)) return false;
    const d = inst.data;
    d.base = world.rng() * TAU;
    d.left = p.volleys;
    d.idx = 0;
    emitFx(world, 'ring', pl.x, pl.y, { r: 70 });
    skullVolley(world, inst, p);
    return true;
  },
  tick(world, inst, p, dt) {
    const d = inst.data;
    if (!(d.left > 0)) return;
    d.timer -= dt;
    if (d.timer <= 0) skullVolley(world, inst, p);
  },
};

/** 一圈骷髅。连发的每一圈错开一个角度, 合起来是更密的放射状。 */
function skullVolley(world, inst, p) {
  const d = inst.data;
  const pl = world.state.player;
  const dmg = pl.stats.attack * p.dmg;
  const crowded = world.state.projectiles.length >= SKULL_SOFT_CAP;
  const count = crowded ? Math.ceil(p.count / 2) : p.count;
  const step = TAU / count;
  const off = d.base + (d.idx * step) / Math.max(1, p.volleys);
  for (let i = 0; i < count; i++) {
    const a = off + i * step;
    const c = Math.cos(a), s = Math.sin(a);
    world.spawnProjectile({
      kind: 'skull', skill: 'ghostskull',
      x: pl.x + c * 22, y: pl.y + s * 22,
      vx: c * p.speed, vy: s * p.speed, angle: a, r: p.r,
      damage: dmg, element: 'dark', pierce: Infinity, life: p.life, homing: 0,
    });
  }
  d.idx++;
  d.left--;
  d.timer = SKULL_VOLLEY_GAP;
}

// ───────────────────────────── 导出 ─────────────────────────────

/** 顺序同 SPEC 2.3 的表。 @type {WeaponImpl[]} */
export const WEAPONS = [
  machinegun, missile, poisondart, energyball, snowman, thunder,
  flamethrower, prism, chain, windblade, ghostskull,
];
