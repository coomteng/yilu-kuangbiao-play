// 假的 core + 假的 skills, 只给 render 工人自查画面和做压力测试用 (?stub=1)。不是游戏的一部分。
// 它按 SPEC 第 5 节的接口造数据: 几百只怪、每一种弹体 / 区域 / fx (外加几个不认识的 kind 来验证兜底)。
//
// 额外的 URL 参数 (只在 ?stub=1 时有意义):
//   n=600      视野内的怪数            proj=300   弹体数          dmg=420    每秒 damage 事件数
//   kind=skull 只生成这一种弹体        fxrate=6   每秒 fx 事件数  lu=1       第 2 秒弹一次三选一
//   end=won|lost  endAt=4   到时间直接胜 / 负                     still=1    怪不动 (截图用)
const TAU = Math.PI * 2;

export const VIEW_W = 720;
export const VIEW_H = 1280;
export const DT = 1 / 60;

const ENEMY_TYPES = {
  walker: { name: '行尸', r: 14, color: '#4f8fe0', accent: '#2b5aa6', shape: 'round' },
  runner: { name: '疾跑者', r: 11, color: '#74c6f4', accent: '#3a86c0', shape: 'spiky' },
  brute: { name: '巨尸', r: 24, color: '#3a5fb8', accent: '#1f3470', shape: 'big' },
  spitter: { name: '喷吐者', r: 14, color: '#52c7a8', accent: '#23806b', shape: 'blob' },
  exploder: { name: '自爆者', r: 13, color: '#e2714f', accent: '#8a2f1c', shape: 'bomb' },
  roadking: { name: '路霸', r: 56, color: '#c9483a', accent: '#5a140d', shape: 'boss', boss: true },
  mystery: { name: '未知', r: 16, color: '#b0b0b0', accent: '#606060', shape: 'no-such-shape' },
};

const STAGES = [1, 2, 3, 4, 5].map((id) => ({
  id, name: ['假关卡甲', '假关卡乙', '假关卡丙', '假关卡丁', '假关卡戊'][id - 1], desc: '假数据关卡 (stub)', duration: 150, clearBonus: 80 * id,
  miniBosses: [{ t: 70, type: 'roadking' }], boss: 'roadking',
  ground: [{ base: '#2b3542', detail: '#39465a' }, { base: '#2e3440', detail: '#414a5c' }, { base: '#3a372f', detail: '#51493a' }, { base: '#2a3b4a', detail: '#3f566a' }, { base: '#33293a', detail: '#4a3a54' }][id - 1],
}));

const PROJ_KINDS = [
  ['bullet', 'physical', 5, 900], ['missile', 'fire', 9, 420], ['dart', 'poison', 6, 620], ['orb', 'energy', 13, 460],
  ['snowball', 'ice', 10, 400], ['blade', 'wind', 18, 0], ['skull', 'dark', 15, 460], ['iceorb', 'ice', 13, 420],
  ['thunderorb', 'lightning', 28, 300], ['spit', 'poison', 9, 250], ['bossorb', 'fire', 11, 230], ['no-such-kind', 'energy', 10, 300],
];
const FX_KINDS = ['explosion', 'frostburst', 'bolt', 'flame', 'beam', 'chain', 'ring', 'no-such-fx'];
const ELEMENTS = ['physical', 'fire', 'ice', 'lightning', 'poison', 'energy', 'wind', 'dark'];

