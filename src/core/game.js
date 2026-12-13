// @ts-check
/**
 * 《一路狂飙》模拟核心。不碰 DOM, 不 import src/skills (skillSystem 由 createGame 注入)。
 * 确定性: 所有随机都来自带种子的 rng; 固定步长 DT。
 *
 * 每一步的顺序:
 *   时间 → 玩家移动/回血 → 刷怪 → 怪互相推开 → 怪 AI (移动、DoT、接触伤害、撞击) → 重建空间哈希
 *   → skillSystem.update → 弹体 → 区域 → 拾取 (经验/升级) → 压缩数组
 */
import {
  VIEW_W, VIEW_H, DT, MAX_ENEMIES, PLAYER_R, PLAYER_IFRAME, PLAYER_TURN_RATE, CONTACT_CD, RAM_CD,
  DOT_TICK, SYNERGY_MUL, MAX_PICKUPS, PICKUP_AUTO_AGE, EVENT_SOFT_CAP, RELOCATE_X, RELOCATE_Y, xpForLevel,
} from './constants.js';
import { createRng } from './rng.js';
import { Grid, COLS, ROWS } from './grid.js';
import { ENEMY_TYPES, ELITE } from './enemyTypes.js';
import { STAGES } from './stages.js';
import { getDifficulty, applyDifficulty } from './difficulty.js';

/** SPEC 5.1 的基准 CarStats (新存档)。carStats 缺的字段用它补。 */
export const BASE_CAR_STATS = Object.freeze({
  tier: 1, maxHp: 100, attack: 100, speed: 230, critChance: 0.05, critMul: 2,
  damageReduction: 0, regen: 0, pickupRadius: 90, xpMul: 1, coinMul: 1, cooldownMul: 1,
  ramDamage: 0, skillSlots: 5, startSkills: Object.freeze(['machinegun']),
});

const AI_CHASE = 0;
const AI_RUNNER = 1;
const AI_SPITTER = 2;
const AI_EXPLODER = 3;
const AI_BOSS = 4;
const AI_CODE = { chase: AI_CHASE, runner: AI_RUNNER, spitter: AI_SPITTER, exploder: AI_EXPLODER, boss: AI_BOSS };

const TWO_PI = Math.PI * 2;
const SPAWN_HW = VIEW_W / 2 + 70;
const SPAWN_HH = VIEW_H / 2 + 70;
const HIT_FLASH = 0.12;
/** 普通刷怪的上限: 给 Boss 留 4 个名额 (最多 3 个小 Boss + 1 个关底 Boss), 保证同屏不超过 MAX_ENEMIES。 */
const SPAWN_CAP = MAX_ENEMIES - 4;
const EPS = 1e-9;
const NOOP_SKILLS = { init() {}, update() {}, rollChoices() { return []; }, apply() {} };

/** 分段线性插值。 @param {number[][]} table [[t, v], ...] @param {number} t */
function interp(table, t) {
  const n = table.length;
  if (t <= table[0][0]) return table[0][1];
  for (let i = 1; i < n; i++) {
    if (t < table[i][0]) {
      const a = table[i - 1];
      const b = table[i];
      return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
    }
  }
  return table[n - 1][1];
}

let sortX = 0;
let sortY = 0;
/** @param {any} a @param {any} b */
function byDistToSortPoint(a, b) {
  const ax = a.x - sortX;
  const ay = a.y - sortY;
  const bx = b.x - sortX;
  const by = b.y - sortY;
  return ax * ax + ay * ay - (bx * bx + by * by);
}

/**
 * @param {{stageId?: number, carStats?: any, skillSystem?: any, seed?: number, noSpawn?: boolean, difficulty?: string}} [opts]
 *   noSpawn: 关掉自动刷怪和 Boss 时间表 (只给测试 / 基准用, 不在 SPEC 里)
 *   difficulty: 'easy' | 'normal' | 'hard' (SPEC M14); 缺省或不认识的值 = 'normal', 与没有难度设置时逐位相同
 */
