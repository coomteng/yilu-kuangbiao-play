// @ts-check
/**
 * 3D 画法用的模型: 全部用方块、圆柱、球程序生成 (原创, 低面数)。纯数据, 不碰 DOM 和 WebGL, 能在 Node 里跑。
 *
 * 模型坐标: +x 是正前方, +z 向上, y 是左右。
 * 一个顶点 = 位置 (3) + 法线 (3) + 颜色 (r, g, b, 选色) + 动作 (摆动方向, 摆动轴的高度), 共 9 个 float + 4 个字节 = 40 字节。
 *   选色: 0 = 用顶点自己的颜色; 0.5 = 顶点色 × 实例的主色; 1 = 顶点色 × 实例的副色。
 *   动作: 摆动方向不为 0 的顶点绕"经过 (x = 0, z = 摆动轴高度) 的左右轴"前后摆 (腿、胳膊)。
 */

export const VERT_BYTES = 40;
export const SEL_OWN = 0, SEL_MAIN = 128, SEL_ACCENT = 255;

/** @typedef {{vertices: ArrayBuffer, indices: Uint16Array, vertexCount: number, triangles: number, height: number}} Mesh */

export function createMeshBuilder() {
  /** @type {number[]} */ const f = []; // 每个顶点 9 个数: 位置, 法线, 摆动方向, 摆动轴高度, (占位)
  /** @type {number[]} */ const c = []; // 每个顶点 4 个字节
  /** @type {number[]} */ const idx = [];
  let n = 0, top = 0;
  // 当前的画笔
  let col = [255, 255, 255], sel = SEL_OWN, swing = 0, pivot = 0;

  function vert(x, y, z, nx, ny, nz, shade = 1) {
    f.push(x, y, z, nx, ny, nz, swing, pivot);
    c.push(Math.max(0, Math.min(255, Math.round(col[0] * shade))), Math.max(0, Math.min(255, Math.round(col[1] * shade))), Math.max(0, Math.min(255, Math.round(col[2] * shade))), sel);
    if (z > top) top = z;
    return n++;
  }
  /** 四边形: 四个角按"从外面看逆时针"给 */
  function quad(a, b, cc, d, nx, ny, nz, shade) {
    const i0 = vert(a[0], a[1], a[2], nx, ny, nz, shade), i1 = vert(b[0], b[1], b[2], nx, ny, nz, shade);
    const i2 = vert(cc[0], cc[1], cc[2], nx, ny, nz, shade), i3 = vert(d[0], d[1], d[2], nx, ny, nz, shade);
    idx.push(i0, i1, i2, i0, i2, i3);
  }

  const B = {
    /** @param {number[]|string} color [r, g, b] 0..255 或 '#rrggbb' @param {number} [selector] SEL_OWN / SEL_MAIN / SEL_ACCENT */
    paint(color, selector = SEL_OWN) {
      col = typeof color === 'string' ? hex(color) : color;
      sel = selector;
      return B;
    },
    /** 之后加的顶点会前后摆: dir = 1 或 -1 (左右腿相反), pivotZ = 摆动轴的高度。dir = 0 关掉 */
    swing(dir, pivotZ = 0) {
      swing = dir;
      pivot = pivotZ;
      return B;
    },
    /**
     * 方块。中心 (cx, cy, cz), 尺寸 (sx, sy, sz)。taper: 顶面相对底面在 x、y 上各缩多少 (0..1), 用来做梯形的车厢。
     * bottom / top = false 时不要底面 / 顶面 (贴着地或贴着别的东西, 看不见)。
     */
    box(cx, cy, cz, sx, sy, sz, { taper = 0, taperX = taper, taperY = taper, bottom = true, top = true } = {}) {
      const hx = sx / 2, hy = sy / 2, hz = sz / 2;
      const tx = hx * (1 - taperX), ty = hy * (1 - taperY);
      const z0 = cz - hz, z1 = cz + hz;
      // 八个角: 底面 (hx, hy), 顶面 (tx, ty)
      const p = (sxn, syn, up) => [cx + sxn * (up ? tx : hx), cy + syn * (up ? ty : hy), up ? z1 : z0];
      const sl = (d, h) => { const l = Math.hypot(h, d) || 1; return [h / l, d / l]; }; // 斜面的法线分量
      const [ax, az] = sl(hx - tx, sz), [by, bz] = sl(hy - ty, sz);
      if (top) quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), 0, 0, 1, 1); // 顶
      quad(p(1, -1, 0), p(1, 1, 0), p(1, 1, 1), p(1, -1, 1), ax, 0, az, 1); // 前 (+x)
      quad(p(-1, 1, 0), p(-1, -1, 0), p(-1, -1, 1), p(-1, 1, 1), -ax, 0, az, 1); // 后
      quad(p(1, 1, 0), p(-1, 1, 0), p(-1, 1, 1), p(1, 1, 1), 0, by, bz, 1); // +y 侧
      quad(p(-1, -1, 0), p(1, -1, 0), p(1, -1, 1), p(-1, -1, 1), 0, -by, bz, 1); // -y 侧
      if (bottom) quad(p(-1, 1, 0), p(1, 1, 0), p(1, -1, 0), p(-1, -1, 0), 0, 0, -1, 1);
      return B;
    },
    /**
     * 圆柱 (或圆台)。axis: 'z' 竖着, 'y' 横着 (车轮), 'x' 朝前 (炮管)。中心 (cx, cy, cz), 半径 r0 (起始端) / r1 (末端), 长 len, seg 条边。
     * 侧面的法线是圆滑的。caps: 两端要不要封口 [起始端, 末端]。
     */
    cylinder(axis, cx, cy, cz, r0, r1, len, seg = 8, caps = [true, true]) {
      const h = len / 2;
      // 局部 (u, v, w): w 沿轴, (u, v) 是截面; 映射回模型坐标
      const map = axis === 'z' ? (u, v, w) => [cx + u, cy + v, cz + w] : axis === 'y' ? (u, v, w) => [cx + u, cy + w, cz + v] : (u, v, w) => [cx + w, cy + u, cz + v];
      const dir = axis === 'z' ? (u, v, w) => [u, v, w] : axis === 'y' ? (u, v, w) => [u, w, v] : (u, v, w) => [w, u, v];
      // 'y' 和 'x' 的映射把手性翻了一次, 绕向要反过来
      const flip = axis !== 'z';
      const slope = (r0 - r1) / (len || 1);
      const base = n;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const l = Math.hypot(1, slope);
        const nn = dir(ca / l, sa / l, slope / l);
        const p0 = map(ca * r0, sa * r0, -h), p1 = map(ca * r1, sa * r1, h);
        vert(p0[0], p0[1], p0[2], nn[0], nn[1], nn[2]);
        vert(p1[0], p1[1], p1[2], nn[0], nn[1], nn[2]);
      }
      for (let i = 0; i < seg; i++) {
        const a = base + i * 2, b = a + 2;
        if (flip) idx.push(a, a + 1, b, b, a + 1, b + 1);
        else idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
      for (let end = 0; end < 2; end++) {
        if (!caps[end]) continue;
        const r = end ? r1 : r0, w = end ? h : -h;
        if (r < 1e-6) continue;
        const nn = dir(0, 0, end ? 1 : -1);
        const pc = map(0, 0, w);
        const ci = vert(pc[0], pc[1], pc[2], nn[0], nn[1], nn[2]);
        const ring = n;
        for (let i = 0; i <= seg; i++) {
          const a = (i / seg) * Math.PI * 2;
          const p = map(Math.cos(a) * r, Math.sin(a) * r, w);
          vert(p[0], p[1], p[2], nn[0], nn[1], nn[2]);
        }
        for (let i = 0; i < seg; i++) {
          const a = ring + i, b = ring + i + 1;
          if ((end === 1) !== flip) idx.push(ci, a, b);
          else idx.push(ci, b, a);
        }
      }
      return B;
    },
    /** 球 (或椭球)。中心 (cx, cy, cz), 半径 (rx, ry, rz)。seg 条经线, rings 层。 */
    sphere(cx, cy, cz, rx, ry, rz, seg = 8, rings = 5) {
      const base = n;
      for (let j = 0; j <= rings; j++) {
        const ph = (j / rings) * Math.PI, sp = Math.sin(ph), cp = Math.cos(ph);
        for (let i = 0; i <= seg; i++) {
          const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
          // 椭球的法线: 位置按半径的平方缩
          let nx = (ca * sp) / rx, ny = (sa * sp) / ry, nz = cp / rz;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
          vert(cx + ca * sp * rx, cy + sa * sp * ry, cz + cp * rz, nx, ny, nz);
        }
      }
      const row = seg + 1;
      for (let j = 0; j < rings; j++) {
        for (let i = 0; i < seg; i++) {
          const a = base + j * row + i, b = a + 1, d = a + row, e = d + 1;
          if (j > 0) idx.push(a, d, b);
          if (j < rings - 1) idx.push(b, d, e);
        }
      }
      return B;
    },
    /** 平放在地上的圆片 (影子用), 圆心在原点, 半径 r, 高度 z */
    disc(r, z = 0, seg = 12) {
      const ci = vert(0, 0, z, 0, 0, 1);
      const ring = n;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        vert(Math.cos(a) * r, Math.sin(a) * r, z, 0, 0, 1);
      }
      for (let i = 0; i < seg; i++) idx.push(ci, ring + i, ring + i + 1);
      return B;
    },
    get vertexCount() { return n; },
    /** @returns {Mesh} */
    build() {
      if (n > 65535) throw new Error(`mesh has ${n} vertices, more than a 16-bit index can address`);
      const buf = new ArrayBuffer(n * VERT_BYTES);
      const F = new Float32Array(buf), U = new Uint8Array(buf);
      for (let i = 0; i < n; i++) {
        const o = i * (VERT_BYTES / 4);
        for (let k = 0; k < 8; k++) F[o + k] = f[i * 8 + k];
        const b = i * VERT_BYTES + 32;
        U[b] = c[i * 4]; U[b + 1] = c[i * 4 + 1]; U[b + 2] = c[i * 4 + 2]; U[b + 3] = c[i * 4 + 3];
      }
      return { vertices: buf, indices: new Uint16Array(idx), vertexCount: n, triangles: idx.length / 3, height: top };
    },
  };
  return B;
}

