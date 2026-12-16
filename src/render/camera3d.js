// @ts-check
/**
 * 斜着往下看的透视相机 (3D 画法用)。纯数学, 不碰 DOM, 能在 Node 里跑。
 *
 * 坐标: 地面是游戏的 (x, y) 平面 (x 向右, y 朝着看的人, 和俯视画法的屏幕方向一致), z 向上。
 * 相机在目标点的"身后上方" (y 更大、z 更高), 朝目标点看; pitch = 视线和地面的夹角 (90 度 = 正上方俯视)。
 *
 *   const cam = createCamera({ pitch: 45, fov: 30, width: 640 })
 *   cam.setAspect(pixelW / pixelH)    画面的宽高比变了时
 *   cam.setTarget(x, y)               每帧: 盯着哪一点 (一般是战车)
 *   cam.vp                            Float32Array(16), 列主序: (世界坐标 − 目标点) → 裁剪坐标
 *   cam.project(x, y, z, out)         世界坐标 → 画面坐标, 写进 out[0..1] (单位: 画面宽高各为 1 的比例)
 *   cam.footprint                     画面能看到的地面范围 (相对目标点), 给各图层裁剪用
 */

/**
 * @param {object} [o]
 * @param {number} [o.pitch]    视线和地面的夹角 (度), 20~89
 * @param {number} [o.fov]      竖直方向的视角 (度), 10~70
 * @param {number} [o.width]    目标点那一行, 画面从左到右是多少世界单位
 * @param {number} [o.lead]     盯的点比目标往前 (画面上方) 偏多少世界单位
 * @param {number} [o.farLimit] 地面最远算到目标点前方多少世界单位 (再远的由雾盖住, 各图层也不画)
 */
export function createCamera({ pitch = 45, fov = 30, width = 640, lead = 0, farLimit = 1500 } = {}) {
  pitch = Math.max(20, Math.min(89, Number(pitch) || 45));
  fov = Math.max(10, Math.min(70, Number(fov) || 30));
  width = Math.max(200, Math.min(3000, Number(width) || 640));
  const P = (pitch * Math.PI) / 180;
  const cp = Math.cos(P), sp = Math.sin(P);
  const tanV = Math.tan((fov * Math.PI) / 360);
  let aspect = 9 / 16, tanH = tanV * aspect, dist = width / 2 / tanH, near = dist * 0.08, far = dist * 8;
  const vp = new Float32Array(16);
  /** 能看到的地面 (相对目标点): 一个梯形的外接矩形, 外加上下两条边的半宽 */
  const footprint = { minX: 0, maxX: 0, minY: 0, maxY: 0, nearHalf: 0, farHalf: 0, clamped: false };

  /** 画面竖直位置 ny (-1 底, 1 顶) 的视线落在地面上哪里: 返回 [相对目标点的 y, 那一行的半宽] */
  function row(ny) {
    const k = ny * tanV;
    const den = sp - cp * k; // <= 0 时视线不向下, 看不到地面
    if (den <= 1e-6) return [-Infinity, Infinity];
    const s = (dist * sp) / den;
    return [dist * cp - s * (sp * k + cp), s * tanH];
  }

  function setAspect(a) {
    aspect = a > 0 ? a : 9 / 16;
    tanH = tanV * aspect;
    dist = width / 2 / tanH;
    near = dist * 0.08;
    far = dist * 8;
    const [yb, hb] = row(-1);
    let [yt, ht] = row(1);
    footprint.clamped = false;
    if (yt < -farLimit) {
      // 顶边太远: 截在 farLimit, 半宽按那一行算
      const D = dist * cp + farLimit, ezz = dist * sp;
      const k = (D * sp - ezz * cp) / (ezz * sp + D * cp);
      const s = ezz / (sp - cp * k);
      yt = -farLimit;
      ht = s * tanH;
      footprint.clamped = true;
    }
    footprint.minY = yt;
    footprint.maxY = yb;
    footprint.nearHalf = hb;
    footprint.farHalf = ht;
    footprint.minX = -Math.max(hb, ht);
    footprint.maxX = Math.max(hb, ht);
    build();
  }

  /** 矩阵按"目标点在原点"建: 顶点着色器里只有 32 位浮点, 战车开远了以后用绝对坐标会抖。调用者传相对目标点的坐标。 */
  function build() {
    const ey = dist * cp, ez = dist * sp;
    const A = -(far + near) / (far - near), B = (-2 * far * near) / (far - near);
    // 行 0: x / tanH; 行 1: 相机的上方向 (0, -sp, cp); 行 2、3: 沿视线的深度
    vp[0] = 1 / tanH; vp[4] = 0; vp[8] = 0; vp[12] = 0;
    vp[1] = 0; vp[5] = -sp / tanV; vp[9] = cp / tanV; vp[13] = (sp * ey - cp * ez) / tanV;
    vp[2] = 0; vp[6] = A * cp; vp[10] = A * sp; vp[14] = A * (-cp * ey - sp * ez) + B;
    vp[3] = 0; vp[7] = -cp; vp[11] = -sp; vp[15] = cp * ey + sp * ez;
  }

  const cam = {
    pitch, fov, width, lead, vp, footprint,
    /** 盯着的点 */
    tx: 0, ty: 0,
    get dist() { return dist; },
    get aspect() { return aspect; },
    setAspect,
    /** @param {number} x @param {number} y 目标 (战车) 的位置 */
    setTarget(x, y) {
      cam.tx = x;
      cam.ty = y - lead;
    },
    /**
     * 世界坐标 → 画面坐标。out[0] = 从左到右 0..1, out[1] = 从上到下 0..1, out[2] = 沿视线的距离 (<= 0 表示在相机后面)。
     * @param {number} x @param {number} y @param {number} z @param {number[]|Float32Array} out
     */
    project(x, y, z, out) {
      x -= cam.tx;
      y -= cam.ty;
      const w = vp[7] * y + vp[11] * z + vp[15];
      out[0] = ((vp[0] * x) / w) * 0.5 + 0.5;
      out[1] = 0.5 - ((vp[5] * y + vp[9] * z + vp[13]) / w) * 0.5;
      out[2] = w;
      return out;
    },
  };
  setAspect(aspect);
  cam.setTarget(0, 0);
  return cam;
}