function rng32(seed) {
  let a = (Number(seed) >>> 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGame({ stageId = 1, carStats, skillSystem, seed = 1 } = {}) {
  const q = new URLSearchParams(globalThis.location ? globalThis.location.search : '');
  const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
  const N = num('n', 320), P = num('proj', 90), DMG = num('dmg', 160), FXRATE = num('fxrate', 6);
  const onlyKind = q.get('kind');
  const still = q.has('still');
  const stage = STAGES.find((s) => s.id === stageId) || STAGES[0];
  const rng = rng32(seed);
  const stats = { tier: 1, maxHp: 100, attack: 100, speed: 230, critChance: 0.05, critMul: 2, damageReduction: 0, regen: 0, pickupRadius: 90, xpMul: 1, coinMul: 1, cooldownMul: 1, ramDamage: 0, skillSlots: 5, startSkills: ['machinegun'], ...(carStats || {}) };
  const player = { x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, r: 26, hp: stats.maxHp * 0.7, maxHp: stats.maxHp, level: 1, xp: 3, xpNext: 7, stats, skills: [], passives: {}, invulnUntil: 0 };
  const state = { phase: 'playing', time: 0, stageId: stage.id, duration: stage.duration, player, enemies: [], projectiles: [], zones: [], pickups: [], boss: null, choices: null, run: { kills: 0, coins: 0, damageDealt: 0, bossesKilled: 0 } };
  let events = [];
  let nextId = 1;
  let dmgAcc = 0, fxAcc = 0, fxIdx = 0, projIdx = 0, luDone = false;
  const emit = (ev) => { if (events.length < 6000) events.push(ev); };

  function spawnEnemy(type, elite) {
    const def = ENEMY_TYPES[type];
    const e = {
      id: nextId++, type, x: player.x + (rng() - 0.5) * (VIEW_W + 60), y: player.y + (rng() - 0.5) * (VIEW_H + 60),
      r: def.r * (elite ? 1.45 : 1), hp: 100, maxHp: 100, speed: 40 + rng() * 60, damage: 5, elite: !!elite, boss: !!def.boss, dead: false,
      slowUntil: 0, slowFactor: 1, frozenUntil: 0, shockedUntil: 0, poisonUntil: 0, poisonDps: 0, burnUntil: 0, burnDps: 0, hitFlash: 0,
      state: 'chase', _ox: 0, _oy: 0, _ph: rng() * TAU,
    };
    // 别压在车上
    const dx = e.x - player.x, dy = e.y - player.y, d = Math.hypot(dx, dy) || 1;
    if (d < 90) { e.x = player.x + (dx / d) * 90; e.y = player.y + (dy / d) * 90; }
    e._ox = e.x - player.x;
    e._oy = e.y - player.y;
    state.enemies.push(e);
    return e;
  }
  const mix = [['walker', 60], ['runner', 16], ['brute', 6], ['spitter', 8], ['exploder', 7], ['mystery', 3]];
  const total = mix.reduce((a, m) => a + m[1], 0);
  for (let i = 0; i < N; i++) {
    let r = rng() * total, type = 'walker';
    for (const [t, w] of mix) { if ((r -= w) < 0) { type = t; break; } }
    spawnEnemy(type, i % 40 === 7);
  }
  if (N > 0 && !q.has('noboss')) {
    const b = spawnEnemy('roadking', false);
    b.hp = 16000; b.maxHp = 26000; b._ox = 150; b._oy = -330;
    state.boss = b;
  }

  function spawnProjectile(p) {
    const o = { kind: 'bullet', skill: '', x: player.x, y: player.y, vx: 0, vy: 0, r: 8, damage: 0, element: 'physical', pierce: 1, life: 3, homing: 0, data: {}, dead: false, ...p };
    if (o.angle === undefined) o.angle = Math.atan2(o.vy, o.vx);
    state.projectiles.push(o);
    return o;
  }
  function spawnZone(z) {
    const o = { kind: 'zone', skill: '', x: player.x, y: player.y, r: 60, life: 1, tick: 0.5, damage: 0, element: 'physical', follow: false, dead: false, ...z };
    state.zones.push(o);
    return o;
  }
  function newShot() {
    const def = onlyKind ? PROJ_KINDS.find((k) => k[0] === onlyKind) || [onlyKind, 'dark', 12, 400] : PROJ_KINDS[projIdx++ % PROJ_KINDS.length];
    const [kind, element, r, speed] = def;
    const a = rng() * TAU;
    if (kind === 'blade') {
      const orbit = 105 + (projIdx % 2) * 110;
      return spawnProjectile({ kind, element, r, manual: true, life: 4 + rng() * 3, pierce: Infinity, data: { a, orbit, omega: projIdx % 2 ? -2.4 : 3.2 }, x: player.x + Math.cos(a) * orbit, y: player.y + Math.sin(a) * orbit });
    }
    const hostile = kind === 'spit' || kind === 'bossorb';
    const d0 = hostile ? 420 : 22;
    const dir = hostile ? a + Math.PI : a;
    return spawnProjectile({ kind, element, r, hostile, x: player.x + Math.cos(a) * d0, y: player.y + Math.sin(a) * d0, vx: Math.cos(dir) * speed, vy: Math.sin(dir) * speed, angle: dir, life: hostile ? 1.5 : 0.9 + rng() * 1.1, pierce: Infinity });
  }
  for (const [i, kind] of ['xp', 'xp', 'xp', 'coin', 'coin', 'heal', 'magnet', 'bomb', 'no-such-pickup'].entries()) {
    for (let k = 0; k < (kind === 'xp' || kind === 'coin' ? 14 : 2); k++) {
      state.pickups.push({ kind, x: (rng() - 0.5) * 640, y: (rng() - 0.5) * 1100, value: kind === 'xp' ? [1, 6, 30][i % 3] : 1 });
    }
  }

  const world = {
    state, stage, rng, emit, spawnProjectile, spawnZone,
    enemiesInCircle: (x, y, r) => state.enemies.filter((e) => !e.dead && Math.hypot(e.x - x, e.y - y) <= r + e.r),
    enemiesOnSegment: () => [],
    nearestEnemy: () => state.enemies[0] || null,
    randomEnemy: () => state.enemies[(rng() * state.enemies.length) | 0] || null,
    damageEnemy: (e, amount, o = {}) => { e.hitFlash = 0.12; emit({ type: 'damage', x: e.x, y: e.y, amount: Math.round(amount), crit: false, element: o.element || 'physical' }); return amount; },
    applyStatus() {}, knockback() {}, healPlayer(a) { player.hp = Math.min(player.maxHp, player.hp + a); },
  };

  function fxEvent() {
    const kind = FX_KINDS[fxIdx++ % FX_KINDS.length];
    const a = rng() * TAU, d = 120 + rng() * 300;
    const x = player.x + Math.cos(a) * d, y = player.y + Math.sin(a) * d * 1.5;
    switch (kind) {
      case 'explosion': emit({ type: 'fx', kind, x, y, r: 60 + rng() * 70, hostile: fxIdx % 16 === 1 }); break;
      case 'frostburst': emit({ type: 'fx', kind, x, y, r: 80 + rng() * 60 }); break;
      case 'bolt': emit({ type: 'fx', kind, x, y }); break;
      case 'flame': emit({ type: 'fx', kind, x: player.x, y: player.y, angle: a, length: 260, halfAngle: 0.38 }); break;
      case 'beam': emit({ type: 'fx', kind, x: player.x, y: player.y, x2: player.x + Math.cos(a) * 1000, y2: player.y + Math.sin(a) * 1000, width: 40 }); break;
      case 'chain': {
        const points = [[player.x, player.y]];
        for (let i = 0; i < 7; i++) { const e = state.enemies[(rng() * state.enemies.length) | 0]; if (e) points.push([e.x, e.y]); }
        emit({ type: 'fx', kind, x: player.x, y: player.y, points });
        break;
      }
      case 'ring': emit({ type: 'fx', kind, x: player.x, y: player.y, r: 70 }); break;
      default: emit({ type: 'fx', kind, x, y, element: 'energy' }); break;
    }
  }

  function step(dt = DT, input) {
    if (state.phase !== 'playing') return;
    state.time += dt;
    const t = state.time;
    const mx = (input && input.moveX) || 0, my = (input && input.moveY) || 0;
    player.vx = mx * stats.speed; player.vy = my * stats.speed;
    player.x += player.vx * dt; player.y += player.vy * dt;
    if (Math.hypot(mx, my) > 0.05) player.angle = Math.atan2(my, mx);

    // 怪: 绑在玩家周围的一个偏移上晃悠, 这样视野里的数量恒定
    const es = state.enemies;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (still) continue;
      const frozen = e.frozenUntil > t;
      if (!frozen) e._ph += dt * (0.5 + (e.id % 5) * 0.12);
      e.x = player.x + e._ox + Math.cos(e._ph) * 16;
      e.y = player.y + e._oy + Math.sin(e._ph * 1.3) * 12;
    }
    // 状态轮流上一遍
    if (es.length) {
      for (let k = 0; k < 3; k++) {
        const e = es[(rng() * es.length) | 0];
        const pick = (rng() * 6) | 0;
        if (pick === 0) e.frozenUntil = t + 1.2;
        else if (pick === 1) e.shockedUntil = t + 1.5;
        else if (pick === 2) e.poisonUntil = t + 2;
        else if (pick === 3) e.burnUntil = t + 2;
        else if (pick === 4) { e.slowUntil = t + 2; e.slowFactor = 0.5; }
      }
      const b = state.boss;
      if (b) b.state = t % 6 < 0.7 ? 'windup' : t % 6 < 1.3 ? 'charge' : 'chase';
      for (let i = 0; i < es.length; i += 37) if (es[i].type === 'exploder') es[i].state = t % 2 < 0.6 ? 'fuse' : 'chase';
    }

    // 伤害事件
    dmgAcc += DMG * dt;
    while (dmgAcc >= 1 && es.length) {
      dmgAcc -= 1;
      const e = es[(rng() * es.length) | 0];
      const crit = rng() < 0.22;
      e.hitFlash = 0.12;
      const amount = crit ? 5100 + ((rng() * 800) | 0) : 3000 + ((rng() * 1100) | 0);
      emit({ type: 'damage', x: e.x, y: e.y, amount, crit, element: ELEMENTS[(rng() * ELEMENTS.length) | 0] });
      state.run.damageDealt += amount;
      if (rng() < 0.12) {
        state.run.kills++;
        emit({ type: 'kill', x: e.x, y: e.y, enemyType: e.type, elite: e.elite, boss: false });
        if (rng() < 0.3) state.run.coins += 1;
      }
    }

    // 弹体
    const ps = state.projectiles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) { p.dead = true; continue; }
      if (p.manual) {
        const d = p.data;
        d.a += d.omega * dt;
        p.x = player.x + Math.cos(d.a) * d.orbit; p.y = player.y + Math.sin(d.a) * d.orbit;
        p.vx = -Math.sin(d.a) * d.omega * d.orbit; p.vy = Math.cos(d.a) * d.omega * d.orbit;
        p.angle = d.a + Math.PI / 2;
      } else {
        if (p.kind === 'missile' || p.kind === 'iceorb') { // 假装在追踪: 慢慢拐弯
          const a = Math.atan2(p.vy, p.vx) + 1.4 * dt, sp = Math.hypot(p.vx, p.vy);
          p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp; p.angle = a;
        }
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
    }
    state.projectiles = ps.filter((p) => !p.dead);
    while (state.projectiles.length < P) newShot();

    // 区域
    for (const z of state.zones) { z.life -= dt; if (z.life <= 0) z.dead = true; }
    state.zones = state.zones.filter((z) => !z.dead);
    if (P > 0 && !onlyKind) {
      while (state.zones.length < 5) {
        const k = ['poisoncloud', 'danger', 'no-such-zone', 'poisoncloud'][(rng() * 4) | 0];
        const a = rng() * TAU, d = 140 + rng() * 260;
        spawnZone({ kind: k, hostile: k === 'danger', x: player.x + Math.cos(a) * d, y: player.y + Math.sin(a) * d * 1.4, r: k === 'danger' ? 110 : 70 + rng() * 40, life: k === 'danger' ? 1 : 3, maxLife: k === 'danger' ? 1 : undefined, element: 'energy' });
      }
    }

    fxAcc += FXRATE * dt;
    while (fxAcc >= 1) { fxAcc -= 1; fxEvent(); }

    if (skillSystem) skillSystem.update(world, dt);

    if (q.has('lu') && !luDone && t >= 2) {
      luDone = true;
      player.level++;
      state.choices = skillSystem ? skillSystem.rollChoices(world, 3) : [];
      if (state.choices.length) { state.phase = 'levelup'; emit({ type: 'levelup', level: player.level }); }
    }
    const end = q.get('end');
    if (end && t >= num('endAt', 4)) {
      state.phase = end === 'won' ? 'won' : 'lost';
      if (end === 'lost') player.hp = 0;
      emit({ type: end === 'won' ? 'stageClear' : 'gameOver' });
    }
    if (t > 1 && t < 1.05) emit({ type: 'bossWarning', name: '路霸' });
    if (Math.floor(t * 2) !== Math.floor((t - dt) * 2) && ((t * 2) | 0) % 7 === 3) { player.invulnUntil = t + 0.4; emit({ type: 'playerHit', amount: 8 }); }
  }

  const game = {
    state, world, step,
    choose(i) {
      if (state.phase !== 'levelup' || !state.choices || !state.choices[i]) return false;
      const c = state.choices[i];
      state.choices = null;
      state.phase = 'playing';
      if (skillSystem) skillSystem.apply(world, c);
      return true;
    },
    drainEvents() { const out = events; events = []; return out; },
  };
  if (skillSystem) skillSystem.init(world);
  return game;
}