/** '#rrggbb' → [r, g, b] */
export function hex(s) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(s || '');
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [200, 200, 200];
}

/**
 * 小人 (怪)。模型单位: 1 = 这只怪的碰撞半径; 脚踩在 z = 0, 身高约 2.2。主色 = 身体和头, 副色 = 四肢。
 * 走路: 腿和胳膊绕肩 / 胯前后摆, 左右相反。
 * @returns {Mesh}
 */
export function buildHumanoid() {
  const B = createMeshBuilder();
  const W = [255, 255, 255];
  // 腿
  B.paint([200, 200, 200], SEL_ACCENT).swing(1, 0.86).box(0, -0.26, 0.43, 0.34, 0.32, 0.86, { bottom: false });
  B.swing(-1, 0.86).box(0, 0.26, 0.43, 0.34, 0.32, 0.86, { bottom: false });
  // 身体 (上宽下窄的圆台)
  B.paint(W, SEL_MAIN).swing(0).cylinder('z', 0, 0, 1.2, 0.52, 0.62, 0.86, 8, [false, true]);
  // 胳膊: 往前伸一点 (丧尸的样子), 和同侧的腿反着摆
  B.paint([215, 215, 215], SEL_ACCENT).swing(-1, 1.52).box(0.1, -0.76, 1.16, 0.3, 0.26, 0.8, { bottom: true });
  B.swing(1, 1.52).box(0.1, 0.76, 1.16, 0.3, 0.26, 0.8, { bottom: true });
  // 头
  B.paint([255, 255, 255], SEL_MAIN).swing(0).sphere(0.04, 0, 1.98, 0.5, 0.5, 0.46, 8, 5);
  // 眼睛: 两个深色的小方块, 贴在脸上
  B.paint([24, 20, 28], SEL_OWN).box(0.47, -0.19, 2.02, 0.1, 0.16, 0.14).box(0.47, 0.19, 2.02, 0.1, 0.16, 0.14);
  return B.build();
}

