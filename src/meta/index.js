// @ts-check
/**
 * meta — 局外的汽车升级 (车库) 逻辑。不碰 DOM, 能在 Node 里跑。给玩家看的文字都从 src/i18n 取。
 * 契约见 SPEC.md 5.1。
 */
import { t, textProps } from '../i18n/index.js';

export const SAVE_KEY = 'ylkb.save.v1';
/** 设置 (难度、语言) 单独存一个键: 存档格式和玩家已有的存档都不用动。 */
export const SETTINGS_KEY = 'ylkb.settings.v1';
export const SAVE_VERSION = 1;
export const START_COINS = 200;
export const MAX_TIER = 5;
export const LEVELS_PER_TIER = 5;
export const MAX_PART_LEVEL = MAX_TIER * LEVELS_PER_TIER;
/** 关卡总数 (SPEC 2.1: 共 5 关)。meta 不 import core, 所以写在这里。 */
export const STAGE_COUNT = 5;

/**
 * @typedef {'weapon'|'armor'|'engine'|'tires'|'radar'|'scope'} PartId
 * @typedef {{id: PartId, name: string, glyph: string, color: string, desc: string}} PartDef
 * @typedef {{tier: number, name: string, desc: string, partCap: number, cost: number, perk: string,
 *            perkName: string, statMul: number, speedMul: number, coinMul: number}} TierDef
 * @typedef {{version: 1, coins: number, tier: number, parts: Record<PartId, number>, stageUnlocked: number,
 *            stats: {runs: number, kills: number, wins: number}}} Save
 * @typedef {{tier: number, maxHp: number, attack: number, speed: number, critChance: number, critMul: number,
 *            damageReduction: number, regen: number, pickupRadius: number, xpMul: number, coinMul: number,
 *            cooldownMul: number, ramDamage: number, skillSlots: number, startSkills: string[]}} CarStats
 * @typedef {{tier: number, parts: Record<PartId, number>}} CarAppearance
 * @typedef {{getItem(key: string): string|null, setItem(key: string, value: string): void, removeItem(key: string): void}} StorageLike
 */

/** name / glyph / desc 按当前语言从 src/i18n 的表里取 (part.<id>.name / .glyph / .desc)。 @param {PartId} id @param {string} color @returns {Readonly<PartDef>} */
const partDef = (id, color) => Object.freeze(/** @type {PartDef} */ (textProps({ id, color }, { name: `part.${id}.name`, glyph: `part.${id}.glyph`, desc: `part.${id}.desc` })));

/** @type {ReadonlyArray<Readonly<PartDef>>} 顺序同 SPEC 2.2 的表 */
export const PARTS = Object.freeze([
  partDef('weapon', '#e2553d'),
  partDef('armor', '#8fa3b5'),
  partDef('engine', '#ff9a2f'),
  partDef('tires', '#d0a45c'),
  partDef('radar', '#4fc3f7'),
  partDef('scope', '#c58bff'),
]);

/** @type {ReadonlyArray<PartId>} */
export const PART_IDS = Object.freeze(PARTS.map((p) => p.id));

/** 新存档 (T1, 部件全 0 级) 的基准值, 同 SPEC 5.1。 */
const BASE = Object.freeze({
  maxHp: 100, attack: 100, speed: 230, critChance: 0.05, critMul: 2, pickupRadius: 90,
});