// ---------------------------------------------------------------- 假的技能系统

const SKILL_ROWS = [
  ['machinegun', '机枪扫射', '枪', '#f2e6c9', 'physical', 'weapon', 5], ['missile', '导弹', '导', '#ff7a2f', 'fire', 'weapon', 5],
  ['poisondart', '毒镖', '毒', '#8be04a', 'poison', 'weapon', 5], ['energyball', '能量球', '能', '#c58bff', 'energy', 'weapon', 5],
  ['snowman', '雪人', '雪', '#8fdcff', 'ice', 'weapon', 5], ['thunder', '雷暴', '雷', '#ffe94a', 'lightning', 'weapon', 5],
  ['flamethrower', '火焰喷射器', '火', '#ff5a1f', 'fire', 'weapon', 5], ['prism', '光棱炮', '棱', '#e3b8ff', 'energy', 'weapon', 5],
  ['chain', '超导链接', '链', '#ffd23a', 'lightning', 'weapon', 5], ['windblade', '风旋剑', '风', '#b9f5e0', 'wind', 'weapon', 5],
  ['ghostskull', '幽魂骷髅', '魂', '#4ff0d0', 'dark', 'weapon', 5], ['iceorb', '追踪冰球', '冰', '#8fdcff', 'ice', 'fusion', 3],
  ['thunderorb', '雷霆贯通', '霆', '#ffe94a', 'lightning', 'fusion', 3], ['plating', '装甲加固', '甲', '#9aa7b8', 'physical', 'passive', 5],
  ['turbo', '引擎增压', '擎', '#ff9d4a', 'physical', 'passive', 5],
];
const SKILLS = {};
for (const [id, name, glyph, color, element, kind, maxLevel] of SKILL_ROWS) {
  SKILLS[id] = { id, name, glyph, color, element, kind, maxLevel, desc: `${name} 的说明文字 (假数据)`, levelDesc: (lv) => `${name}: 第 ${lv} 级的效果说明, 写得稍微长一点用来检查卡片里的换行` };
}
SKILLS.iceorb.fusionOf = ['energyball', 'snowman'];
SKILLS.thunderorb.fusionOf = ['thunder', 'energyball'];