/**
 * 面数少的小人: 全用方块, 没有眼睛, 看不见的面不要。外形和 buildHumanoid 对齐。
 * @returns {Mesh}
 */
export function buildHumanoidLow() {
  const B = createMeshBuilder();
  B.paint([200, 200, 200], SEL_ACCENT).swing(1, 0.86).box(0, -0.26, 0.43, 0.34, 0.32, 0.86, { bottom: false, top: false });
  B.swing(-1, 0.86).box(0, 0.26, 0.43, 0.34, 0.32, 0.86, { bottom: false, top: false });
  B.paint([255, 255, 255], SEL_MAIN).swing(0).box(0, 0, 1.2, 0.92, 1.04, 0.86, { bottom: false, top: false, taper: -0.16 });
  B.paint([215, 215, 215], SEL_ACCENT).swing(-1, 1.52).box(0.1, -0.76, 1.16, 0.3, 0.26, 0.8, { top: false });
  B.swing(1, 1.52).box(0.1, 0.76, 1.16, 0.3, 0.26, 0.8, { top: false });
  B.paint([255, 255, 255], SEL_MAIN).swing(0).box(0.04, 0, 1.98, 0.84, 0.84, 0.8, { bottom: false, taper: 0.12 });
  return B.build();
}

/** 影子: 半径 1 的圆片, 贴着地面 @returns {Mesh} */
export function buildShadowDisc() {
  return createMeshBuilder().paint([0, 0, 0], SEL_OWN).disc(1, 0.4, 14).build();
}

