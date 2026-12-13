// @ts-check
/**
 * 怪物类型表。render 用 name / r / color / accent / shape 来画; 其余字段是 core 的数值。
 *
 * 数值是"第 1 关开局"的基准:
 *   实际血量 = hp × stage.hpMul × (1 + stage.hpGrowth × 进度^1.2)   (Boss 不吃时间成长)
 *   实际伤害 = damage × stage.dmgMul
 *   实际速度 = speed × stage.speedMul × (0.92..1.08)
 *
 * ai: 'chase' 直线追 | 'runner' 蛇形快跑 | 'spitter' 保持距离吐弹 | 'exploder' 贴近后引爆 | 'boss' 技能循环
 * knock: 被击退的系数 (0 = 不动)
 * pack: 一次成群刷出的最大只数
 */
import { textProps } from '../i18n/index.js';

/**
 * @typedef {Object} EnemyDef
 * @property {string} name
 * @property {number} r
 * @property {string} color
 * @property {string} accent
 * @property {'round'|'spiky'|'big'|'blob'|'bomb'|'boss'} shape  render 的外形提示
 * @property {number} hp
 * @property {number} speed
 * @property {number} damage      接触伤害 (exploder: 爆炸伤害)
 * @property {number} xp
 * @property {'chase'|'runner'|'spitter'|'exploder'|'boss'} ai
 * @property {number} knock
 * @property {number} [coinChance]
 * @property {number} [coinValue]
 * @property {number} [pack]
 * @property {number} [range]       spitter: 理想射程
 * @property {number} [shotDamage]  远程弹伤害
 * @property {number} [shotSpeed]
 * @property {number} [shotCd]
 * @property {number} [fuse]        exploder: 引信秒数
 * @property {number} [triggerR]    exploder: 离玩家多近开始引爆
 * @property {number} [blastR]      exploder: 爆炸半径
 * @property {boolean} [boss]
 * @property {'mini'|'final'} [rank]
 * @property {number} [coin]        Boss 掉的金币总数 (乘 stage.coinMul)
 * @property {string[]} [abilities] 'charge'|'ring'|'spread'|'summon'|'slam'
 * @property {number} [abilityCd]
 * @property {number} [chargeSpeed]
 * @property {number} [ringCount]
 * @property {string} [summonType]
 * @property {number} [summonCount]
 * @property {number} [slamR]
 * @property {number} [slamCount]
 */

/** 精英怪相对普通怪的倍率。 */
export const ELITE = { hp: 12, damage: 1.5, r: 1.45, speed: 1.08, xp: 10, coin: 8 };

