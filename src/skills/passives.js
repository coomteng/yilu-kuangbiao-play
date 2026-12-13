// @ts-check
/**
 * 8 个"车辆改装"被动 (SPEC 2.2 局内部分)。只在本局生效, 直接改 player.stats。
 *
 * 每升一级调用一次 apply(stats, base, world):
 *   stats = player.stats (可变), base = 开局时 stats 的快照 (百分比加成以它为基数, 所以升级车越好加得越多)。
 */
import { round2 } from './util.js';

/**
 * @typedef {object} PassiveImpl
 * @property {string} id
 * @property {string} name
 * @property {string} glyph
 * @property {string} color
 * @property {string} desc
 * @property {number} maxLevel
 * @property {(level:number) => string} levelDesc
 * @property {(stats:any, base:any, world:any) => void} apply
 */

const pct = (x) => Math.round(x * 100);

/** @type {PassiveImpl[]} */
export const PASSIVES = [
  {
    id: 'plating', name: '装甲加固', glyph: '甲', color: '#9aa7b8', maxLevel: 5,
    desc: '每级: 最大生命 +15%, 减伤 +4%',
    levelDesc: (lv) => `最大生命 +${pct(0.15 * lv)}%, 减伤 +${pct(0.04 * lv)}%`,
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
    id: 'turbo', name: '引擎增压', glyph: '擎', color: '#ff9d4a', maxLevel: 5,
    desc: '每级: 移动速度 +7%',
    levelDesc: (lv) => `移动速度 +${pct(0.07 * lv)}%`,
    apply(stats, base) {
      stats.speed = round2(stats.speed + base.speed * 0.07);
    },
  },
  {
    id: 'ammo', name: '弹药改良', glyph: '弹', color: '#f2c94c', maxLevel: 5,
    desc: '每级: 攻击力 +12%',
    levelDesc: (lv) => `攻击力 +${pct(0.12 * lv)}%`,
    apply(stats, base) {
      stats.attack = round2(stats.attack + base.attack * 0.12);
    },
  },
  {
    id: 'cooling', name: '冷却系统', glyph: '冷', color: '#6fd3ff', maxLevel: 5,
    desc: '每级: 技能冷却 -8%',
    levelDesc: (lv) => `技能冷却 -${pct(1 - Math.pow(0.92, lv))}%`,
    apply(stats) {
      // 下限 0.3; 如果车库加成已经把它压到 0.3 以下, 不反过来调高
      stats.cooldownMul = Math.max(Math.min(0.3, stats.cooldownMul), stats.cooldownMul * 0.92);
    },
  },
  {
    id: 'magnet', name: '磁力吸盘', glyph: '磁', color: '#e06bd1', maxLevel: 5,
    desc: '每级: 拾取范围 +35%',
    levelDesc: (lv) => `拾取范围 +${pct(0.35 * lv)}%`,
    apply(stats, base) {
      stats.pickupRadius = round2(stats.pickupRadius + base.pickupRadius * 0.35);
    },
  },
  {
    id: 'targeting', name: '瞄准电脑', glyph: '瞄', color: '#ff5d5d', maxLevel: 5,
    desc: '每级: 暴击率 +6%, 暴击伤害 +15%',
    levelDesc: (lv) => `暴击率 +${pct(0.06 * lv)}%, 暴击伤害 +${pct(0.15 * lv)}%`,
    apply(stats) {
      stats.critChance = round2(Math.min(1, stats.critChance + 0.06));
      stats.critMul = round2(stats.critMul + 0.15);
    },
  },
  {
    id: 'ram', name: '撞角', glyph: '撞', color: '#c9ced6', maxLevel: 5,
    desc: '每级: 撞击伤害 + 攻击力的 60% (车撞到敌人直接造成伤害)',
    levelDesc: (lv) => `撞击伤害 + 攻击力的 ${pct(0.6 * lv)}%`,
    apply(stats, base) {
      stats.ramDamage = round2(stats.ramDamage + base.attack * 0.6);
    },
  },
  {
    id: 'drone', name: '维修无人机', glyph: '修', color: '#7be08a', maxLevel: 5,
    desc: '每级: 每秒回复 0.4% 最大生命, 并立即修复 10% 生命',
    levelDesc: (lv) => `每秒回复 ${round2(0.4 * lv)}% 最大生命; 立即修复 10% 生命`,
    apply(stats, base, world) {
      stats.regen = round2(stats.regen + base.maxHp * 0.004);
      world.healPlayer(stats.maxHp * 0.1);
    },
  },
];

/** 被动槽位数 (SPEC 2.3)。 */
export const PASSIVE_SLOTS = 5;
