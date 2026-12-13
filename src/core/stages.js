// @ts-check
/**
 * 5 个关卡的数据。难度旋钮都在这里 (qa 调数值时只需要改这个文件):
 *
 *   hpMul / dmgMul / speedMul  怪的血量 / 伤害 / 速度倍率 (相对 ENEMY_TYPES 的基准)
 *   hpGrowth      到 duration 时普通怪血量再乘 (1 + hpGrowth)
 *   density       [[秒, 目标存活数], ...] 线性插值; 刷怪器把场上怪数补到这个数
 *   spawnRate     [[秒, 每秒最多刷几只], ...]
 *   bossPhase     关底 Boss 出现后, density 和 spawnRate 乘这个系数
 *   mix           [{t, w:{type: 权重}}], 从 t 秒起用这组权重
 *   eliteFrom / eliteEvery / eliteTypes   精英怪的出现时间表
 *   bursts        [{t, type, count, shape}] 定时的一波: 'ring' 四面合围, 'cluster' 一个方向成群
 *   miniBosses    [{t, type}]
 *   boss          关底 Boss 的类型 (time >= duration 时出现)
 *   coinMul       金币掉落的面值倍率
 *   xpMul         经验晶体的面值倍率 (后面的关怪多, 调低一些, 免得升级太快)
 *   ground        render 用的地面配色提示
 */
import { textProps } from '../i18n/index.js';

/**
 * @typedef {Object} StageDef
 * @property {number} id
 * @property {string} name
 * @property {string} desc
 * @property {number} duration
 * @property {number} clearBonus
 * @property {number} hpMul
 * @property {number} dmgMul
 * @property {number} speedMul
 * @property {number} hpGrowth
 * @property {number} coinMul
 * @property {number} [xpMul]
 * @property {number[][]} density
 * @property {number[][]} spawnRate
 * @property {number} bossPhase
 * @property {{t:number, w:Record<string, number>}[]} mix
 * @property {number} eliteFrom
 * @property {number} eliteEvery
 * @property {string[]} eliteTypes
 * @property {{t:number, type:string, count:number, shape:'ring'|'cluster'}[]} bursts
 * @property {{t:number, type:string}[]} miniBosses
 * @property {string} boss
 * @property {{base:string, detail:string}} ground
 */