/** name 按当前语言取值 (src/i18n 的 enemy.<id>)。 @type {Record<string, EnemyDef>} */
export const ENEMY_TYPES = /** @type {any} */ ({
  walker: {
    r: 14, color: '#4f8fe0', accent: '#2b5aa6', shape: 'round',
    hp: 30, speed: 72, damage: 6, xp: 1, ai: 'chase', knock: 1,
    coinChance: 0.02, coinValue: 1, pack: 4,
  },
  runner: {
    r: 11, color: '#74c6f4', accent: '#3a86c0', shape: 'spiky',
    hp: 16, speed: 135, damage: 5, xp: 1, ai: 'runner', knock: 1.2,
    coinChance: 0.02, coinValue: 1, pack: 3,
  },
  brute: {
    r: 24, color: '#3a5fb8', accent: '#1f3470', shape: 'big',
    hp: 260, speed: 50, damage: 14, xp: 6, ai: 'chase', knock: 0.35,
    coinChance: 0.25, coinValue: 2, pack: 1,
  },
  spitter: {
    r: 14, color: '#52c7a8', accent: '#23806b', shape: 'blob',
    hp: 40, speed: 58, damage: 6, xp: 2, ai: 'spitter', knock: 1,
    coinChance: 0.1, coinValue: 1, pack: 2,
    range: 330, shotDamage: 9, shotSpeed: 250, shotCd: 2.8,
  },
  exploder: {
    r: 13, color: '#e2714f', accent: '#8a2f1c', shape: 'bomb',
    hp: 26, speed: 108, damage: 22, xp: 2, ai: 'exploder', knock: 1,
    coinChance: 0.08, coinValue: 1, pack: 2,
    fuse: 0.6, triggerR: 50, blastR: 88,
  },

  // ---- 小 Boss ----
  butcher: {
    r: 40, color: '#b8553f', accent: '#5e2015', shape: 'boss',
    hp: 4500, speed: 72, damage: 16, xp: 60, ai: 'boss', knock: 0, boss: true, rank: 'mini', coin: 30,
    abilities: ['charge'], abilityCd: 3.4, chargeSpeed: 520,
  },
  broodmother: {
    r: 42, color: '#3fae8c', accent: '#17604a', shape: 'boss',
    hp: 5000, speed: 58, damage: 14, xp: 70, ai: 'boss', knock: 0, boss: true, rank: 'mini', coin: 35,
    abilities: ['spread', 'summon'], abilityCd: 2.8, shotDamage: 10, shotSpeed: 270,
    summonType: 'runner', summonCount: 6,
  },
  crusher: {
    r: 46, color: '#6b63c9', accent: '#2c2772', shape: 'boss',
    hp: 6500, speed: 55, damage: 20, xp: 80, ai: 'boss', knock: 0, boss: true, rank: 'mini', coin: 40,
    abilities: ['slam', 'charge'], abilityCd: 3.0, chargeSpeed: 480, slamR: 130, slamCount: 1,
  },

  // ---- 关底 Boss ----
  roadking: {
    r: 56, color: '#c9483a', accent: '#5a140d', shape: 'boss',
    hp: 26000, speed: 70, damage: 18, xp: 0, ai: 'boss', knock: 0, boss: true, rank: 'final', coin: 60,
    abilities: ['charge', 'summon'], abilityCd: 3.2, chargeSpeed: 540,
    summonType: 'walker', summonCount: 8,
  },
  hivequeen: {
    r: 60, color: '#4fb86a', accent: '#1c5c2c', shape: 'boss',
    hp: 30000, speed: 62, damage: 18, xp: 0, ai: 'boss', knock: 0, boss: true, rank: 'final', coin: 70,
    abilities: ['spread', 'summon', 'ring'], abilityCd: 2.8, shotDamage: 10, shotSpeed: 270, ringCount: 14,
    summonType: 'exploder', summonCount: 5,
  },
  sandtyrant: {
    r: 62, color: '#d49a3c', accent: '#6e4610', shape: 'boss',
    hp: 34000, speed: 76, damage: 19, xp: 0, ai: 'boss', knock: 0, boss: true, rank: 'final', coin: 80,
    abilities: ['charge', 'ring', 'slam'], abilityCd: 2.6, chargeSpeed: 560, shotDamage: 10, shotSpeed: 280,
    ringCount: 16, slamR: 140, slamCount: 2,
  },
  frostcolossus: {
    r: 66, color: '#7fb6e8', accent: '#27507e', shape: 'boss',
    hp: 38000, speed: 64, damage: 20, xp: 0, ai: 'boss', knock: 0, boss: true, rank: 'final', coin: 90,
    abilities: ['slam', 'ring', 'summon', 'charge'], abilityCd: 2.5, chargeSpeed: 520, shotDamage: 10,
    shotSpeed: 280, ringCount: 18, slamR: 150, slamCount: 3, summonType: 'brute', summonCount: 3,
  },
  doomlord: {
    r: 70, color: '#a04fd6', accent: '#3d1560', shape: 'boss',
    hp: 42000, speed: 74, damage: 21, xp: 0, ai: 'boss', knock: 0, boss: true, rank: 'final', coin: 100,
    abilities: ['ring', 'charge', 'slam', 'spread', 'summon'], abilityCd: 2.2, chargeSpeed: 580, shotDamage: 11,
    shotSpeed: 300, ringCount: 20, slamR: 150, slamCount: 3, summonType: 'exploder', summonCount: 6,
  },
});
for (const id of Object.keys(ENEMY_TYPES)) textProps(ENEMY_TYPES[id], { name: `enemy.${id}` });