/**
 * 部件数值。每级的加成都是线性叠加 (同一乘区), 阶级是另一个乘区。
 * cost(level) = 取整(baseCost × costGrowth^level), level 是升级前的等级。
 *
 * costGrowth 和各阶的进阶费用要对着 core 的实际金币产出和关卡难度来定 (后面几关给的金币比
 * SPEC 2.2 说的 "一局 300~500" 多得多), 所以 core 一改, 下面的局数就跟着变。
 * 改动前的数值 (costGrowth 1.2, 进阶 1500 / 5000 / 12000 / 25000; 现在的进阶费见本注释末尾) 在 2026-12-12 的 core + skills 快照上实测:
 *   - 21:21 的快照: 通关一局入账约 第 1 关 500, 第 2 关 1350, 第 3 关 3300, 第 4 关 7000, 第 5 关 14300;
 *     一路打一路把金币花光, 到满级 (T5, 部件全 25 级) 用了 68~84 局 (6 个种子);
 *     qa 的 dev/progression.js (20 个种子) 打通第 5 关的中位数 69 局, 各关之前刷关局数的中位数最大 11。
 *   - 21:32 的快照: dev/progression.js (20 个种子) 中位数 67 局, 刷关中位数最大 10, 单个种子最多 21。
 *     (SPEC M6 要 30~80 局、刷关 <= 12 局; 刷关这一条离上限很近。)
 * 这些局数只对上面的快照成立: 同一天更早、更容易的 core 上, 同样的打法只要一半的局数。
 * core 定稿后要重新量一次, 需要的话只调 costGrowth 和 TIERS[].cost 这两处。
 *
 * 2026-12-12 coordinator 改动 (SPEC M10): 进阶费从 1500 / 5000 / 12000 / 25000 降到 1000 / 3500 / 8000 / 16000。
 * 原因: qa 在提交 3632e51 上量到, 没升级的局里有 33% 是"部件全到上限, 在攒进阶费", 最长连续 11 局没东西可买。
 * 上面那些局数是改动前量的, 改动后的数字见 qa 的 dev/out/progression-*.json。
 */
export const BALANCE = Object.freeze({
  costGrowth: 1.2,
  weapon: Object.freeze({ baseCost: 100, attack: 0.12 }),
  armor: Object.freeze({ baseCost: 100, maxHp: 0.16, damageReduction: 0.018 }),
  engine: Object.freeze({ baseCost: 110, speed: 0.012, cooldown: 0.016 }),
  tires: Object.freeze({ baseCost: 90, ram: 20 }),
  radar: Object.freeze({ baseCost: 90, pickup: 0.06, xp: 0.02 }),
  scope: Object.freeze({ baseCost: 110, critChance: 0.018, critMul: 0.04 }),
  /** T2 特性: 撞击伤害基础值 */
  ramPerkBase: 40,
  /** T4 特性: 每秒回复最大生命的比例 */
  regenPerkRatio: 0.01,
  /** T5 特性: 开局多带的技能 */
  extraStartSkill: 'missile',
});

/**
 * name / desc / perkName / perk 按当前语言从 src/i18n 的表里取 (tier.<n>.name / .desc / .perkName / .perk)。
 * 注意: 这些文字里写了数字 (例如 "×1.2"、"+40"), 改 statMul 或 BALANCE.ramPerkBase 时五张语言表都要跟着改。
 * @param {Omit<TierDef, 'name'|'desc'|'perkName'|'perk'>} d @returns {Readonly<TierDef>}
 */
const tierDef = (d) => Object.freeze(/** @type {TierDef} */ (textProps(d, {
  name: `tier.${d.tier}.name`, desc: `tier.${d.tier}.desc`, perkName: `tier.${d.tier}.perkName`, perk: `tier.${d.tier}.perk`,
})));

/** @type {ReadonlyArray<Readonly<TierDef>>} cost = 升到这一阶要花的金币 (T1 为 0) */
export const TIERS = Object.freeze([
  tierDef({ tier: 1, partCap: 5, cost: 0, statMul: 1, speedMul: 1, coinMul: 1 }),
  tierDef({ tier: 2, partCap: 10, cost: 1000, statMul: 1.2, speedMul: 1.03, coinMul: 1.1 }),
  tierDef({ tier: 3, partCap: 15, cost: 3500, statMul: 1.45, speedMul: 1.06, coinMul: 1.2 }),
  tierDef({ tier: 4, partCap: 20, cost: 8000, statMul: 1.7, speedMul: 1.09, coinMul: 1.35 }),
  tierDef({ tier: 5, partCap: 25, cost: 16000, statMul: 2, speedMul: 1.12, coinMul: 1.5 }),
]);

