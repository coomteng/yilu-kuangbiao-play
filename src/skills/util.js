// @ts-check
/**
 * 技能模块的小工具。不 import core, 只通过传进来的 world 交互 (SPEC 5.3)。
 */

export const TAU = Math.PI * 2;

/**
 * 怪是否还活着。
 * @param {any} e
 * @returns {boolean}
 */
export function alive(e) {
  return !!e && !e.dead && !(e.hp <= 0);
}

/**
 * 发一个一次性特效事件 (SPEC 5.5)。
 * @param {any} world
 * @param {string} kind
 * @param {number} x
 * @param {number} y
 * @param {object} [extra]
 */
export function emitFx(world, kind, x, y, extra) {
  const ev = { type: 'fx', kind, x, y };
  if (extra) Object.assign(ev, extra);
  world.emit(ev);
}

/**
 * 等级表: 每一级只写和上一级不同的字段, 这里累积合并成完整的参数对象。
 * @template {object} T
 * @param {Partial<T>[]} rows
 * @returns {T[]}
 */
export function cumulative(rows) {
  /** @type {any[]} */
  const out = [];
  let prev = {};
  for (const row of rows) {
    prev = Object.freeze({ ...prev, ...row });
    out.push(prev);
  }
  return out;
}

/**
 * 保留两位小数, 避免 110.00000000000001 这种值进到面板里。
 * @param {number} x
 */
export function round2(x) {
  return Math.round(x * 100) / 100;
}
