// @ts-check
/**
 * 3D 模型的绘制 (原型): 成批画同一种模型 (一次 draw call 画几百只怪), 一盏方向光, 远处起雾。
 * 用 WebGL 1 + ANGLE_instanced_arrays; 没有这个扩展时 createModels3D 返回 null (调用者退回 2D 画法)。
 *
 * 一帧的用法:
 *   m.begin()
 *   m.addHumanoid(x, y, scale, angle, swing, mainRGB, accentRGB, flash, low)   x、y 是相对相机目标点的世界坐标
 *   m.addEnemy(key, x, y, scale, angle, phase, mainRGB, flash, frozen)          现成的丧尸模型 (enemyModels.js), 有模型数据时才能用
 *   m.addShadow(x, y, radius, alpha)
 *   m.setCar(tier, x, y, angle, alpha)
 *   m.draw(vp, fog)        在 gl2d 的 endFrame3D 里调用; 返回 draw call 的次数
 */
import { VERT_BYTES, buildHumanoid, buildHumanoidLow, buildShadowDisc, buildCar } from './mesh3d.js';
import { carLayout } from '../meta/carArt.js';

const INST_BYTES = 40;

// 丧尸模型: 走路循环按帧存着顶点位置, 一批实例画"第 k 帧和第 k + 1 帧之间" (iPos.w = 两帧之间的比例)。
// 位置是量化过的 (int16, 乘 uQ 还原), 法线取第 k 帧的。iAccent 在这里是"盖上去的颜色": rgb = 颜色, a = 盖多少 (冻住时盖一层冰蓝)。
const VS_FRAMES = `
attribute vec3 aP0; attribute vec3 aN0; attribute vec3 aP1; attribute vec4 aCol;
attribute vec4 iPos; attribute vec4 iRot; attribute vec4 iMain; attribute vec4 iAccent;
uniform mat4 uVP; uniform vec3 uLight; uniform vec2 uFogRange; uniform float uQ;
varying lowp vec4 vCol; varying mediump float vFog;
void main() {
  vec3 p = mix(aP0, aP1, iPos.w) * uQ; vec3 n = aN0;
  vec3 w = vec3((p.x * iRot.x - p.y * iRot.y) * iPos.z + iPos.x, (p.x * iRot.y + p.y * iRot.x) * iPos.z + iPos.y, p.z * iPos.z);
  vec3 wn = vec3(n.x * iRot.x - n.y * iRot.y, n.x * iRot.y + n.y * iRot.x, n.z);
  gl_Position = uVP * vec4(w, 1.0);
  vec3 tint = aCol.a < 0.25 ? vec3(1.0) : iMain.rgb;
  float lit = 0.52 + 0.58 * max(dot(wn, uLight), 0.0) + 0.1 * wn.z;
  vec3 c = mix(mix(aCol.rgb * tint, iAccent.rgb, iAccent.a) * lit, vec3(1.0), iMain.a);
  vFog = clamp((gl_Position.w - uFogRange.x) * uFogRange.y, 0.0, 1.0);
  vCol = vec4(c, 1.0);
}`;

