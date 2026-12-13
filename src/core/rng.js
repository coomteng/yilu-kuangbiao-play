// @ts-check
/**
 * 带种子的伪随机数 (mulberry32)。同一个 seed 给出同一个序列。
 * @param {number} seed
 * @returns {() => number} 返回 [0,1)
 */
export function createRng(seed) {
  let a = (Number(seed) >>> 0) ^ 0x9e3779b9;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