const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;
const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
/** 去掉浮点噪声后的百分数, 例如 0.018*3 → 5.4 */
const pctN = (/** @type {number} */ v) => r1(v * 100);

/** @param {number} tier */
function clampTier(tier) {
  const t = Math.floor(Number(tier));
  return Number.isFinite(t) ? Math.min(MAX_TIER, Math.max(1, t)) : 1;
}

/**
 * 把 id 的部件从 level 升到 level+1 的价格。level >= 25 时为 null。
 * @param {string} id
 * @param {number} level 升级前的等级
 * @returns {number|null}
 */
export function partCostAt(id, level) {
  const b = /** @type {any} */ (BALANCE)[id];
  if (!b || typeof b.baseCost !== 'number' || !PART_IDS.includes(/** @type {PartId} */ (id))) return null;
  if (!(level >= 0) || level >= MAX_PART_LEVEL) return null;
  const raw = b.baseCost * Math.pow(BALANCE.costGrowth, level);
  const step = raw < 1000 ? 5 : raw < 10000 ? 50 : 100; // 价格取整成好读的数
  return Math.round(raw / step) * step;
}

/**
 * 部件在某一级时的累计效果文字 (只算部件自己的加成, 不含阶级乘区)。
 * @param {string} id
 * @param {number} level
 * @returns {string}
 */
export function partEffectText(id, level) {
  const L = Math.max(0, Math.floor(Number(level) || 0));
  const B = BALANCE;
  /** @type {Record<string, number>|null} 这一级的数字; 句式在 src/i18n 的 part.<id>.effect 里 */
  let args = null;
  switch (id) {
    case 'weapon': args = { a: pctN(B.weapon.attack * L) }; break;
    case 'armor': args = { a: pctN(B.armor.maxHp * L), b: pctN(B.armor.damageReduction * L) }; break;
    case 'engine': args = { a: pctN(B.engine.speed * L), b: pctN(B.engine.cooldown * L) }; break;
    case 'tires': args = { a: B.tires.ram * L }; break;
    case 'radar': args = { a: pctN(B.radar.pickup * L), b: pctN(B.radar.xp * L) }; break;
    case 'scope': args = { a: pctN(B.scope.critChance * L), b: pctN(B.scope.critMul * L) }; break;
    default: return '';
  }
  return t(`part.${id}.effect`, args);
}

/**
 * 纯函数: 由阶级和部件等级算出 CarStats。
 * @param {number} tier 1..5
 * @param {Partial<Record<PartId, number>>} [parts]
 * @returns {CarStats}
 */
export function computeCarStats(tier, parts = {}) {
  const t = clampTier(tier);
  const T = TIERS[t - 1];
  const lv = (/** @type {PartId} */ id) => Math.max(0, Math.min(MAX_PART_LEVEL, Math.floor(Number(parts[id]) || 0)));
  const w = lv('weapon'), a = lv('armor'), e = lv('engine'), ti = lv('tires'), ra = lv('radar'), s = lv('scope');
  const maxHp = Math.round(BASE.maxHp * (1 + BALANCE.armor.maxHp * a) * T.statMul);
  return {
    tier: t,
    maxHp,
    attack: Math.round(BASE.attack * (1 + BALANCE.weapon.attack * w) * T.statMul),
    speed: Math.round(BASE.speed * (1 + BALANCE.engine.speed * e) * T.speedMul),
    critChance: r3(BASE.critChance + BALANCE.scope.critChance * s),
    critMul: r2(BASE.critMul + BALANCE.scope.critMul * s),
    damageReduction: r3(BALANCE.armor.damageReduction * a),
    regen: t >= 4 ? r1(maxHp * BALANCE.regenPerkRatio) : 0,
    pickupRadius: Math.round(BASE.pickupRadius * (1 + BALANCE.radar.pickup * ra)),
    xpMul: r2(1 + BALANCE.radar.xp * ra),
    coinMul: T.coinMul,
    cooldownMul: r3(1 - BALANCE.engine.cooldown * e),
    ramDamage: Math.round(((t >= 2 ? BALANCE.ramPerkBase : 0) + BALANCE.tires.ram * ti) * T.statMul),
    skillSlots: 5 + (t >= 3 ? 1 : 0),
    startSkills: t >= 5 ? ['machinegun', BALANCE.extraStartSkill] : ['machinegun'],
  };
}