export function createGame({ stageId = 1, carStats, skillSystem, seed = 1, noSpawn = false, difficulty } = {}) {
  const baseStage = STAGES.find((s) => s.id === stageId);
  if (!baseStage) throw new Error(`createGame: unknown stage, stageId=${stageId}`);
  const diff = getDifficulty(difficulty);
  const stage = applyDifficulty(baseStage, diff);
  const skills = skillSystem || NOOP_SKILLS;
  const rng = createRng(seed);
  const grid = new Grid();

  const stats = { ...BASE_CAR_STATS, ...(carStats || {}) };
  stats.startSkills = Array.from((carStats && carStats.startSkills) || BASE_CAR_STATS.startSkills);
  if (diff.cooldown !== 1) stats.cooldownMul *= diff.cooldown;

  const player = {
    x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, r: PLAYER_R,
    hp: stats.maxHp, maxHp: stats.maxHp, level: 1, xp: 0, xpNext: xpForLevel(1),
    stats,
    /** @type {any[]} */ skills: [],
    /** @type {Record<string, number>} */ passives: {},
    invulnUntil: 0, // 额外字段: 在这个时刻之前玩家无敌 (render 可以用来闪烁)
  };
  const run = {
    kills: 0, coins: 0, damageDealt: 0, bossesKilled: 0,
    /** @type {Record<string, number>} */ damageBySource: {}, // 额外字段: 按 source 统计的伤害, 调数值用
    damageTaken: 0,
  };
  /** @type {any[]} */ const enemies = [];
  /** @type {any[]} */ const projectiles = [];
  /** @type {any[]} */ const zones = [];
  /** @type {any[]} */ const pickups = [];
  const state = {
    /** @type {'playing'|'levelup'|'won'|'lost'} */ phase: 'playing',
    time: 0, stageId: stage.id, duration: stage.duration, difficulty: diff.id,
    player, enemies, projectiles, zones, pickups,
    /** @type {any} */ boss: null,
    /** @type {any[]|null} */ choices: null,
    run,
  };

  /** @type {any[]} */ let events = [];
  let nextId = 1;
  let alive = 0;
  let coinAcc = 0;
  let mergeCur = 0;
  let enemiesDirty = false; // 有怪死了, 步末要压缩
  let inPickupLoop = false;

  // 刷怪器的状态
  let budget = 0;
  let nextElite = stage.eliteFrom;
  let burstIdx = 0;
  let miniIdx = 0;
  let miniWarnIdx = 0;
  let finalWarned = false;
  let finalSpawned = false;
  let enrage = 1;
  const mixes = stage.mix.map((m) => {
    const types = Object.keys(m.w);
    let total = 0;
    const cum = types.map((k) => (total += m.w[k]));
    return { t: m.t, types, cum, total };
  });

  /** @type {any[]} */ const hitScratch = [];
  /** @type {any[]} */ const zoneScratch = [];
  const dmgOpts = { element: 'physical', source: '', canCrit: true };
  const pt = { x: 0, y: 0 };

  // ------------------------------------------------------------------ 事件

  /** @param {any} ev */
  function emit(ev) {
    if (events.length >= EVENT_SOFT_CAP) {
      const ty = ev.type;
      if (ty === 'damage' || ty === 'fx' || ty === 'pickup') return;
    }
    events.push(ev);
  }

  // ------------------------------------------------------------------ 玩家

  /** @param {number} amount */
  function healPlayer(amount) {
    if (!(amount > 0) || state.phase === 'lost') return;
    player.hp = Math.min(player.maxHp, player.hp + amount);
  }

  /**
   * 怪对玩家造成伤害: 无敌帧、减伤、playerHit 事件、失败判定。
   * @param {number} amount 减伤前的伤害
   * @returns {boolean} 是否真的打中 (无敌时为 false)
   */
  function hurtPlayer(amount) {
    if (state.phase !== 'playing' && state.phase !== 'levelup') return false;
    if (state.time < player.invulnUntil) return false;
    let dr = stats.damageReduction;
    if (!(dr > 0)) dr = 0;
    else if (dr > 0.8) dr = 0.8;
    let dmg = Math.round(amount * (1 - dr));
    if (dmg < 1) dmg = 1;
    player.hp -= dmg;
    run.damageTaken += dmg;
    player.invulnUntil = state.time + PLAYER_IFRAME;
    emit({ type: 'playerHit', amount: dmg });
    if (player.hp <= 0) {
      player.hp = 0;
      state.phase = 'lost';
      state.choices = null;
      emit({ type: 'gameOver' });
    }
    return true;
  }

  /** stats.maxHp 被被动技能改了之后, 同步 player.maxHp; 涨的部分同时加到当前血量上。 */
  function syncMaxHp() {
    const m = stats.maxHp;
    if (m !== player.maxHp) {
      const delta = m - player.maxHp;
      player.maxHp = m;
      if (delta > 0) player.hp += delta;
      if (player.hp > m) player.hp = m;
    }
  }

  /** @param {number} dt @param {{moveX?: number, moveY?: number}|undefined} input */
  function updatePlayer(dt, input) {
    syncMaxHp();
    let mx = input ? +(/** @type {any} */ (input).moveX) || 0 : 0;
    let my = input ? +(/** @type {any} */ (input).moveY) || 0 : 0;
    const len = Math.sqrt(mx * mx + my * my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const k = 1 - Math.exp(-14 * dt);
    player.vx += (mx * stats.speed - player.vx) * k;
    player.vy += (my * stats.speed - player.vy) * k;
    if (len < 0.01 && player.vx * player.vx + player.vy * player.vy < 1) {
      player.vx = 0;
      player.vy = 0;
    }
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    if (len > 0.05) {
      let diff = Math.atan2(my, mx) - player.angle;
      while (diff > Math.PI) diff -= TWO_PI;
      while (diff < -Math.PI) diff += TWO_PI;
      const maxTurn = PLAYER_TURN_RATE * dt;
      if (diff > maxTurn) diff = maxTurn;
      else if (diff < -maxTurn) diff = -maxTurn;
      let a = player.angle + diff;
      if (a > Math.PI) a -= TWO_PI;
      else if (a < -Math.PI) a += TWO_PI;
      player.angle = a;
    }
    if (stats.regen > 0 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + stats.regen * dt);
    }
  }

  // ------------------------------------------------------------------ 经验与升级

  function checkLevelUp() {
    while (state.phase === 'playing' && player.xp >= player.xpNext) {
      player.xp -= player.xpNext;
      player.level++;
      player.xpNext = xpForLevel(player.level);
      const choices = skills.rollChoices(world, 3);
      if (!choices || choices.length === 0) {
        healPlayer(player.maxHp * 0.2);
        continue;
      }
      state.choices = choices;
      state.phase = 'levelup';
      emit({ type: 'levelup', level: player.level });
    }
  }

  /** @param {number} value 乘 xpMul 之前的经验 */
  function addXp(value) {
    player.xp += value * stats.xpMul;
    checkLevelUp();
  }

  /** @param {number} value 乘 coinMul 之前的金币 */
  function addCoins(value) {
    coinAcc += value * stats.coinMul;
    run.coins = Math.floor(coinAcc + 1e-6);
  }

  /** @param {number} index */
  function choose(index) {
    if (state.phase !== 'levelup' || !state.choices) return false;
    const choice = state.choices[index];
    if (!choice) return false;
    skills.apply(world, choice);
    state.choices = null;
    state.phase = 'playing';
    syncMaxHp();
    checkLevelUp(); // 一次捡了很多经验: 连续升级, 逐个三选一
    return true;
  }

  // ------------------------------------------------------------------ 怪: 生成 / 死亡 / 掉落

  /** 视野外刷怪矩形上的一点 (写进 pt)。玩家在移动时, 一部分点偏向前进方向。 @param {number} scale */
  function ringPoint(scale) {
    let ang;
    const sp2 = player.vx * player.vx + player.vy * player.vy;
    if (sp2 > 2500 && rng() < 0.45) ang = Math.atan2(player.vy, player.vx) + (rng() - 0.5) * 2.4;
    else ang = rng() * TWO_PI;
    pointAtAngle(ang, scale);
  }

  /** @param {number} ang @param {number} scale */
  function pointAtAngle(ang, scale) {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const ac = c < 0 ? -c : c;
    const as = s < 0 ? -s : s;
    const tx = ac > 1e-6 ? SPAWN_HW / ac : Infinity;
    const ty = as > 1e-6 ? SPAWN_HH / as : Infinity;
    const d = (tx < ty ? tx : ty) * scale;
    pt.x = player.x + c * d;
    pt.y = player.y + s * d;
  }

  /**
   * @param {string} type @param {number} x @param {number} y
   * @param {{elite?: boolean, hp?: number, final?: boolean}} [opts]
   */
  function spawnEnemy(type, x, y, opts) {
    const def = ENEMY_TYPES[type];
    if (!def) throw new Error(`spawnEnemy: unknown enemy type ${type}`);
    const elite = !!(opts && opts.elite) && !def.boss;
    const isBoss = !!def.boss;
    let prog = state.time / stage.duration;
    if (prog > 1.5) prog = 1.5;
    let hp = def.hp * stage.hpMul;
    if (!isBoss) hp *= 1 + stage.hpGrowth * Math.pow(prog, 1.2);
    let damage = def.damage * stage.dmgMul;
    let speed = def.speed * stage.speedMul;
    let r = def.r;
    if (!isBoss) speed *= 0.92 + 0.16 * rng();
    if (elite) {
      hp *= ELITE.hp;
      damage *= ELITE.damage;
      speed *= ELITE.speed;
      r *= ELITE.r;
    }
    if (opts && opts.hp !== undefined) hp = opts.hp;
    hp = Math.max(1, Math.round(hp));
    const id = nextId++;
    const e = {
      id, type, x, y, r, hp, maxHp: hp, speed, damage: Math.round(damage), elite, boss: isBoss, dead: false,
      slowUntil: 0, slowFactor: 1, frozenUntil: 0, shockedUntil: 0,
      poisonUntil: 0, poisonDps: 0, burnUntil: 0, burnDps: 0, hitFlash: 0,
      // 以下是 SPEC 之外的字段
      state: 'chase', // 'chase' | 'windup' | 'charge' | 'cast' | 'fuse'   (render 可以用来画前摇)
      _def: def, _ai: AI_CODE[def.ai], _final: !!(opts && opts.final),
      _atkAt: 0, _ramAt: 0, _dot: false, _dotAt: 0,
      _shotAt: state.time + 1 + rng() * (def.shotCd || 1), _stateT: 0, _abilAt: state.time + 2.5, _abilIdx: 0,
      _cvx: 0, _cvy: 0, _phase: (id * 2.399963) % TWO_PI, _side: id & 1 ? 1 : -1,
      _cell: -1, /** @type {any} */ _gn: null,
    };
    enemies.push(e);
    alive++;
    grid.dirty = true;
    if (isBoss && state.boss === null) state.boss = e;
    return e;
  }

  function otherBoss() {
    let found = null;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.boss && !e.dead) {
        if (e._final) return e;
        found = e;
      }
    }
    return found;
  }

  function win() {
    if (state.phase === 'lost' || state.phase === 'won') return;
    // 地上还没捡的金币直接入账
    for (let i = 0; i < pickups.length; i++) {
      if (pickups[i].kind === 'coin') {
        addCoins(pickups[i].value);
        pickups[i].value = 0;
        pickups[i]._gone = true;
      }
    }
    state.phase = 'won';
    state.choices = null;
    emit({ type: 'stageClear' });
    if (!inPickupLoop) compactPickups(); // 在拾取循环里 (炸弹炸死 Boss) 时, 由循环结束后统一压缩
  }

  /** @param {string} kind @param {number} x @param {number} y @param {number} value */
  function addPickup(kind, x, y, value) {
    if (pickups.length >= MAX_PICKUPS && (kind === 'xp' || kind === 'coin')) {
      for (let k = 0; k < 12; k++) {
        const q = pickups[mergeCur++ % pickups.length];
        if (q.kind === kind && !q._gone) {
          q.value += value;
          return q;
        }
      }
    }
    const p = { kind, x, y, value, _mag: false, _gone: false, _auto: kind === 'xp' || kind === 'coin' ? state.time + PICKUP_AUTO_AGE : Infinity };
    pickups.push(p);
    return p;
  }

  /** @param {any} e */
  function dropLoot(e) {
    const def = e._def;
    const xpScale = stage.xpMul || 1;
    if (e.boss) {
      const coins = Math.round((def.coin || 0) * stage.coinMul);
      if (e._final) {
        addCoins(coins); // 关底 Boss 一死就结算, 金币直接入账
        return;
      }
      if (def.xp > 0) {
        const part = (def.xp * xpScale) / 5;
        for (let i = 0; i < 5; i++) addPickup('xp', e.x + (rng() - 0.5) * 80, e.y + (rng() - 0.5) * 80, part);
      }
      const each = Math.max(1, Math.round(coins / 6));
      for (let i = 0; i < 6; i++) addPickup('coin', e.x + (rng() - 0.5) * 90, e.y + (rng() - 0.5) * 90, each);
      addPickup('heal', e.x - 24, e.y, 0.3);
      addPickup('magnet', e.x + 24, e.y, 1);
      return;
    }
    if (e.elite) {
      addPickup('xp', e.x, e.y, def.xp * ELITE.xp * xpScale);
      addPickup('coin', e.x + 10, e.y + 6, Math.max(1, Math.round(ELITE.coin * stage.coinMul)));
      const roll = rng();
      if (roll < 0.35) addPickup('heal', e.x - 12, e.y - 8, 0.25);
      else if (roll < 0.55) addPickup('magnet', e.x - 12, e.y - 8, 1);
      else if (roll < 0.7) addPickup('bomb', e.x - 12, e.y - 8, 1);
      return;
    }
    if (def.xp > 0) addPickup('xp', e.x, e.y, def.xp * xpScale);
    const roll = rng();
    if (roll < (def.coinChance || 0)) {
      addPickup('coin', e.x + 8, e.y + 4, Math.max(1, Math.round((def.coinValue || 1) * stage.coinMul)));
    } else if (roll > 0.994) {
      const k = rng();
      addPickup(k < 0.6 ? 'heal' : k < 0.85 ? 'magnet' : 'bomb', e.x - 8, e.y - 4, k < 0.6 ? 0.25 : 1);
    }
  }

  /** @param {any} e */
  function killEnemy(e) {
    e.dead = true;
    e.hp = 0;
    alive--;
    enemiesDirty = true;
    run.kills++;
    emit({ type: 'kill', x: e.x, y: e.y, enemyType: e.type, elite: e.elite, boss: e.boss });
    dropLoot(e);
    if (e.boss) {
      run.bossesKilled++;
      if (state.boss === e) state.boss = otherBoss();
      if (e._final) win();
    }
  }

  /** 不算击杀、不掉落地移除 (自爆)。 @param {any} e */
  function removeEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    alive--;
    enemiesDirty = true;
    if (state.boss === e) state.boss = otherBoss();
  }

  // ------------------------------------------------------------------ World API

  /**
   * @param {any} enemy @param {number} amount 暴击前的基础值
   * @param {{element?: string, source?: string, canCrit?: boolean}} [opts]
   * @returns {number} 实际伤害 (取整后, 事件里显示的数字)
   */
  function damageEnemy(enemy, amount, opts) {
    if (!enemy || enemy.dead || !(amount > 0)) return 0;
    let element = 'physical';
    let source = 'unknown';
    let canCrit = true;
    if (opts) {
      if (opts.element !== undefined) element = opts.element;
      if (opts.source) source = opts.source;
      if (opts.canCrit === false) canCrit = false;
    }
    let dmg = amount * (0.9 + 0.2 * rng());
    let crit = false;
    if (canCrit && rng() < stats.critChance) {
      crit = true;
      dmg *= stats.critMul;
    }
    const t = state.time;
    if (element === 'fire') {
      if (t < enemy.slowUntil || t < enemy.frozenUntil) dmg *= SYNERGY_MUL;
    } else if (element === 'poison') {
      if (t < enemy.shockedUntil) dmg *= SYNERGY_MUL;
    }
    dmg = Math.round(dmg);
    if (dmg < 1) dmg = 1;
    const dealt = dmg < enemy.hp ? dmg : enemy.hp;
    enemy.hp -= dmg;
    enemy.hitFlash = HIT_FLASH;
    run.damageDealt += dealt;
    run.damageBySource[source] = (run.damageBySource[source] || 0) + dealt;
    emit({ type: 'damage', x: enemy.x, y: enemy.y, amount: dmg, crit, element, source });
    if (enemy.hp <= 0) killEnemy(enemy);
    return dmg;
  }

  /** @param {any} enemy @param {string} kind @param {number} duration @param {number} [power] */
  function applyStatus(enemy, kind, duration, power) {
    if (!enemy || enemy.dead || !(duration > 0)) return;
    const t = state.time;
    switch (kind) {
      case 'slow': {
        let f = power === undefined ? 0.5 : power;
        if (f < 0) f = 0;
        else if (f > 1) f = 1;
        if (enemy.boss) f = 1 - (1 - f) * 0.5; // Boss 只吃一半的减速
        enemy.slowFactor = t < enemy.slowUntil ? Math.min(enemy.slowFactor, f) : f;
        if (t + duration > enemy.slowUntil) enemy.slowUntil = t + duration;
        break;
      }
      case 'freeze': {
        const d = enemy.boss ? duration * 0.3 : enemy.elite ? duration * 0.6 : duration;
        if (t + d > enemy.frozenUntil) enemy.frozenUntil = t + d;
        break;
      }
      case 'shock':
        if (t + duration > enemy.shockedUntil) enemy.shockedUntil = t + duration;
        break;
      case 'poison': {
        const p = power || 0;
        enemy.poisonDps = t < enemy.poisonUntil ? Math.max(enemy.poisonDps, p) : p;
        if (t + duration > enemy.poisonUntil) enemy.poisonUntil = t + duration;
        if (!enemy._dot) {
          enemy._dot = true;
          enemy._dotAt = t + DOT_TICK;
        }
        break;
      }
      case 'burn': {
        const p = power || 0;
        enemy.burnDps = t < enemy.burnUntil ? Math.max(enemy.burnDps, p) : p;
        if (t + duration > enemy.burnUntil) enemy.burnUntil = t + duration;
        if (!enemy._dot) {
          enemy._dot = true;
          enemy._dotAt = t + DOT_TICK;
        }
        break;
      }
      default:
        break;
    }
  }

  /** @param {any} enemy @param {number} dirX @param {number} dirY @param {number} dist */
  function knockback(enemy, dirX, dirY, dist) {
    if (!enemy || enemy.dead) return;
    const k = enemy._def.knock * (enemy.elite ? 0.5 : 1);
    if (!(k > 0)) return;
    const len = Math.sqrt(dirX * dirX + dirY * dirY);
    if (!(len > 0)) return;
    const d = (dist * k) / len;
    enemy.x += dirX * d;
    enemy.y += dirY * d;
    if (!grid.dirty) grid.relink(enemy);
  }

  function ensureGrid() {
    if (grid.dirty || grid.builtLen !== enemies.length) grid.rebuild(enemies, player.x, player.y);
  }

  /** @param {number} x @param {number} y @param {number} r @returns {any[]} */
  function enemiesInCircle(x, y, r) {
    ensureGrid();
    return grid.queryCircle(x, y, r, []);
  }

  /**
   * @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {number} width 线的总宽度
   * @returns {any[]} 按离 (x1,y1) 由近到远排序
   */
  function enemiesOnSegment(x1, y1, x2, y2, width) {
    ensureGrid();
    const out = grid.querySegment(x1, y1, x2, y2, (width || 0) / 2, []);
    if (out.length > 1) {
      sortX = x1;
      sortY = y1;
      out.sort(byDistToSortPoint);
    }
    return out;
  }

  /** @param {number} x @param {number} y @param {number} [maxDist] @param {Set<any>} [exclude] */
  function nearestEnemy(x, y, maxDist = Infinity, exclude) {
    ensureGrid();
    return grid.nearest(x, y, maxDist, exclude || null, null, 0);
  }

  /** @param {number} [maxDistFromPlayer] */
  function randomEnemy(maxDistFromPlayer = 700) {
    const n = enemies.length;
    if (n === 0 || alive === 0) return null;
    const m2 = maxDistFromPlayer * maxDistFromPlayer;
    for (let k = 0; k < 10; k++) {
      const e = enemies[(rng() * n) | 0];
      if (e.dead) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      if (dx * dx + dy * dy <= m2) return e;
    }
    // 兜底: 在范围内的怪里均匀选一个
    let count = 0;
    for (let i = 0; i < n; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      if (dx * dx + dy * dy <= m2) count++;
    }
    if (count === 0) return null;
    let pick = (rng() * count) | 0;
    for (let i = 0; i < n; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      if (dx * dx + dy * dy <= m2 && pick-- === 0) return e;
    }
    return null;
  }

  /** @param {any} p */
  function spawnProjectile(p) {
    if (p.kind === undefined) p.kind = 'bullet';
    if (p.skill === undefined) p.skill = '';
    if (p.x === undefined) p.x = player.x;
    if (p.y === undefined) p.y = player.y;
    if (p.vx === undefined) p.vx = 0;
    if (p.vy === undefined) p.vy = 0;
    if (p.angle === undefined) p.angle = p.vx !== 0 || p.vy !== 0 ? Math.atan2(p.vy, p.vx) : 0;
    if (p.r === undefined) p.r = 8;
    if (p.damage === undefined) p.damage = 0;
    if (p.element === undefined) p.element = 'physical';
    if (p.pierce === undefined) p.pierce = 1;
    if (p.life === undefined) p.life = 3;
    if (p.homing === undefined) p.homing = 0;
    if (p.data === undefined) p.data = {};
    p.dead = false;
    p._hit = null;
    p._target = null;
    p._retargetAt = 0;
    projectiles.push(p);
    return p;
  }

  /** @param {any} z */
  function spawnZone(z) {
    if (z.kind === undefined) z.kind = 'zone';
    if (z.skill === undefined) z.skill = '';
    if (z.x === undefined) z.x = player.x;
    if (z.y === undefined) z.y = player.y;
    if (z.r === undefined) z.r = 60;
    if (z.life === undefined) z.life = 1;
    if (!(z.tick > 0)) z.tick = 0.5;
    if (z.damage === undefined) z.damage = 0;
    if (z.element === undefined) z.element = 'physical';
    if (z.follow === undefined) z.follow = false;
    z.dead = false;
    z._t = 0;
    if (z.follow) {
      z.x = player.x;
      z.y = player.y;
    }
    zones.push(z);
    return z;
  }

  const world = {
    state,
    stage,
    rng,
    enemiesInCircle,
    enemiesOnSegment,
    nearestEnemy,
    randomEnemy,
    damageEnemy,
    applyStatus,
    knockback,
    spawnProjectile,
    spawnZone,
    emit,
    healPlayer,
    // ---- SPEC 之外的补充 (测试 / 调试 / 基准用) ----
    spawnEnemy,
    hurtPlayer,
    addXp,
    addCoins,
    addPickup,
  };

  // ------------------------------------------------------------------ 怪的远程弹 / 危险区

  /** @param {number} x @param {number} y @param {number} ang @param {number} speed @param {number} damage @param {string} kind @param {number} r */
  function enemyShot(x, y, ang, speed, damage, kind, r) {
    projectiles.push({
      kind, skill: '', hostile: true, x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, angle: ang, r,
      damage, element: kind === 'spit' ? 'poison' : 'fire', pierce: 1, life: 3.2, homing: 0, data: {}, dead: false,
      _hit: null, _target: null, _retargetAt: 0,
    });
  }

  /** @param {number} x @param {number} y @param {number} r @param {number} life @param {number} damage @param {any} owner */
  function dangerZone(x, y, r, life, damage, owner) {
    zones.push({
      kind: 'danger', skill: '', hostile: true, x, y, r, life, maxLife: life, tick: 1, damage, element: 'fire',
      follow: false, dead: false, owner, _t: 0,
    });
  }

  // ------------------------------------------------------------------ 刷怪

  /** @param {number} t */
  function pickType(t) {
    let m = mixes[0];
    for (let i = 1; i < mixes.length; i++) {
      if (mixes[i].t <= t) m = mixes[i];
      else break;
    }
    const roll = rng() * m.total;
    for (let i = 0; i < m.cum.length; i++) if (roll < m.cum[i]) return m.types[i];
    return m.types[m.types.length - 1];
  }

  /** @param {string} type @param {boolean} final */
  function spawnBoss(type, final) {
    pointAtAngle(rng() * TWO_PI, 0.92);
    const b = spawnEnemy(type, pt.x, pt.y, { final });
    if (final) state.boss = b;
    emit({ type: 'bossSpawn', name: ENEMY_TYPES[type].name });
    return b;
  }

  /** @param {number} dt */
  function updateSpawner(dt) {
    const t = state.time;
    const minis = stage.miniBosses;
    while (miniWarnIdx < minis.length && t >= minis[miniWarnIdx].t - 3) {
      emit({ type: 'bossWarning', name: ENEMY_TYPES[minis[miniWarnIdx].type].name });
      miniWarnIdx++;
    }
    while (miniIdx < minis.length && t >= minis[miniIdx].t) {
      spawnBoss(minis[miniIdx].type, false);
      miniIdx++;
    }
    if (!finalWarned && t >= stage.duration - 3) {
      finalWarned = true;
      emit({ type: 'bossWarning', name: ENEMY_TYPES[stage.boss].name });
    }
    if (!finalSpawned && t >= stage.duration) {
      finalSpawned = true;
      spawnBoss(stage.boss, true);
    }
    enrage = t > stage.duration + 60 ? 1 + (t - stage.duration - 60) / 15 : 1;

    const bursts = stage.bursts;
    while (burstIdx < bursts.length && t >= bursts[burstIdx].t) {
      const b = bursts[burstIdx++];
      let n = Math.min(b.count, SPAWN_CAP - alive);
      if (b.shape === 'ring') {
        const a0 = rng() * TWO_PI;
        for (let i = 0; i < n; i++) {
          pointAtAngle(a0 + (i / b.count) * TWO_PI, 1 + rng() * 0.12);
          spawnEnemy(b.type, pt.x, pt.y);
        }
      } else {
        ringPoint(1.12);
        const cx = pt.x;
        const cy = pt.y;
        for (; n > 0; n--) spawnEnemy(b.type, cx + (rng() - 0.5) * 130, cy + (rng() - 0.5) * 130);
      }
    }

    if (t >= nextElite) {
      nextElite += stage.eliteEvery;
      if (alive < SPAWN_CAP) {
        const type = stage.eliteTypes[(rng() * stage.eliteTypes.length) | 0];
        ringPoint(1);
        spawnEnemy(type, pt.x, pt.y, { elite: true });
      }
    }

    const phaseMul = finalSpawned ? stage.bossPhase : 1;
    let target = interp(stage.density, t) * phaseMul;
    if (target > SPAWN_CAP) target = SPAWN_CAP;
    budget += interp(stage.spawnRate, t) * phaseMul * dt;
    if (budget > 12) budget = 12;
    while (budget >= 1 && alive < target) {
      const type = pickType(t);
      const pack = ENEMY_TYPES[type].pack || 1;
      let n = 1 + ((rng() * pack) | 0);
      if (n > target - alive) n = Math.max(1, Math.floor(target - alive));
      ringPoint(1 + rng() * 0.1);
      const cx = pt.x;
      const cy = pt.y;
      for (let i = 0; i < n; i++) {
        spawnEnemy(type, cx + (i === 0 ? 0 : (rng() - 0.5) * 70), cy + (i === 0 ? 0 : (rng() - 0.5) * 70));
      }
      budget -= n;
    }
  }

  // ------------------------------------------------------------------ 怪: 互相推开

  function separate() {
    const heads = grid.heads;
    const used = grid.used;
    for (let u = 0, un = grid.usedN; u < un; u++) {
      const c = used[u];
      const cx = c % COLS;
      const cy = (c - cx) / COLS;
      const hasE = cx + 1 < COLS;
      const hasS = cy + 1 < ROWS;
      for (let a = heads[c]; a !== null; a = a._gn) {
        if (a.dead) continue;
        pushList(a, a._gn);
        if (hasE) pushList(a, heads[c + 1]);
        if (hasS) {
          if (cx > 0) pushList(a, heads[c + COLS - 1]);
          pushList(a, heads[c + COLS]);
          if (hasE) pushList(a, heads[c + COLS + 1]);
        }
      }
    }
  }

  /** @param {any} a @param {any} b */
  function pushList(a, b) {
    for (; b !== null; b = b._gn) {
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const min = (a.r + b.r) * 0.85;
      if (dx >= min || dx <= -min || dy >= min || dy <= -min) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || b.dead) continue;
      let push;
      if (d2 > 1e-4) {
        const d = Math.sqrt(d2);
        push = ((min - d) * 0.25) / d;
      } else {
        dx = a.id < b.id ? 1 : -1;
        dy = 0;
        push = 0.5;
      }
      const px = dx * push;
      const py = dy * push;
      a.x -= px;
      a.y -= py;
      b.x += px;
      b.y += py;
    }
  }

  // ------------------------------------------------------------------ 怪: AI

  /** @param {any} e @param {number} t */
  function tickDot(e, t) {
    const pOn = t < e.poisonUntil + EPS && e.poisonDps > 0;
    const bOn = t < e.burnUntil + EPS && e.burnDps > 0;
    if (pOn) {
      dmgOpts.element = 'poison';
      dmgOpts.source = 'poison';
      dmgOpts.canCrit = false;
      damageEnemy(e, e.poisonDps * DOT_TICK, dmgOpts);
    }
    if (bOn && !e.dead) {
      dmgOpts.element = 'fire';
      dmgOpts.source = 'burn';
      dmgOpts.canCrit = false;
      damageEnemy(e, e.burnDps * DOT_TICK, dmgOpts);
    }
    e._dotAt += DOT_TICK;
    if (e._dotAt > e.poisonUntil + EPS && e._dotAt > e.burnUntil + EPS) e._dot = false;
  }

  /** Boss 的技能。 @param {any} e @param {number} dist @param {number} nx @param {number} ny */
  function bossAbility(e, dist, nx, ny) {
    const def = e._def;
    const list = def.abilities || [];
    if (list.length === 0) return;
    const ab = list[e._abilIdx++ % list.length];
    const t = state.time;
    e._abilAt = t + (def.abilityCd || 3);
    const shotDmg = (def.shotDamage || 10) * stage.dmgMul;
    const shotSp = def.shotSpeed || 260;
    switch (ab) {
      case 'charge':
        e.state = 'windup';
        e._stateT = 0.7;
        break;
      case 'ring': {
        const n = def.ringCount || 12;
        const a0 = rng() * TWO_PI;
        for (let i = 0; i < n; i++) enemyShot(e.x, e.y, a0 + (i / n) * TWO_PI, shotSp * 0.8, shotDmg, 'bossorb', 11);
        e.state = 'cast';
        e._stateT = 0.5;
        break;
      }
      case 'spread': {
        const a0 = Math.atan2(ny, nx);
        for (let i = -2; i <= 2; i++) enemyShot(e.x, e.y, a0 + i * 0.2, shotSp, shotDmg, 'bossorb', 11);
        e.state = 'cast';
        e._stateT = 0.4;
        break;
      }
      case 'summon': {
        const n = def.summonCount || 4;
        const type = def.summonType || 'walker';
        for (let i = 0; i < n && alive < SPAWN_CAP; i++) {
          const a = rng() * TWO_PI;
          const d = e.r + 30 + rng() * 60;
          spawnEnemy(type, e.x + Math.cos(a) * d, e.y + Math.sin(a) * d);
        }
        e.state = 'cast';
        e._stateT = 0.6;
        break;
      }
      case 'slam': {
        const n = def.slamCount || 1;
        const r = def.slamR || 130;
        const dmg = e.damage * 1.4;
        for (let i = 0; i < n; i++) {
          const ox = i === 0 ? 0 : (rng() - 0.5) * 420;
          const oy = i === 0 ? 0 : (rng() - 0.5) * 420;
          dangerZone(player.x + ox, player.y + oy, r, 0.95 + i * 0.12, dmg, e);
        }
        e.state = 'cast';
        e._stateT = 0.8;
        break;
      }
      default:
        break;
    }
  }

  /** @param {number} dt */
  function updateEnemies(dt) {
    const t = state.time;
    const pr = player.r;
    const ram = stats.ramDamage;
    const pSpeed2 = player.vx * player.vx + player.vy * player.vy;
    const ramOn = ram > 0 && pSpeed2 > stats.speed * stats.speed * 0.04;
    const n = enemies.length;
    for (let i = 0; i < n; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      if (e.hitFlash > 0) {
        e.hitFlash -= dt;
        if (e.hitFlash < 0) e.hitFlash = 0;
      }
      if (e._dot && t >= e._dotAt - EPS) {
        tickDot(e, t);
        if (e.dead) continue;
      }
      const px = player.x;
      const py = player.y;
      let dx = px - e.x;
      let dy = py - e.y;
      if (dx > RELOCATE_X || dx < -RELOCATE_X || dy > RELOCATE_Y || dy < -RELOCATE_Y) {
        // 被甩得太远: 挪回视野外的刷怪环 (血量、状态保留)
        if (e.boss) pointAtAngle(rng() * TWO_PI, 0.95);
        else ringPoint(1);
        e.x = pt.x;
        e.y = pt.y;
        if (e.state === 'fuse') e.state = 'chase';
        continue;
      }
      let d2 = dx * dx + dy * dy;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        d = 1e-6;
        dx = 1e-6;
        dy = 0;
      }
      const nx = dx / d;
      const ny = dy / d;
      let moved = true;
      if (t < e.frozenUntil) {
        moved = false; // 冻住: 不动, 不放技能, 引信也暂停
      } else {
        let sp = e.speed;
        if (t < e.slowUntil) sp *= e.slowFactor;
        const step = sp * dt;
        switch (e._ai) {
          case AI_CHASE:
            e.x += nx * step;
            e.y += ny * step;
            break;
          case AI_RUNNER: {
            const w = Math.sin(t * 2.6 + e._phase) * 0.55;
            e.x += (nx - ny * w) * step;
            e.y += (ny + nx * w) * step;
            break;
          }
          case AI_SPITTER: {
            const def = e._def;
            const range = def.range;
            if (d > range) {
              e.x += nx * step;
              e.y += ny * step;
            } else if (d < range * 0.6) {
              e.x -= nx * step * 0.7;
              e.y -= ny * step * 0.7;
            } else {
              e.x += -ny * e._side * step * 0.5;
              e.y += nx * e._side * step * 0.5;
            }
            if (t >= e._shotAt && d < range * 1.3 && dx < SPAWN_HW && dx > -SPAWN_HW && dy < SPAWN_HH && dy > -SPAWN_HH) {
              e._shotAt = t + def.shotCd * (0.85 + 0.3 * rng());
              const dmg = def.shotDamage * stage.dmgMul * (e.elite ? ELITE.damage : 1);
              enemyShot(e.x, e.y, Math.atan2(ny, nx), def.shotSpeed, dmg, 'spit', e.elite ? 11 : 8);
              if (e.elite) {
                enemyShot(e.x, e.y, Math.atan2(ny, nx) + 0.25, def.shotSpeed, dmg, 'spit', 11);
                enemyShot(e.x, e.y, Math.atan2(ny, nx) - 0.25, def.shotSpeed, dmg, 'spit', 11);
              }
            }
            break;
          }
          case AI_EXPLODER: {
            const def = e._def;
            if (e.state === 'fuse') {
              e._stateT -= dt;
              e.hitFlash = HIT_FLASH;
              if (e._stateT <= 0) {
                emit({ type: 'fx', kind: 'explosion', x: e.x, y: e.y, r: def.blastR, hostile: true });
                const lim = def.blastR + pr * 0.5;
                if (d2 < lim * lim) hurtPlayer(e.damage * enrage);
                removeEnemy(e);
                continue;
              }
              moved = false;
            } else if (d < def.triggerR + pr) {
              e.state = 'fuse';
              e._stateT = def.fuse;
              dangerZone(e.x, e.y, def.blastR, def.fuse, 0, e);
              moved = false;
            } else {
              e.x += nx * step;
              e.y += ny * step;
            }
            break;
          }
          default: {
            // Boss
            const st = e.state;
            if (st === 'chase') {
              const rage = e._final && enrage > 1 ? (enrage < 5 ? enrage : 5) : 1; // 狂暴后越追越快
              e.x += nx * step * rage;
              e.y += ny * step * rage;
              if (t >= e._abilAt && d < 900) bossAbility(e, d, nx, ny);
            } else if (st === 'windup') {
              e._stateT -= dt;
              moved = false;
              if (e._stateT <= 0) {
                e.state = 'charge';
                e._stateT = 0.65;
                e._cvx = nx;
                e._cvy = ny;
              }
            } else if (st === 'charge') {
              const cs = (e._def.chargeSpeed || 500) * (t < e.slowUntil ? e.slowFactor : 1) * dt;
              e.x += e._cvx * cs;
              e.y += e._cvy * cs;
              e._stateT -= dt;
              if (e._stateT <= 0) e.state = 'chase';
            } else {
              e._stateT -= dt;
              moved = false;
              if (e._stateT <= 0) e.state = 'chase';
            }
            break;
          }
        }
      }
      // 接触: 推出车身、接触伤害、撞击
      if (moved) {
        dx = px - e.x;
        dy = py - e.y;
        d2 = dx * dx + dy * dy;
      }
      const cr = pr + e.r;
      if (d2 < cr * cr) {
        d = Math.sqrt(d2);
        let ux;
        let uy;
        if (d > 1e-6) {
          ux = dx / d;
          uy = dy / d;
        } else {
          ux = 1;
          uy = 0;
        }
        e.x = px - ux * cr;
        e.y = py - uy * cr;
        if (t >= e._atkAt && t >= e.frozenUntil && e._ai !== AI_EXPLODER) {
          const dmg = e.damage * enrage * (e.state === 'charge' ? 1.5 : 1);
          if (hurtPlayer(dmg)) e._atkAt = t + CONTACT_CD;
        }
        if (ramOn && t >= e._ramAt) {
          e._ramAt = t + RAM_CD;
          dmgOpts.element = 'physical';
          dmgOpts.source = 'ram';
          dmgOpts.canCrit = true;
          damageEnemy(e, ram, dmgOpts);
          if (!e.dead) {
            const k = e._def.knock * (e.elite ? 0.5 : 1);
            e.x -= ux * 46 * k;
            e.y -= uy * 46 * k;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ 弹体

  /** @param {number} dt */
  function updateProjectiles(dt) {
    const t = state.time;
    const n = projectiles.length; // 这一步里新生成的弹体下一步才处理
    for (let i = 0; i < n; i++) {
      const p = projectiles[i];
      if (p.dead) continue;

      if (p.hostile) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        const dx = p.x - player.x;
        const dy = p.y - player.y;
        const rr = p.r + player.r * 0.8;
        if (dx * dx + dy * dy < rr * rr) {
          hurtPlayer(p.damage * enrage);
          p.dead = true;
        } else if (p.life <= EPS) {
          p.dead = true;
        }
        continue;
      }

      const ox = p.x;
      const oy = p.y;
      if (p.update) {
        p.update(world, p, dt);
        if (p.dead) continue;
      }
      if (!p.manual) {
        if (p.homing > 0) {
          let tg = p._target;
          if (tg !== null && (tg.dead || (p._hit !== null && p._hit.has(tg.id) && t < p._hit.get(tg.id)))) tg = null;
          if (tg === null && t >= p._retargetAt) {
            tg = grid.nearest(p.x, p.y, 760, null, p._hit, t);
            p._retargetAt = t + 0.1;
          }
          p._target = tg;
          if (tg !== null) {
            const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
            if (sp > 0) {
              let cur = Math.atan2(p.vy, p.vx);
              let diff = Math.atan2(tg.y - p.y, tg.x - p.x) - cur;
              while (diff > Math.PI) diff -= TWO_PI;
              while (diff < -Math.PI) diff += TWO_PI;
              const maxTurn = p.homing * dt;
              if (diff > maxTurn) diff = maxTurn;
              else if (diff < -maxTurn) diff = -maxTurn;
              cur += diff;
              p.vx = Math.cos(cur) * sp;
              p.vy = Math.sin(cur) * sp;
              p.angle = cur;
            }
          }
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      p.life -= dt;

      // 碰撞: 从上一步的位置扫到现在的位置, 快的弹体不会穿过怪
      hitScratch.length = 0;
      grid.querySegment(ox, oy, p.x, p.y, p.r, hitScratch);
      const m = hitScratch.length;
      if (m > 0) {
        if (m > 1 && p.pierce < m) {
          sortX = ox;
          sortY = oy;
          hitScratch.sort(byDistToSortPoint);
        }
        const interval = p.hitInterval;
        for (let j = 0; j < m; j++) {
          const e = hitScratch[j];
          if (e.dead) continue;
          let hit = p._hit;
          if (hit !== null) {
            const until = hit.get(e.id);
            if (until !== undefined && t < until - EPS) continue;
          }
          if (interval !== undefined || p.pierce > 1 || p.onHit) {
            if (hit === null) hit = p._hit = new Map();
            else if (hit.size > 400 && interval !== undefined) pruneHits(hit, t);
            hit.set(e.id, interval !== undefined ? t + interval : Infinity);
          }
          if (p.damage > 0) {
            dmgOpts.element = p.element;
            dmgOpts.source = p.skill;
            dmgOpts.canCrit = true;
            damageEnemy(e, p.damage, dmgOpts);
          }
          if (p.onHit) p.onHit(world, p, e);
          p.pierce--;
          if (p.pierce <= 0 || p.dead) break;
        }
        hitScratch.length = 0;
      }

      if (!p.dead && (p.pierce <= 0 || p.life <= EPS)) {
        p.dead = true;
        if (p.onExpire) p.onExpire(world, p);
      }
    }
  }

  /** @param {Map<number, number>} hit @param {number} t */
  function pruneHits(hit, t) {
    for (const [id, until] of hit) if (until <= t) hit.delete(id);
  }

  // ------------------------------------------------------------------ 区域

  /** @param {number} dt */
  function updateZones(dt) {
    const n = zones.length;
    for (let i = 0; i < n; i++) {
      const z = zones[i];
      if (z.dead) continue;
      if (z.hostile) {
        const owner = z.owner;
        if (owner && owner.dead) {
          z.dead = true;
          continue;
        }
        if (owner && owner._ai === AI_EXPLODER) {
          if (owner.state !== 'fuse') {
            z.dead = true; // 自爆者被挪走 / 引信取消
            continue;
          }
          if (state.time < owner.frozenUntil) continue; // 冻住时引信暂停
        }
        z.life -= dt;
        if (z.life <= EPS) {
          z.dead = true;
          if (z.damage > 0) {
            emit({ type: 'fx', kind: 'explosion', x: z.x, y: z.y, r: z.r, hostile: true });
            const dx = player.x - z.x;
            const dy = player.y - z.y;
            const lim = z.r + player.r * 0.5;
            if (dx * dx + dy * dy < lim * lim) hurtPlayer(z.damage * enrage);
          }
        }
        continue;
      }
      if (z.follow) {
        z.x = player.x;
        z.y = player.y;
      }
      if (z._t <= EPS) {
        z._t += z.tick;
        const list = z.onTick ? [] : zoneScratch;
        list.length = 0;
        grid.queryCircle(z.x, z.y, z.r, list);
        const st = z.status;
        for (let j = 0, m = list.length; j < m; j++) {
          const e = list[j];
          if (e.dead) continue;
          if (z.damage > 0) {
            dmgOpts.element = z.element;
            dmgOpts.source = z.skill;
            dmgOpts.canCrit = true;
            damageEnemy(e, z.damage, dmgOpts);
          }
          if (st && !e.dead) applyStatus(e, st.kind, st.duration, st.power);
        }
        if (z.onTick) z.onTick(world, z, list);
        else zoneScratch.length = 0;
      }
      z._t -= dt;
      z.life -= dt;
      if (z.life <= EPS) z.dead = true;
    }
  }

  // ------------------------------------------------------------------ 拾取

  /** @param {any} p */
  function collect(p) {
    switch (p.kind) {
      case 'xp':
        addXp(p.value);
        break;
      case 'coin':
        addCoins(p.value);
        break;
      case 'heal':
        healPlayer(player.maxHp * p.value);
        break;
      case 'magnet':
        for (let i = 0; i < pickups.length; i++) {
          const q = pickups[i];
          if (q.kind === 'xp' || q.kind === 'coin') q._mag = true;
        }
        break;
      case 'bomb': {
        const R = 760;
        emit({ type: 'fx', kind: 'ring', x: player.x, y: player.y, r: R });
        const R2 = R * R;
        const n = enemies.length;
        for (let i = 0; i < n; i++) {
          const e = enemies[i];
          if (e.dead) continue;
          const dx = e.x - player.x;
          const dy = e.y - player.y;
          if (dx * dx + dy * dy > R2) continue;
          const amount = e.boss ? stats.attack * 8 : e.elite ? Math.max(stats.attack * 8, e.maxHp * 0.5) : e.maxHp * 2;
          damageEnemy(e, amount, { element: 'fire', source: 'bomb', canCrit: false });
        }
        break;
      }
      default:
        break;
    }
    emit({ type: 'pickup', kind: p.kind });
  }

  /** @param {number} dt */
  function updatePickups(dt) {
    const t = state.time;
    const px = player.x;
    const py = player.y;
    const pr = stats.pickupRadius;
    const pr2 = pr * pr;
    const grab = player.r + 4;
    const step = Math.max(560, stats.speed * 2) * dt;
    inPickupLoop = true;
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (p._gone) continue;
      const dx = px - p.x;
      const dy = py - p.y;
      const d2 = dx * dx + dy * dy;
      if (!p._mag) {
        if (d2 > pr2 && !(t >= p._auto)) continue; // 外部直接 push 进来的拾取物没有 _auto: 只在范围内才吸
        p._mag = true;
      }
      const d = Math.sqrt(d2);
      if (d <= grab + step) {
        p._gone = true;
        collect(p);
      } else {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
      }
    }
    inPickupLoop = false;
    compactPickups(); // collect 里可能又掉出新的拾取物, 所以放在循环之后
  }

  function compactPickups() {
    let w = 0;
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p._gone) pickups[w++] = p;
    }
    pickups.length = w;
  }

  // ------------------------------------------------------------------ 步进

  /** @param {any[]} arr */
  function compact(arr) {
    let w = 0;
    for (let i = 0, n = arr.length; i < n; i++) {
      const o = arr[i];
      if (!o.dead) arr[w++] = o;
    }
    arr.length = w;
  }

  /**
   * @param {number} [dt]
   * @param {{moveX?: number, moveY?: number}} [input]
   */
  function step(dt = DT, input) {
    if (state.phase !== 'playing') return;
    state.time += dt;
    updatePlayer(dt, input);
    if (!noSpawn) updateSpawner(dt);
    separate();
    updateEnemies(dt);
    grid.rebuild(enemies, player.x, player.y);
    if (state.phase === 'playing') {
      skills.update(world, dt);
      syncMaxHp();
      if (grid.dirty) grid.rebuild(enemies, player.x, player.y);
      updateProjectiles(dt);
      if (grid.dirty) grid.rebuild(enemies, player.x, player.y);
      updateZones(dt);
      updatePickups(dt);
    }
    if (state.phase !== 'playing') compactPickups();
    // 外部代码直接把怪标成 dead (没走 damageEnemy) 时, 这里也能发现并清掉
    if (grid.count !== enemies.length) enemiesDirty = true;
    if (enemiesDirty) {
      compact(enemies);
      enemiesDirty = false;
      if (alive !== enemies.length) alive = enemies.length;
    }
    compact(projectiles);
    compact(zones);
  }

  function drainEvents() {
    const out = events;
    events = [];
    return out;
  }

  const game = { state, world, step, choose, drainEvents };
  skills.init(world);
  syncMaxHp();
  return game;
}