const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aAnim; attribute vec4 aCol;
attribute vec4 iPos; attribute vec4 iRot; attribute vec4 iMain; attribute vec4 iAccent;
uniform mat4 uVP; uniform vec3 uLight; uniform vec2 uFogRange;
varying lowp vec4 vCol; varying mediump float vFog;
void main() {
  // 走路: 腿和胳膊绕各自的轴前后摆。摆角的 cos / sin 每个实例在 CPU 上算一次 (iRot.zw), 这里不做三角函数
  float sa = aAnim.x * iRot.w;
  float ca = 1.0 + abs(aAnim.x) * (iRot.z - 1.0);
  vec3 p = aPos; vec3 n = aNrm;
  float dz = p.z - aAnim.y;
  p = vec3(p.x * ca - dz * sa, p.y, p.x * sa + dz * ca + aAnim.y);
  n = vec3(n.x * ca - n.z * sa, n.y, n.x * sa + n.z * ca);
  // 朝向 (iRot.xy = cos, sin) + 大小 + 位置
  vec3 w = vec3((p.x * iRot.x - p.y * iRot.y) * iPos.z + iPos.x, (p.x * iRot.y + p.y * iRot.x) * iPos.z + iPos.y, p.z * iPos.z);
  vec3 wn = vec3(n.x * iRot.x - n.y * iRot.y, n.x * iRot.y + n.y * iRot.x, n.z);
  gl_Position = uVP * vec4(w, 1.0);
  // 颜色: 顶点色 × (不选 / 主色 / 副色)
  vec3 tint = aCol.a < 0.25 ? vec3(1.0) : (aCol.a < 0.75 ? iMain.rgb : iAccent.rgb);
  float lit = 0.52 + 0.58 * max(dot(wn, uLight), 0.0) + 0.1 * wn.z;
  vec3 c = mix(aCol.rgb * tint * lit, vec3(1.0), iMain.a);
  vFog = clamp((gl_Position.w - uFogRange.x) * uFogRange.y, 0.0, 1.0);
  vCol = vec4(c, iAccent.a);
}`;
const FS = `
precision mediump float;
uniform vec3 uFogCol; varying lowp vec4 vCol; varying mediump float vFog;
void main() { gl_FragColor = vec4(mix(vCol.rgb, uFogCol, vFog) * vCol.a, vCol.a); }`;

/**
 * @param {WebGLRenderingContext} gl
 * @param {{frames: number, models: Record<string, any>}|null} [enemyModels] parseEnemyModels() 的结果; 没有时怪只能画成方块小人
 * @returns {any|null}
 */
export function createModels3D(gl, enemyModels = null) {
  const ext = gl.getExtension('ANGLE_instanced_arrays');
  if (!ext) return null;

  const sh = (type, src) => {
    const o = /** @type {WebGLShader} */ (gl.createShader(type));
    gl.shaderSource(o, src);
    gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error('3d shader compile failed: ' + gl.getShaderInfoLog(o));
    return o;
  };
  const prog = /** @type {WebGLProgram} */ (gl.createProgram());
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  const ATTR = ['aPos', 'aNrm', 'aAnim', 'aCol', 'iPos', 'iRot', 'iMain', 'iAccent'];
  ATTR.forEach((name, i) => gl.bindAttribLocation(prog, i, name));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('3d shader link failed: ' + gl.getProgramInfoLog(prog));
  const uVP = gl.getUniformLocation(prog, 'uVP'), uLight = gl.getUniformLocation(prog, 'uLight');
  const uFogRange = gl.getUniformLocation(prog, 'uFogRange'), uFogCol = gl.getUniformLocation(prog, 'uFogCol');

  /** 把模型传上显卡 */
  function upload(mesh) {
    const vbo = gl.createBuffer(), ibo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    return { vbo, ibo, count: mesh.indices.length, triangles: mesh.triangles };
  }
  /** 一批实例 */
  function makeInstances(cap) {
    const buf = new ArrayBuffer(cap * INST_BYTES);
    return { cap, buf, f: new Float32Array(buf), u: new Uint8Array(buf), n: 0, glbuf: gl.createBuffer() };
  }
  function growInst(b) {
    const nb = new ArrayBuffer(b.cap * 2 * INST_BYTES);
    new Uint8Array(nb).set(b.u);
    b.cap *= 2;
    b.buf = nb;
    b.f = new Float32Array(nb);
    b.u = new Uint8Array(nb);
  }
  /** @param {number} swing 腿和胳膊这一刻摆到的角度 (弧度) */
  function put(b, x, y, scale, angle, swing, main, accent, flash, alpha) {
    if (b.n >= b.cap) growInst(b);
    const o = b.n * 10, k = b.n * INST_BYTES + 32;
    const f = b.f, u = b.u;
    f[o] = x; f[o + 1] = y; f[o + 2] = scale; f[o + 3] = 0;
    f[o + 4] = Math.cos(angle); f[o + 5] = Math.sin(angle); f[o + 6] = Math.cos(swing); f[o + 7] = Math.sin(swing);
    u[k] = (main >> 16) & 255; u[k + 1] = (main >> 8) & 255; u[k + 2] = main & 255; u[k + 3] = flash;
    u[k + 4] = (accent >> 16) & 255; u[k + 5] = (accent >> 8) & 255; u[k + 6] = accent & 255; u[k + 7] = alpha;
    b.n++;
  }

  const humanoid = upload(buildHumanoid());
  const humanoidLow = upload(buildHumanoidLow());
  const shadow = upload(buildShadowDisc());
  /** @type {Record<number, any>} */
  const cars = {};
  const iHuman = makeInstances(640), iHumanLow = makeInstances(640), iShadow = makeInstances(640), iCar = makeInstances(1);

  // 丧尸模型: 每个模型按"现在走到第几帧"分桶, 一桶一次 draw call
  /** @type {Record<string, any>} */
  const zm = {};
  let progF = null, uF = null, zCount = 0;
  if (enemyModels) {
    progF = /** @type {WebGLProgram} */ (gl.createProgram());
    gl.attachShader(progF, sh(gl.VERTEX_SHADER, VS_FRAMES));
    gl.attachShader(progF, sh(gl.FRAGMENT_SHADER, FS));
    ['aP0', 'aN0', 'aP1', 'aCol', 'iPos', 'iRot', 'iMain', 'iAccent'].forEach((name, i) => gl.bindAttribLocation(progF, i, name));
    gl.linkProgram(progF);
    if (!gl.getProgramParameter(progF, gl.LINK_STATUS)) throw new Error('3d enemy shader link failed: ' + gl.getProgramInfoLog(progF));
    uF = {
      vp: gl.getUniformLocation(progF, 'uVP'), light: gl.getUniformLocation(progF, 'uLight'), q: gl.getUniformLocation(progF, 'uQ'),
      fogRange: gl.getUniformLocation(progF, 'uFogRange'), fogCol: gl.getUniformLocation(progF, 'uFogCol'),
    };
    const F = enemyModels.frames;
    for (const key of Object.keys(enemyModels.models)) {
      const m = enemyModels.models[key];
      const pos = gl.createBuffer(), col = gl.createBuffer(), ibo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, col);
      gl.bufferData(gl.ARRAY_BUFFER, m.col, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
      zm[key] = { pos, col, ibo, count: m.idx.length, triangles: m.tris, vcount: m.vcount, q: m.q, period: m.period, frames: F, buckets: Array.from({ length: F }, () => makeInstances(32)) };
    }
  }
  let carTier = 0;
  // 光从左前上方来 (世界坐标: x 向右, y 朝着看的人, z 向上)
  const L = [-0.42, 0.46, 0.78];
  const ll = Math.hypot(L[0], L[1], L[2]);
  const light = [L[0] / ll, L[1] / ll, L[2] / ll];

  function bind(mesh, inst) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERT_BYTES, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERT_BYTES, 12);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERT_BYTES, 24);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, VERT_BYTES, 32);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.bindBuffer(gl.ARRAY_BUFFER, inst.glbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(inst.buf, 0, inst.n * INST_BYTES), gl.STREAM_DRAW);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INST_BYTES, 0);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INST_BYTES, 16);
    gl.vertexAttribPointer(6, 4, gl.UNSIGNED_BYTE, true, INST_BYTES, 32);
    gl.vertexAttribPointer(7, 4, gl.UNSIGNED_BYTE, true, INST_BYTES, 36);
    ext.drawElementsInstancedANGLE(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, inst.n);
  }

  return {
    /** 上一帧画了多少个三角形 */
    triangles: 0,
    begin() {
      iHuman.n = 0;
      iHumanLow.n = 0;
      iShadow.n = 0;
      iCar.n = 0;
      zCount = 0;
      for (const k in zm) for (const b of zm[k].buckets) b.n = 0;
    },
    /** 有没有丧尸模型可用 */
    hasEnemyModels: !!enemyModels,
    /** @param {string} key */
    hasModel: (key) => !!zm[key],
    /** 模型 key 一个走路循环的时长 (秒) @param {string} key */
    period(key) {
      return zm[key].period;
    },
    /**
     * 一只丧尸。key = enemyModels.js 的模型名。phase 0..1 = 走路循环走到哪儿。
     * @param {number} main 0xRRGGBB 怪的主色 (只有染色的模型用它) @param {number} flash 0..255 被打中时的闪白 @param {boolean} frozen 冻住: 盖一层冰蓝
     */
    addEnemy(key, x, y, scale, angle, phase, main, flash, frozen) {
      const m = zm[key];
      const f = (phase - Math.floor(phase)) * m.frames, k = Math.min(m.frames - 1, f | 0), b = m.buckets[k];
      put(b, x, y, scale, angle, 0, main, 0x9fd8ff, flash, frozen ? 185 : 0);
      b.f[(b.n - 1) * 10 + 3] = f - k;
      zCount++;
    },
    /**
     * @param {number} swing 腿和胳膊这一刻摆到的角度 (弧度)
     * @param {number} main 0xRRGGBB @param {number} accent 0xRRGGBB @param {number} flash 0..255 被打中时的闪白
     * @param {boolean} [low] 用面数少的那个模型 (远处的、或者设备吃力时)
     */
    addHumanoid(x, y, scale, angle, swing, main, accent, flash, low) {
      put(low ? iHumanLow : iHuman, x, y, scale, angle, swing, main, accent, flash, 255);
    },
    /** @param {number} alpha 0..255 */
    addShadow(x, y, radius, alpha) {
      put(iShadow, x, y, radius, 0, 0, 0, 0, 0, alpha);
    },
    /** @param {number} alpha 0..255 (闪烁时半透明) */
    setCar(tier, x, y, angle, alpha) {
      carTier = tier;
      if (!cars[tier]) cars[tier] = upload(buildCar(carLayout(tier), tier));
      iCar.n = 0;
      put(iCar, x, y, 1, angle, 0, 0xffffff, 0xffffff, 0, alpha);
    },
    /** 这一帧交来的怪的只数 (方块小人 + 丧尸模型) */
    get humanoids() {
      return iHuman.n + iHumanLow.n + zCount;
    },
    /**
     * @param {Float32Array} vp
     * @param {{start: number, end: number, color: number[]}} fog
     * @returns {number} draw call 的次数
     */
    draw(vp, fog) {
      let calls = 0, tris = 0;
      gl.useProgram(prog);
      gl.uniformMatrix4fv(uVP, false, vp);
      gl.uniform3f(uLight, light[0], light[1], light[2]);
      gl.uniform2f(uFogRange, fog.start, 1 / Math.max(1, fog.end - fog.start));
      gl.uniform3f(uFogCol, fog.color[0], fog.color[1], fog.color[2]);
      for (let i = 0; i < 8; i++) {
        gl.enableVertexAttribArray(i);
        ext.vertexAttribDivisorANGLE(i, i >= 4 ? 1 : 0);
      }
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CW); // 游戏的 y 轴朝着看的人, 模型坐标是镜像的, 所以正面是顺时针
      // 影子: 贴着地面的半透明圆片, 不测深度
      if (iShadow.n) {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        bind(shadow, iShadow);
        calls++;
        tris += shadow.triangles * iShadow.n;
      }
      // 模型: 不透明, 写深度
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      if (iHuman.n) {
        bind(humanoid, iHuman);
        calls++;
        tris += humanoid.triangles * iHuman.n;
      }
      if (iHumanLow.n) {
        bind(humanoidLow, iHumanLow);
        calls++;
        tris += humanoidLow.triangles * iHumanLow.n;
      }
      if (progF && zCount) {
        gl.useProgram(progF);
        gl.uniformMatrix4fv(uF.vp, false, vp);
        gl.uniform3f(uF.light, light[0], light[1], light[2]);
        gl.uniform2f(uF.fogRange, fog.start, 1 / Math.max(1, fog.end - fog.start));
        gl.uniform3f(uF.fogCol, fog.color[0], fog.color[1], fog.color[2]);
        for (const key in zm) {
          const m = zm[key], frameBytes = m.vcount * 10;
          let bound = false;
          for (let k = 0; k < m.frames; k++) {
            const inst = m.buckets[k];
            if (!inst.n) continue;
            if (!bound) {
              bound = true;
              gl.uniform1f(uF.q, m.q);
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
              gl.bindBuffer(gl.ARRAY_BUFFER, m.col);
              gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 4, 0);
            }
            const k1 = (k + 1) % m.frames;
            gl.bindBuffer(gl.ARRAY_BUFFER, m.pos);
            gl.vertexAttribPointer(0, 3, gl.SHORT, true, 10, k * frameBytes);
            gl.vertexAttribPointer(1, 3, gl.BYTE, true, 10, k * frameBytes + 6);
            gl.vertexAttribPointer(2, 3, gl.SHORT, true, 10, k1 * frameBytes);
            gl.bindBuffer(gl.ARRAY_BUFFER, inst.glbuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(inst.buf, 0, inst.n * INST_BYTES), gl.STREAM_DRAW);
            gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INST_BYTES, 0);
            gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INST_BYTES, 16);
            gl.vertexAttribPointer(6, 4, gl.UNSIGNED_BYTE, true, INST_BYTES, 32);
            gl.vertexAttribPointer(7, 4, gl.UNSIGNED_BYTE, true, INST_BYTES, 36);
            ext.drawElementsInstancedANGLE(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0, inst.n);
            calls++;
            tris += m.triangles * inst.n;
          }
        }
        gl.useProgram(prog);
      }
      if (iCar.n && cars[carTier]) {
        const blink = iCar.u[INST_BYTES - 1] < 255;
        if (blink) gl.enable(gl.BLEND);
        bind(cars[carTier], iCar);
        calls++;
        tris += cars[carTier].triangles;
      }
      // 还原 gl2d 需要的状态 (其余的它自己设)
      for (let i = 3; i < 8; i++) {
        gl.disableVertexAttribArray(i);
        ext.vertexAttribDivisorANGLE(i, 0);
      }
      gl.frontFace(gl.CCW);
      this.triangles = tris;
      return calls;
    },
  };
}
