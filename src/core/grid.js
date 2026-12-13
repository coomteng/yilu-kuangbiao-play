// @ts-check
/**
 * 空间哈希: 以玩家为中心的固定网格 (64×64 格, 每格 64 单位), 每格一条侵入式链表 (enemy._gn)。
 * 半径大于 BIG_R 的怪 (Boss、大型精英) 不进网格, 放在 big 数组里线性检查 (数量很少),
 * 这样查询只需要外扩 BIG_R + SLACK。
 * 网格外的怪被夹到边缘格子里, 查询也同样夹取, 所以结果仍然正确 (都做精确距离判定)。
 */

export const CELL = 64;
export const COLS = 64;
export const ROWS = 64;
/** 半径不超过它的怪才进网格。 */
export const BIG_R = 26;
/** 一步之内怪可能偏离登记格子的最大距离 (分离推挤)。 */
const SLACK = 8;
const INV = 1 / CELL;
const PAD = BIG_R + SLACK;
const NCELL = COLS * ROWS;

export class Grid {
  constructor() {
    /** @type {any[]} */
    this.heads = new Array(NCELL).fill(null);
    this.used = new Int32Array(NCELL);
    this.usedN = 0;
    this.overflow = false;
    /** @type {any[]} */
    this.big = [];
    this.ox = 0;
    this.oy = 0;
    this.dirty = true;
    this.count = 0;
    this.builtLen = 0;
    /** @type {any} */
    this._best = null;
    this._bestD2 = 0;
  }

  /** @param {number} x @param {number} y */
  cellOf(x, y) {
    let cx = Math.floor((x - this.ox) * INV);
    let cy = Math.floor((y - this.oy) * INV);
    if (cx < 0) cx = 0;
    else if (cx >= COLS) cx = COLS - 1;
    if (cy < 0) cy = 0;
    else if (cy >= ROWS) cy = ROWS - 1;
    return cy * COLS + cx;
  }

  /**
   * 重建 (每步一次, 以及怪数组被外部改动之后)。
   * @param {any[]} enemies @param {number} cx @param {number} cy 网格中心 (玩家位置)
   */
  rebuild(enemies, cx, cy) {
    const heads = this.heads;
    const used = this.used;
    if (this.overflow) {
      heads.fill(null);
      this.overflow = false;
    } else {
      for (let i = 0, n = this.usedN; i < n; i++) heads[used[i]] = null;
    }
    let usedN = 0;
    const big = this.big;
    big.length = 0;
    const ox = (Math.floor(cx * INV) - COLS / 2) * CELL;
    const oy = (Math.floor(cy * INV) - ROWS / 2) * CELL;
    this.ox = ox;
    this.oy = oy;
    let count = 0;
    for (let i = 0, n = enemies.length; i < n; i++) {
      const e = enemies[i];
      if (e.dead) {
        e._cell = -1;
        e._gn = null;
        continue;
      }
      count++;
      if (e.r > BIG_R) {
        e._cell = -1;
        e._gn = null;
        big.push(e);
        continue;
      }
      let gx = Math.floor((e.x - ox) * INV);
      let gy = Math.floor((e.y - oy) * INV);
      if (gx < 0) gx = 0;
      else if (gx >= COLS) gx = COLS - 1;
      if (gy < 0) gy = 0;
      else if (gy >= ROWS) gy = ROWS - 1;
      const c = gy * COLS + gx;
      const h = heads[c];
      if (h === null) used[usedN++] = c;
      e._cell = c;
      e._gn = h;
      heads[c] = e;
    }
    this.usedN = usedN;
    this.count = count;
    this.builtLen = enemies.length;
    this.dirty = false;
  }

