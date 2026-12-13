// @ts-check
/**
 * core 的公开入口 (SPEC 5.2)。
 *   import { VIEW_W, VIEW_H, DT, STAGES, ENEMY_TYPES, createGame } from './core/index.js'
 */
export { VIEW_W, VIEW_H, DT, MAX_ENEMIES, xpForLevel } from './constants.js';
export { STAGES } from './stages.js';
export { DIFFICULTIES, DEFAULT_DIFFICULTY, getDifficulty } from './difficulty.js';
export { ENEMY_TYPES, ELITE } from './enemyTypes.js';
export { createGame, BASE_CAR_STATS } from './game.js';
export { createRng } from './rng.js';
