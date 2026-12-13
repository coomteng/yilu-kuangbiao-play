// @ts-check
/**
 * 难度 (SPEC M14)。普通档的系数全是 1, 与没有难度设置时逐位相同。
 *
 * 原则 (用户裁定): 调难度不是让敌人变少。简单档的怪反而更多、来得更快, 只是打人很轻;
 * 同时经验更多、武器冷却更短, 所以武器升得更快、打得更密, 画面更热闹。
 *
 *   enemyHp / enemyDamage   怪的血量 / 伤害 (含远程弹和 Boss)
 *   density / spawnRate     场上目标怪数 / 每秒刷怪数 / 定时一波的只数 (仍受同屏上限约束)
 *   xp                      经验晶体的面值
 *   cooldown                武器冷却 (乘到 stats.cooldownMul 上, 越小开火越快)
 *   coin                    金币掉落的面值
 */
import { textProps } from '../i18n/index.js';

/**
 * name / desc 按当前语言取值 (src/i18n)。
 * @typedef {{id: string, name: string, desc: string, enemyHp: number, enemyDamage: number, density: number,
 *            spawnRate: number, xp: number, cooldown: number, coin: number}} DifficultyDef
 */

/** @param {Omit<DifficultyDef, 'name'|'desc'>} d @returns {Readonly<DifficultyDef>} */
const def = (d) => Object.freeze(/** @type {DifficultyDef} */ (textProps(d, { name: `difficulty.${d.id}.name`, desc: `difficulty.${d.id}.desc` })));

/** @type {ReadonlyArray<Readonly<DifficultyDef>>} */
export const DIFFICULTIES = Object.freeze([
  def({
    id: 'easy',
    // 数值是量出来的 (dev/checks/difficulty.mjs): 怪调脆的话会被瞬间清空, 屏幕反而变空, 所以血量是略微调高的;
    // 每只怪掉的金币调低, 因为击杀数约为普通档的 3 倍, 这样一局的总收入与普通档相近。
    enemyHp: 1.3, enemyDamage: 0.3, density: 1.42, spawnRate: 3, xp: 1.5, cooldown: 0.85, coin: 0.25,
  }),
  def({
    id: 'normal',
    enemyHp: 1, enemyDamage: 1, density: 1, spawnRate: 1, xp: 1, cooldown: 1, coin: 1,
  }),
  def({
    id: 'hard',
    enemyHp: 1.6, enemyDamage: 1.5, density: 1, spawnRate: 1.2, xp: 1, cooldown: 1, coin: 1.5,
  }),
]);

export const DEFAULT_DIFFICULTY = 'normal';

/**
 * @param {unknown} id 难度 id; 也接受一个完整的 DifficultyDef 对象 (调数值的脚本用)
 * @returns {Readonly<DifficultyDef>} 不认识的 id 给普通档
 */
export function getDifficulty(id) {
  if (id && typeof id === 'object' && typeof (/** @type {any} */ (id).enemyHp) === 'number') return /** @type {DifficultyDef} */ (id);
  return DIFFICULTIES.find((d) => d.id === id) || /** @type {Readonly<DifficultyDef>} */ (DIFFICULTIES.find((d) => d.id === DEFAULT_DIFFICULTY));
}

/**
 * 把难度系数乘进关卡数据, 得到这一局实际用的关卡。普通档原样返回同一个对象。
 * @template {{hpMul: number, dmgMul: number, coinMul: number, xpMul?: number, density: number[][], spawnRate: number[][], bursts: {t:number, type:string, count:number, shape:string}[]}} S
 * @param {S} stage @param {Readonly<DifficultyDef>} d @returns {S}
 */
export function applyDifficulty(stage, d) {
  if (d.enemyHp === 1 && d.enemyDamage === 1 && d.density === 1 && d.spawnRate === 1 && d.xp === 1 && d.coin === 1) return stage;
  return {
    ...stage,
    hpMul: stage.hpMul * d.enemyHp,
    dmgMul: stage.dmgMul * d.enemyDamage,
    coinMul: stage.coinMul * d.coin,
    xpMul: (stage.xpMul || 1) * d.xp,
    density: stage.density.map(([t, n]) => [t, n * d.density]),
    spawnRate: stage.spawnRate.map(([t, n]) => [t, n * d.spawnRate]),
    bursts: stage.bursts.map((b) => ({ ...b, count: Math.max(1, Math.round(b.count * d.density)) })),
  };
}