/**
 * 从新存档升到满级 (T5, 部件全 25 级) 的总花费。
 * @returns {{parts: number, tiers: number, total: number, byPart: Record<string, number>}}
 */
export function totalCostToMax() {
  /** @type {Record<string, number>} */
  const byPart = {};
  let parts = 0;
  for (const id of PART_IDS) {
    let sum = 0;
    for (let l = 0; l < MAX_PART_LEVEL; l++) sum += /** @type {number} */ (partCostAt(id, l));
    byPart[id] = sum;
    parts += sum;
  }
  const tiers = TIERS.reduce((acc, t) => acc + t.cost, 0);
  return { parts, tiers, total: parts + tiers, byPart };
}

/** @returns {Save} */
export function freshSave() {
  return {
    version: SAVE_VERSION,
    coins: START_COINS,
    tier: 1,
    parts: { weapon: 0, armor: 0, engine: 0, tires: 0, radar: 0, scope: 0 },
    stageUnlocked: 1,
    stats: { runs: 0, kills: 0, wins: 0 },
  };
}

/** 只在内存里的 storage (Node 里没有 localStorage, 或浏览器禁用了存储时用)。 @returns {StorageLike} */
export function createMemoryStorage() {
  /** @type {Map<string, string>} */
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? /** @type {string} */ (map.get(k)) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

/** 浏览器禁用了存储时, 光是读 globalThis.localStorage 就会抛 SecurityError。 @returns {StorageLike|undefined} */
function defaultStorage() {
  try { return /** @type {any} */ (globalThis).localStorage; } catch { return undefined; }
}

const isCount = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isInt = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isInteger(v);

/**
 * 解析并校验存档文本。不合法 (损坏 / 版本不对 / 字段越界) 返回 null。
 * @param {unknown} raw
 * @returns {Save|null}
 */
export function parseSave(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  /** @type {any} */
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  if (d.version !== SAVE_VERSION) return null;
  if (!isCount(d.coins)) return null;
  if (!isInt(d.tier) || d.tier < 1 || d.tier > MAX_TIER) return null;
  if (!d.parts || typeof d.parts !== 'object' || Array.isArray(d.parts)) return null;
  const cap = d.tier * LEVELS_PER_TIER;
  /** @type {any} */
  const parts = {};
  for (const id of PART_IDS) {
    const l = d.parts[id];
    if (!isInt(l) || l < 0 || l > cap) return null;
    parts[id] = l;
  }
  if (!isInt(d.stageUnlocked) || d.stageUnlocked < 1) return null;
  const st = d.stats && typeof d.stats === 'object' ? d.stats : {};
  const cnt = (/** @type {unknown} */ v) => (isCount(v) ? Math.floor(/** @type {number} */ (v)) : 0);
  return {
    version: SAVE_VERSION,
    coins: Math.floor(d.coins),
    tier: d.tier,
    parts,
    stageUnlocked: Math.min(STAGE_COUNT, d.stageUnlocked),
    stats: { runs: cnt(st.runs), kills: cnt(st.kills), wins: cnt(st.wins) },
  };
}

/**
 * 创建 meta。
 * @param {StorageLike} [storage] 只需 getItem/setItem/removeItem; 缺省用 localStorage, 没有就用内存。
 */
export function createMeta(storage = defaultStorage()) {
  /** @type {StorageLike} */
  const store = storage && typeof storage.getItem === 'function' ? storage : createMemoryStorage();
  /** @type {Set<() => void>} */
  const listeners = new Set();

  /** @returns {Save} */
  function load() {
    let raw = null;
    try { raw = store.getItem(SAVE_KEY); } catch { raw = null; }
    return parseSave(raw) || freshSave();
  }

  /** @type {Save} */
  let save = load();

  /** @returns {{difficulty: string, lang: string}} 读不到或损坏时给默认值, 不抛异常。lang 为空 = 玩家没选过语言 */
  function loadSettings() {
    const out = { difficulty: 'normal', lang: '' };
    try {
      const d = JSON.parse(store.getItem(SETTINGS_KEY) || 'null');
      if (d && typeof d === 'object' && !Array.isArray(d)) {
        if (typeof d.difficulty === 'string' && d.difficulty.length <= 32) out.difficulty = d.difficulty;
        if (typeof d.lang === 'string' && d.lang.length <= 16) out.lang = d.lang;
      }
    } catch { /* 损坏: 用默认值 */ }
    return out;
  }
  function saveSettings() {
    /** @type {{difficulty: string, lang?: string}} */
    const d = { difficulty: settings.difficulty };
    if (settings.lang) d.lang = settings.lang;
    try { store.setItem(SETTINGS_KEY, JSON.stringify(d)); } catch { /* 存储不可用: 只留在内存里 */ }
  }
  let settings = loadSettings();

  function persist() {
    try { store.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* 存储不可用: 只留在内存里 */ }
    for (const fn of [...listeners]) {
      try { fn(); } catch { /* 监听者的错误不影响存档 */ }
    }
  }

  const isPart = (/** @type {string} */ id) => PART_IDS.includes(/** @type {PartId} */ (id));
  const partCap = () => save.tier * LEVELS_PER_TIER;
  const partLevel = (/** @type {string} */ id) => (isPart(id) ? save.parts[/** @type {PartId} */ (id)] : 0);

  /** @param {string} id @returns {number|null} */
  function partCost(id) {
    if (!isPart(id)) return null;
    const l = partLevel(id);
    return l >= partCap() ? null : partCostAt(id, l);
  }

  /** @returns {{ok: boolean, reason?: string, cost: number}} */
  function canTierUp() {
    if (save.tier >= MAX_TIER) return { ok: false, reason: t('tierup.max'), cost: 0 };
    const cost = TIERS[save.tier].cost;
    const cap = partCap();
    const lacking = PARTS.filter((p) => save.parts[p.id] < cap).map((p) => p.name);
    if (lacking.length) return { ok: false, reason: t('tierup.lacking', { cap, list: lacking.join(t('list.sep')) }), cost };
    if (save.coins < cost) return { ok: false, reason: t('tierup.coins', { n: cost - save.coins }), cost };
    return { ok: true, cost };
  }

  const meta = {
    /** 当前存档 (活对象; 直接改它之后要调 meta.persist())。 @returns {Save} */
    get save() { return save; },

    partLevel,
    partCap,
    partCost,
    partEffectText,

    /** @param {string} id @returns {boolean} 成功则扣金币、等级 +1、立即存档 */
    upgradePart(id) {
      const cost = partCost(id);
      if (cost === null || save.coins < cost) return false;
      save.coins -= cost;
      save.parts[/** @type {PartId} */ (id)] += 1;
      persist();
      return true;
    },

    canTierUp,

    /** @returns {boolean} 成功则扣金币、阶级 +1、立即存档 */
    tierUp() {
      const c = canTierUp();
      if (!c.ok) return false;
      save.coins -= c.cost;
      save.tier += 1;
      persist();
      return true;
    },

    /** 下一阶的定义; 已是最高阶时为 null。 @returns {Readonly<TierDef>|null} */
    nextTier() { return save.tier >= MAX_TIER ? null : TIERS[save.tier]; },
    /** 当前阶的定义。 @returns {Readonly<TierDef>} */
    tierDef() { return TIERS[save.tier - 1]; },

    /** @returns {CarStats} */
    carStats() { return computeCarStats(save.tier, save.parts); },

    /** @returns {CarAppearance} */
    carAppearance() { return { tier: save.tier, parts: { ...save.parts } }; },

    /**
     * 一局结束后结算: 加金币, 累计统计, 通关则解锁下一关, 存档。
     * coins 是已经乘过 coinMul、含通关奖励的最终数。
     * @param {{stageId?: number, won?: boolean, coins?: number, kills?: number, time?: number}} [result]
     * @returns {{coinsGained: number, unlockedStage: number|null}}
     */
    applyRunResult(result = {}) {
      const coinsGained = Math.max(0, Math.floor(Number(result.coins) || 0));
      save.coins += coinsGained;
      save.stats.runs += 1;
      save.stats.kills += Math.max(0, Math.floor(Number(result.kills) || 0));
      /** @type {number|null} */
      let unlockedStage = null;
      if (result.won) {
        save.stats.wins += 1;
        const sid = Math.floor(Number(result.stageId) || 0);
        if (sid >= save.stageUnlocked && sid >= 1 && sid < STAGE_COUNT) {
          save.stageUnlocked = sid + 1;
          unlockedStage = sid + 1;
        }
      }
      persist();
      return { coinsGained, unlockedStage };
    },

    /** 调试用。 @param {number} n */
    addCoins(n) {
      save.coins = Math.max(0, Math.floor(save.coins + (Number(n) || 0)));
      persist();
    },

    /**
     * 调试/测试/截图用: 直接设状态 (越界的值会被夹到合法范围), 存档。
     * parts 可以是一个数 (全部部件设成这个等级) 或 {id: level}。
     * @param {{coins?: number, tier?: number, parts?: number|Partial<Record<PartId, number>>, stageUnlocked?: number}} [patch]
     */
    debugSet(patch = {}) {
      if (patch.tier !== undefined) save.tier = clampTier(patch.tier);
      const cap = partCap();
      for (const id of PART_IDS) {
        let l = save.parts[id];
        if (typeof patch.parts === 'number') l = patch.parts;
        else if (patch.parts && patch.parts[id] !== undefined) l = Number(patch.parts[id]);
        save.parts[id] = Math.max(0, Math.min(cap, Math.floor(Number(l) || 0)));
      }
      if (patch.coins !== undefined) save.coins = Math.max(0, Math.floor(Number(patch.coins) || 0));
      if (patch.stageUnlocked !== undefined) {
        save.stageUnlocked = Math.max(1, Math.min(STAGE_COUNT, Math.floor(Number(patch.stageUnlocked) || 1)));
      }
      persist();
    },

    /** 直接改了 meta.save 之后调用: 存档并通知监听者。 */
    persist,

    /** 存档变化时回调 (车库界面用它自动刷新)。返回取消订阅的函数。 @param {() => void} fn */
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },

    /** 难度 id (SPEC M14)。meta 不认识具体有哪些难度, 只负责存; 是否合法由 core 的 getDifficulty 判断。 */
    difficulty() {
      return settings.difficulty;
    },
    /** @param {string} id */
    setDifficulty(id) {
      if (typeof id !== 'string' || !id || id.length > 32 || id === settings.difficulty) return;
      settings.difficulty = id;
      saveSettings();
      for (const fn of [...listeners]) {
        try { fn(); } catch { /* 监听者的错误不影响设置 */ }
      }
    },

    /** 玩家选的语言 id (SPEC M16); 没选过是空字符串。meta 不认识具体有哪些语言, 只负责存。 */
    language() {
      return settings.lang;
    },
    /** @param {string} id */
    setLanguage(id) {
      if (typeof id !== 'string' || !id || id.length > 16 || id === settings.lang) return;
      settings.lang = id;
      saveSettings();
    },

    /** 清档, 回到新存档。 */
    reset() {
      try { store.removeItem(SAVE_KEY); } catch { /* 忽略 */ }
      save = freshSave();
      persist();
    },
  };
  return meta;
}
