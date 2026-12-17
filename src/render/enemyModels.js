// @ts-check
/**
 * 3D 画法里怪的模型 (SPEC M17): 现成的低面数丧尸 (Quaternius, 来源和授权见 models/README.md),
 * 由 dev/models/bake.py 减面并把走路循环烘焙成几帧, 存在 models/enemies.bin + enemies.json。
 * 这个文件只管"哪种怪用哪个模型"和读数据, 不碰 DOM 和 WebGL (parseEnemyModels 能在 Node 里跑)。
 */

/** 怪的种类 → 模型。首领的模型面数多一些, 皮肤按首领的主色染。 */
export const ENEMY_MODEL = Object.freeze({
  walker: 'walker', runner: 'runner', brute: 'brute', spitter: 'spitter', exploder: 'exploder',
  butcher: 'boss_arm', broodmother: 'boss_chubby', crusher: 'boss_rib',
  roadking: 'boss_arm', hivequeen: 'boss_chubby', sandtyrant: 'boss_basic', frostcolossus: 'boss_arm', doomlord: 'boss_rib',
});

/** 没登记的种类: 首领用大块头, 别的用普通丧尸 @param {string} type @param {boolean} [boss] */
export function modelFor(type, boss) {
  return ENEMY_MODEL[type] || (boss ? 'boss_arm' : 'walker');
}

/**
 * @typedef {{vcount: number, tris: number, q: number, period: number, height: number, tint: boolean,
 *            pos: Uint8Array, col: Uint8Array, idx: Uint16Array}} EnemyModel
 *   pos: 每帧每个顶点 10 字节 = 位置 (3 × int16, 乘 q / 32767 得到模型坐标) + 法线 (3 × int8) + 1 字节空位, 一帧接一帧
 *   col: 每个顶点 4 字节 = r, g, b, 选色 (0 = 用自己的颜色, 128 = 乘上怪的主色)
 *   模型坐标: +x 是正前方, z 向上, 脚踩在 z = 0; 1 = 这只怪的碰撞半径
 */

/**
 * @param {any} manifest enemies.json
 * @param {ArrayBuffer} buffer enemies.bin
 * @returns {{frames: number, models: Record<string, EnemyModel>}}
 */
export function parseEnemyModels(manifest, buffer) {
  if (!manifest || manifest.version !== 1 || manifest.frameBytes !== 10) throw new Error('enemy models: unknown manifest version');
  if (buffer.byteLength !== manifest.bytes) throw new Error(`enemy models: enemies.bin is ${buffer.byteLength} bytes, manifest says ${manifest.bytes}`);
  const frames = manifest.frames;
  /** @type {Record<string, EnemyModel>} */
  const models = {};
  for (const key of Object.keys(manifest.models)) {
    const m = manifest.models[key];
    const part = (/** @type {number[]} */ r, /** @type {number} */ want) => {
      if (r[1] !== want || r[0] < 0 || r[0] + r[1] > buffer.byteLength) throw new Error(`enemy models: bad range in "${key}"`);
      return r;
    };
    const p = part(m.pos, frames * m.vcount * 10), c = part(m.col, m.vcount * 4), i = part(m.idx, m.tris * 6);
    models[key] = {
      vcount: m.vcount, tris: m.tris, q: m.q, period: m.period, height: m.height, tint: !!m.tint,
      pos: new Uint8Array(buffer, p[0], p[1]), col: new Uint8Array(buffer, c[0], c[1]), idx: new Uint16Array(buffer, i[0], m.tris * 3),
    };
  }
  for (const key of new Set(['walker', 'boss_arm', ...Object.values(ENEMY_MODEL)])) if (!models[key]) throw new Error(`enemy models: "${key}" is missing`);
  return { frames, models };
}

/** 浏览器里读模型 (约 330 KB)。读不到时抛错, 调用者退回方块小人。 */
export async function loadEnemyModels() {
  const get = async (/** @type {string} */ name) => {
    const res = await fetch(new URL(`./models/${name}`, import.meta.url));
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res;
  };
  const [manifest, buffer] = await Promise.all([get('enemies.json').then((r) => r.json()), get('enemies.bin').then((r) => r.arrayBuffer())]);
  return parseEnemyModels(manifest, buffer);
}