  /** 怪被位移 (击退) 之后, 把它挪到正确的格子。 @param {any} e */
  relink(e) {
    const old = e._cell;
    if (old < 0) return;
    const c = this.cellOf(e.x, e.y);
    if (c === old) return;
    const heads = this.heads;
    let cur = heads[old];
    if (cur === e) {
      heads[old] = e._gn;
    } else {
      while (cur !== null && cur._gn !== e) cur = cur._gn;
      if (cur !== null) cur._gn = e._gn;
    }
    const h = heads[c];
    if (h === null) {
      if (this.usedN < NCELL) this.used[this.usedN++] = c;
      else this.overflow = true;
    }
    e._cell = c;
    e._gn = h;
    heads[c] = e;
  }

  /**
   * 身体与圆 (x,y,r) 相交的活怪, 追加到 out。
   * @param {number} x @param {number} y @param {number} r @param {any[]} out
   */
  queryCircle(x, y, r, out) {
    const heads = this.heads;
    const R = r + PAD;
    const ox = this.ox;
    const oy = this.oy;
    let x0 = Math.floor((x - R - ox) * INV);
    let x1 = Math.floor((x + R - ox) * INV);
    let y0 = Math.floor((y - R - oy) * INV);
    let y1 = Math.floor((y + R - oy) * INV);
    if (x0 < 0) x0 = 0;
    else if (x0 >= COLS) x0 = COLS - 1;
    if (x1 < 0) x1 = 0;
    else if (x1 >= COLS) x1 = COLS - 1;
    if (y0 < 0) y0 = 0;
    else if (y0 >= ROWS) y0 = ROWS - 1;
    if (y1 < 0) y1 = 0;
    else if (y1 >= ROWS) y1 = ROWS - 1;
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * COLS;
      for (let cx = x0; cx <= x1; cx++) {
        for (let e = heads[row + cx]; e !== null; e = e._gn) {
          if (e.dead) continue;
          const dx = e.x - x;
          const dy = e.y - y;
          const rr = r + e.r;
          if (dx * dx + dy * dy <= rr * rr) out.push(e);
        }
      }
    }
    const big = this.big;
    for (let i = 0, n = big.length; i < n; i++) {
      const e = big[i];
      if (e.dead) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const rr = r + e.r;
      if (dx * dx + dy * dy <= rr * rr) out.push(e);
    }
    return out;
  }

  /**
   * 身体与胶囊 (线段 + 半宽 hw) 相交的活怪, 追加到 out (不排序)。
   * @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {number} hw @param {any[]} out
   */
  querySegment(x1, y1, x2, y2, hw, out) {
    const heads = this.heads;
    const R = hw + PAD;
    const ox = this.ox;
    const oy = this.oy;
    let cx0 = Math.floor(((x1 < x2 ? x1 : x2) - R - ox) * INV);
    let cx1 = Math.floor(((x1 > x2 ? x1 : x2) + R - ox) * INV);
    let cy0 = Math.floor(((y1 < y2 ? y1 : y2) - R - oy) * INV);
    let cy1 = Math.floor(((y1 > y2 ? y1 : y2) + R - oy) * INV);
    if (cx0 < 0) cx0 = 0;
    else if (cx0 >= COLS) cx0 = COLS - 1;
    if (cx1 < 0) cx1 = 0;
    else if (cx1 >= COLS) cx1 = COLS - 1;
    if (cy0 < 0) cy0 = 0;
    else if (cy0 >= ROWS) cy0 = ROWS - 1;
    if (cy1 < 0) cy1 = 0;
    else if (cy1 >= ROWS) cy1 = ROWS - 1;
    const sx = x2 - x1;
    const sy = y2 - y1;
    const len2 = sx * sx + sy * sy;
    const inv = len2 > 0 ? 1 / len2 : 0;
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * COLS;
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let e = heads[row + cx]; e !== null; e = e._gn) {
          if (e.dead) continue;
          let t = ((e.x - x1) * sx + (e.y - y1) * sy) * inv;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const dx = e.x - (x1 + sx * t);
          const dy = e.y - (y1 + sy * t);
          const rr = hw + e.r;
          if (dx * dx + dy * dy <= rr * rr) out.push(e);
        }
      }
    }
    const big = this.big;
    for (let i = 0, n = big.length; i < n; i++) {
      const e = big[i];
      if (e.dead) continue;
      let t = ((e.x - x1) * sx + (e.y - y1) * sy) * inv;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const dx = e.x - (x1 + sx * t);
      const dy = e.y - (y1 + sy * t);
      const rr = hw + e.r;
      if (dx * dx + dy * dy <= rr * rr) out.push(e);
    }
    return out;
  }

  /**
   * @param {number} c @param {number} x @param {number} y
   * @param {Set<any>|null|undefined} exclude @param {Map<number, number>|null|undefined} hitMap @param {number} time
   */
  _scan(c, x, y, exclude, hitMap, time) {
    let best = this._best;
    let bestD2 = this._bestD2;
    for (let e = this.heads[c]; e !== null; e = e._gn) {
      if (e.dead) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= bestD2) continue;
      if (exclude && exclude.has(e)) continue;
      if (hitMap) {
        const until = hitMap.get(e.id);
        if (until !== undefined && time < until) continue;
      }
      best = e;
      bestD2 = d2;
    }
    this._best = best;
    this._bestD2 = bestD2;
  }

  /**
   * 圆心距离最近的活怪 (距离 < maxDist)。
   * @param {number} x @param {number} y @param {number} maxDist
   * @param {Set<any>|null} [exclude]
   * @param {Map<number, number>|null} [hitMap] 弹体的命中表: 其中仍在锁定期的怪被跳过
   * @param {number} [time]
   * @returns {any}
   */
  nearest(x, y, maxDist, exclude, hitMap, time = 0) {
    if (this.count === 0) return null;
    this._best = null;
    this._bestD2 = maxDist * maxDist;
    const big = this.big;
    for (let i = 0, n = big.length; i < n; i++) {
      const e = big[i];
      if (e.dead) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= this._bestD2) continue;
      if (exclude && exclude.has(e)) continue;
      if (hitMap) {
        const until = hitMap.get(e.id);
        if (until !== undefined && time < until) continue;
      }
      this._best = e;
      this._bestD2 = d2;
    }
    const gx = Math.floor((x - this.ox) * INV);
    const gy = Math.floor((y - this.oy) * INV);
    if (gx < 0 || gx >= COLS || gy < 0 || gy >= ROWS) {
      // 查询点在网格之外 (极少见): 扫所有非空格子
      const used = this.used;
      for (let i = 0, n = this.usedN; i < n; i++) this._scan(used[i], x, y, exclude, hitMap, time);
      return this._best;
    }
    let maxRing = gx;
    if (COLS - 1 - gx > maxRing) maxRing = COLS - 1 - gx;
    if (gy > maxRing) maxRing = gy;
    if (ROWS - 1 - gy > maxRing) maxRing = ROWS - 1 - gy;
    for (let k = 0; k <= maxRing; k++) {
      if (k >= 2) {
        const lb = (k - 1) * CELL - SLACK;
        if (lb * lb > this._bestD2) break;
      }
      const y0 = gy - k;
      const y1 = gy + k;
      const x0 = gx - k;
      const x1 = gx + k;
      const xa = x0 < 0 ? 0 : x0;
      const xb = x1 >= COLS ? COLS - 1 : x1;
      for (let yy = y0; yy <= y1; yy++) {
        if (yy < 0 || yy >= ROWS) continue;
        const row = yy * COLS;
        if (yy === y0 || yy === y1) {
          for (let xx = xa; xx <= xb; xx++) this._scan(row + xx, x, y, exclude, hitMap, time);
        } else {
          if (x0 >= 0) this._scan(row + x0, x, y, exclude, hitMap, time);
          if (x1 < COLS) this._scan(row + x1, x, y, exclude, hitMap, time);
        }
      }
    }
    return this._best;
  }
}