/**
 * 战车 (原型: 只按阶级的车身尺寸和配色搭方块, 部件等级和车上的武器还没做)。
 * 模型单位 = 世界单位, 车头朝 +x, 轮子踩在 z = 0。
 * @param {{len: number, hl: number, hw: number, axles: number[], wheelLen: number, wheelWid: number, turret: number[], ts: number,
 *          c: {body: string, light: string, dark: string, glass: string, accent: string}}} L  carArt.js 的车身布局
 * @param {number} tier
 * @returns {Mesh}
 */
export function buildCar(L, tier) {
  const B = createMeshBuilder();
  const wr = Math.max(7, L.wheelLen * 0.5 + 1.5); // 轮子半径
  const clear = wr * 0.9; // 底盘离地
  const bodyH = 11 + tier * 1.2;
  const z0 = clear, zBody = z0 + bodyH / 2;
  // 轮子 (横着的圆柱) + 轮毂
  for (const ax of L.axles) {
    for (const side of [-1, 1]) {
      const y = side * (L.hw + L.wheelWid * 0.1);
      B.paint([26, 27, 31]).cylinder('y', ax, y, wr, wr, wr, L.wheelWid + 2, 10);
      B.paint(L.c.dark).cylinder('y', ax, y + side * (L.wheelWid / 2 + 1.1), wr, wr * 0.5, wr * 0.5, 0.6, 8);
    }
  }
  // 底盘
  B.paint(L.c.dark).box(0, 0, z0 - 1, L.len * 0.92, L.hw * 1.7, 3);
  // 车身 (前后略收)
  B.paint(L.c.body).box(0, 0, zBody, L.len, L.hw * 2, bodyH, { taperX: 0.06, taperY: 0.08 });
  // 引擎盖上的一条亮色
  B.paint(L.c.light).box(L.hl * 0.55, 0, z0 + bodyH + 0.5, L.len * 0.3, L.hw * 1.3, 1.2);
  // 车头的保险杠 / 撞角
  B.paint(tier >= 2 ? L.c.accent : L.c.dark).box(L.hl + 1.5, 0, z0 + 3.5, 4, L.hw * 2 + (tier >= 2 ? 4 : 0), 5);
  // 驾驶室 (梯形) + 车窗
  const cabL = L.len * 0.4, cabH = 9 + tier * 0.6, cabX = -L.len * 0.06;
  const zc = z0 + bodyH + cabH / 2;
  B.paint(L.c.body).box(cabX, 0, zc, cabL, L.hw * 1.72, cabH, { taperX: 0.3, taperY: 0.14 });
  B.paint(L.c.glass).box(cabX + cabL * 0.33, 0, zc + 0.4, cabL * 0.34, L.hw * 1.5, cabH * 0.66, { taperX: 0.5, taperY: 0.12 });
  B.paint(L.c.glass).box(cabX, 0, zc + 0.6, cabL * 0.5, L.hw * 1.76, cabH * 0.46, { taperX: 0.2, taperY: 0.02 });
  // 车灯
  B.paint([255, 240, 190]).box(L.hl - 0.2, -L.hw * 0.62, z0 + bodyH * 0.62, 1.6, L.hw * 0.34, 2.6).box(L.hl - 0.2, L.hw * 0.62, z0 + bodyH * 0.62, 1.6, L.hw * 0.34, 2.6);
  B.paint([220, 50, 40]).box(-L.hl + 0.2, -L.hw * 0.66, z0 + bodyH * 0.62, 1.4, L.hw * 0.3, 2.2).box(-L.hl + 0.2, L.hw * 0.66, z0 + bodyH * 0.62, 1.4, L.hw * 0.3, 2.2);
  // 车顶的主炮: 炮塔 (圆台) + 炮管
  const tz = z0 + bodyH + cabH, tr = 5.2 * L.ts;
  const tx = L.turret[0];
  B.paint(L.c.dark).cylinder('z', tx, 0, tz + 2.2 * L.ts, tr, tr * 0.8, 4.4 * L.ts, 10, [false, true]);
  B.paint([60, 64, 72]).cylinder('x', tx + tr + 6 * L.ts, 0, tz + 2.6 * L.ts, 1.5 * L.ts, 1.3 * L.ts, 14 * L.ts, 8);
  B.paint(L.c.accent).cylinder('x', tx + tr + 13.5 * L.ts, 0, tz + 2.6 * L.ts, 2 * L.ts, 2 * L.ts, 2.4 * L.ts, 8);
  return B.build();
}