function createSkillSystem() {
  function grant(world, id) {
    const def = SKILLS[id];
    if (!def) return false;
    const p = world.state.player;
    if (def.kind === 'passive') { p.passives[id] = Math.min(def.maxLevel, (p.passives[id] || 0) + 1); world.emit({ type: 'skill', id, level: p.passives[id], fused: false }); return true; }
    let inst = p.skills.find((s) => s.id === id);
    if (!inst) { inst = { id, level: 0, cd: 0, data: {} }; p.skills.push(inst); }
    inst.level = Math.min(def.maxLevel, inst.level + 1);
    world.emit({ type: 'skill', id, level: inst.level, fused: def.kind === 'fusion' && inst.level === 1 });
    return true;
  }
  return {
    init(world) { for (const id of world.state.player.stats.startSkills || []) grant(world, id); },
    update() {},
    rollChoices(world, n = 3) {
      const p = world.state.player;
      const mk = (id, level, isNew) => ({ id, kind: SKILLS[id].kind, name: SKILLS[id].name, desc: SKILLS[id].levelDesc(level), glyph: SKILLS[id].glyph, color: SKILLS[id].color, level, isNew });
      const mg = p.skills.find((s) => s.id === 'machinegun');
      return [mk('iceorb', 1, true), mk('machinegun', Math.min(5, (mg ? mg.level : 0) + 1), !mg), mk('plating', (p.passives.plating || 0) + 1, !p.passives.plating)].slice(0, n);
    },
    apply(world, choice) { return grant(world, choice.id); },
    grant,
  };
}

export const core = { VIEW_W, VIEW_H, DT, STAGES, ENEMY_TYPES, createGame };
export const skills = { SKILLS, createSkillSystem };