/** name / desc 按当前语言取值 (src/i18n 的 stage.<id>.name / .desc)。 @type {StageDef[]} */
export const STAGES = /** @type {any[]} */ ([
  {
    id: 1,
    duration: 150, clearBonus: 80,
    hpMul: 1, dmgMul: 0.8, speedMul: 1, hpGrowth: 6, coinMul: 1, xpMul: 1,
    density: [[0, 30], [20, 80], [50, 180], [85, 280], [120, 360], [150, 420]],
    spawnRate: [[0, 8], [30, 24], [90, 60], [150, 90]],
    bossPhase: 0.6,
    mix: [
      { t: 0, w: { walker: 1 } },
      { t: 20, w: { walker: 8, runner: 2 } },
      { t: 50, w: { walker: 8, runner: 3, brute: 0.5 } },
      { t: 85, w: { walker: 8, runner: 3, brute: 0.8, spitter: 1 } },
      { t: 115, w: { walker: 8, runner: 3, brute: 1, spitter: 1.2, exploder: 0.8 } },
    ],
    eliteFrom: 40, eliteEvery: 22, eliteTypes: ['walker', 'runner'],
    bursts: [
      { t: 35, type: 'runner', count: 16, shape: 'cluster' },
      { t: 95, type: 'walker', count: 40, shape: 'ring' },
      { t: 130, type: 'runner', count: 24, shape: 'cluster' },
    ],
    miniBosses: [{ t: 70, type: 'butcher' }],
    boss: 'roadking',
    ground: { base: '#2b3542', detail: '#39465a' },
  },
  {
    id: 2,
    duration: 180, clearBonus: 180,
    hpMul: 2.2, dmgMul: 1.4, speedMul: 1.04, hpGrowth: 6, coinMul: 1.3, xpMul: 0.7,
    density: [[0, 40], [20, 120], [60, 300], [110, 450], [150, 520], [180, 540]],
    spawnRate: [[0, 10], [30, 36], [100, 100], [180, 130]],
    bossPhase: 0.6,
    mix: [
      { t: 0, w: { walker: 8, runner: 2 } },
      { t: 30, w: { walker: 8, runner: 3, spitter: 1 } },
      { t: 70, w: { walker: 8, runner: 3, spitter: 1.5, brute: 0.8 } },
      { t: 120, w: { walker: 8, runner: 4, spitter: 2, brute: 1.2, exploder: 1 } },
    ],
    eliteFrom: 35, eliteEvery: 20, eliteTypes: ['walker', 'runner', 'spitter'],
    bursts: [
      { t: 45, type: 'runner', count: 24, shape: 'cluster' },
      { t: 90, type: 'walker', count: 50, shape: 'ring' },
      { t: 135, type: 'spitter', count: 14, shape: 'ring' },
      { t: 160, type: 'runner', count: 36, shape: 'cluster' },
    ],
    miniBosses: [{ t: 60, type: 'broodmother' }, { t: 125, type: 'butcher' }],
    boss: 'hivequeen',
    ground: { base: '#2e3440', detail: '#414a5c' },
  },
  {
    id: 3,
    duration: 200, clearBonus: 350,
    hpMul: 4.5, dmgMul: 2.4, speedMul: 1.08, hpGrowth: 6, coinMul: 1.8, xpMul: 0.6,
    density: [[0, 50], [20, 140], [60, 340], [120, 500], [170, 570], [200, 590]],
    spawnRate: [[0, 12], [30, 40], [110, 110], [200, 140]],
    bossPhase: 0.6,
    mix: [
      { t: 0, w: { walker: 8, runner: 3 } },
      { t: 25, w: { walker: 8, runner: 3, brute: 1, exploder: 0.8 } },
      { t: 80, w: { walker: 8, runner: 4, brute: 1.5, exploder: 1.5, spitter: 1 } },
      { t: 140, w: { walker: 7, runner: 4, brute: 2, exploder: 2, spitter: 1.5 } },
    ],
    eliteFrom: 30, eliteEvery: 18, eliteTypes: ['walker', 'runner', 'brute'],
    bursts: [
      { t: 40, type: 'exploder', count: 12, shape: 'cluster' },
      { t: 85, type: 'walker', count: 60, shape: 'ring' },
      { t: 125, type: 'brute', count: 10, shape: 'ring' },
      { t: 165, type: 'runner', count: 44, shape: 'cluster' },
    ],
    miniBosses: [{ t: 65, type: 'crusher' }, { t: 135, type: 'broodmother' }],
    boss: 'sandtyrant',
    ground: { base: '#3a372f', detail: '#51493a' },
  },
  {
    id: 4,
    duration: 220, clearBonus: 650,
    hpMul: 9, dmgMul: 4.5, speedMul: 1.12, hpGrowth: 6, coinMul: 2.5, xpMul: 0.55,
    density: [[0, 60], [20, 170], [60, 380], [120, 540], [180, 590], [220, 600]],
    spawnRate: [[0, 14], [30, 44], [120, 120], [220, 150]],
    bossPhase: 0.6,
    mix: [
      { t: 0, w: { walker: 8, runner: 3, spitter: 0.8 } },
      { t: 30, w: { walker: 8, runner: 4, brute: 1.2, spitter: 1.2 } },
      { t: 90, w: { walker: 7, runner: 4, brute: 2, spitter: 1.6, exploder: 1.6 } },
      { t: 160, w: { walker: 6, runner: 5, brute: 2.5, spitter: 2, exploder: 2 } },
    ],
    eliteFrom: 25, eliteEvery: 15, eliteTypes: ['walker', 'runner', 'brute', 'spitter'],
    bursts: [
      { t: 40, type: 'runner', count: 36, shape: 'cluster' },
      { t: 80, type: 'walker', count: 70, shape: 'ring' },
      { t: 120, type: 'exploder', count: 18, shape: 'ring' },
      { t: 160, type: 'brute', count: 14, shape: 'ring' },
      { t: 195, type: 'runner', count: 50, shape: 'cluster' },
    ],
    miniBosses: [{ t: 70, type: 'butcher' }, { t: 145, type: 'crusher' }],
    boss: 'frostcolossus',
    ground: { base: '#2a3b4a', detail: '#3f566a' },
  },
  {
    id: 5,
    duration: 240, clearBonus: 1200,
    hpMul: 19, dmgMul: 8.5, speedMul: 1.16, hpGrowth: 6, coinMul: 3.5, xpMul: 0.5,
    density: [[0, 80], [20, 200], [60, 420], [120, 560], [180, 600], [240, 600]],
    spawnRate: [[0, 16], [30, 50], [120, 130], [240, 160]],
    bossPhase: 0.6,
    mix: [
      { t: 0, w: { walker: 8, runner: 4, spitter: 1 } },
      { t: 30, w: { walker: 7, runner: 4, brute: 1.5, spitter: 1.5, exploder: 1 } },
      { t: 100, w: { walker: 6, runner: 5, brute: 2.5, spitter: 2, exploder: 2 } },
      { t: 180, w: { walker: 5, runner: 5, brute: 3, spitter: 2.5, exploder: 2.5 } },
    ],
    eliteFrom: 20, eliteEvery: 12, eliteTypes: ['walker', 'runner', 'brute', 'spitter'],
    bursts: [
      { t: 35, type: 'runner', count: 40, shape: 'cluster' },
      { t: 75, type: 'walker', count: 80, shape: 'ring' },
      { t: 115, type: 'exploder', count: 24, shape: 'ring' },
      { t: 150, type: 'brute', count: 18, shape: 'ring' },
      { t: 185, type: 'runner', count: 60, shape: 'cluster' },
      { t: 215, type: 'walker', count: 90, shape: 'ring' },
    ],
    miniBosses: [{ t: 80, type: 'crusher' }, { t: 160, type: 'broodmother' }],
    boss: 'doomlord',
    ground: { base: '#33293a', detail: '#4a3a54' },
  },
]);
for (const s of STAGES) textProps(s, { name: `stage.${s.id}.name`, desc: `stage.${s.id}.desc` });
