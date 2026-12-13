// @ts-check
/**
 * 8 个"车辆改装"被动 (SPEC 2.2 局内部分)。只在本局生效, 直接改 player.stats。
 *
 * 每升一级调用一次 apply(stats, base, world):
 *   stats = player.stats (可变), base = 开局时 stats 的快照 (百分比加成以它为基数, 所以升级车越好加得越多)。
 */
import { round2 } from './util.js';

/**
 * 名称、图标字和说明文字在 src/i18n 的表里 (skill.<id>.name / .glyph / .desc / .lv)。
 * @typedef {object} PassiveImpl
 * @property {string} id
 * @property {string} color
 * @property {number} maxLevel
 * @property {(level:number) => Record<string, number>} levelArgs  这一级的数字; 句式在 src/i18n 的 skill.<id>.lv 里
 * @property {(stats:any, base:any, world:any) => void} apply
 */

const pct = (x) => Math.round(x * 100);

/** @type {PassiveImpl[]} */
export const PASSIVES = [
  {
    id: 'plating', color: '#9aa7b8', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.15 * lv), b: pct(0.04 * lv) }),
    apply(stats, base, world) {
      const add = Math.round(base.maxHp * 0.15);
      stats.maxHp = round2(stats.maxHp + add);
      stats.damageReduction = round2(Math.min(0.8, stats.damageReduction + 0.04));
      const pl = world.state.player;
      if (typeof pl.maxHp === 'number') pl.maxHp = stats.maxHp;
      if (typeof pl.hp === 'number') pl.hp = Math.min(stats.maxHp, pl.hp + add); // 新增的血量是满的
    },
  },
  {
    id: 'turbo', color: '#ff9d4a', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.07 * lv) }),
    apply(stats, base) {
      stats.speed = round2(stats.speed + base.speed * 0.07);
    },
  },
  {
    id: 'ammo', color: '#f2c94c', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.12 * lv) }),
    apply(stats, base) {
      stats.attack = round2(stats.attack + base.attack * 0.12);
    },
  },
  {
    id: 'cooling', color: '#6fd3ff', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(1 - Math.pow(0.92, lv)) }),
    apply(stats) {
      // 下限 0.3; 如果车库加成已经把它压到 0.3 以下, 不反过来调高
      stats.cooldownMul = Math.max(Math.min(0.3, stats.cooldownMul), stats.cooldownMul * 0.92);
    },
  },
  {
    id: 'magnet', color: '#e06bd1', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.35 * lv) }),
    apply(stats, base) {
      stats.pickupRadius = round2(stats.pickupRadius + base.pickupRadius * 0.35);
    },
  },
  {
    id: 'targeting', color: '#ff5d5d', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.06 * lv), b: pct(0.15 * lv) }),
    apply(stats) {
      stats.critChance = round2(Math.min(1, stats.critChance + 0.06));
      stats.critMul = round2(stats.critMul + 0.15);
    },
  },
  {
    id: 'ram', color: '#c9ced6', maxLevel: 5,
    levelArgs: (lv) => ({ a: pct(0.6 * lv) }),
    apply(stats, base) {
      stats.ramDamage = round2(stats.ramDamage + base.attack * 0.6);
    },
  },
  {
    id: 'drone', color: '#7be08a', maxLevel: 5,
    levelArgs: (lv) => ({ a: round2(0.4 * lv) }),
    apply(stats, base, world) {
      stats.regen = round2(stats.regen + base.maxHp * 0.004);
      world.healPlayer(stats.maxHp * 0.1);
    },
  },
];

/** 被动槽位数 (SPEC 2.3)。 */
export const PASSIVE_SLOTS = 5;
