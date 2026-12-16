// WebGL 批量绘制后端。对外长得像 CanvasRenderingContext2D 的一个子集 (各图层每帧用到的那部分),
// 所以 ground / enemies / projectiles / fx / particles / pickups 的代码不用分两套。
//
// 做法 (docs/particle-acceleration-research.md 第 1、2 条):
//   - 贴图集: 每张预渲染的精灵 (一个小 canvas) 第一次被画到时上传进一页 1024×1024 的贴图, 之后只引用它的坐标。
//   - 批量: 一帧里所有的四边形先攒在一个顶点数组里, endFrame() 时一次上传, 按贴图页分成十来次 drawElements。
//   - 叠加混合不切状态: 颜色用预乘 alpha, "叠加" = 输出 alpha 为 0, 和普通混合共用同一个 blendFunc。
//   - 发光层: 半分辨率的离屏帧缓冲。发光的四边形攒在另一个数组里, endFrame() 时先画进帧缓冲, 再合成到主画面
//     (先画离屏、再画主画面, 一帧只切一次渲染目标)。
//   - 线条和填充 (闪电、光束、预警圈…) 在这里细分成三角形, 线条两侧各有 1 像素的羽化边, 代替抗锯齿。
//   - 降画质不重建任何东西: 所有图层照旧按"满画质的像素"出坐标, 真正的画布和帧缓冲按比例缩小, 由显卡缩放。
//     (贴图都用线性过滤; 满画质时精灵是整像素直贴, 线性过滤和最近邻的结果相同。)
//
// 不支持的: 文字 (伤害数字用位图数字, 见 numbers.js)、渐变、裁剪、save / restore。
//
// 3D 画法 (renderer3d.js) 也用这个后端: createGL2D(canvas, {depth: true}) 之后, 各图层照旧按"俯视的像素坐标"出四边形,
// 但分进三批 (setBatch): 'main' = 贴在地面上、在模型下面的; 'over' = 浮在离地一点的平面上、在模型之后画的 (弹体、特效);
// 'overlay' = 真正的屏幕坐标 (伤害数字)。endFrame3D() 把前两批用透视相机画到地面平面上, 中间插入 3D 模型。
import { parseColor } from './util.js';

const TAU = Math.PI * 2;
// 贴图页边长。同一图层的精灵放在同一页, 一帧里换贴图的次数才少; 怪的种类最多, 给它大一号的页。
const PAGE_SIZE = { enemies: 2048, proj: 2048 };
const PAGE_DEFAULT = 1024;
const BIG = 512; // 比这大的精灵单独占一张贴图 (地面纹理)
const VB = 16; // 每个顶点的字节数: x, y (float32) + u, v (uint16, 贴图像素) + 颜色 (4 × uint8, 预乘)
const MAX_DRAW = 16383; // 一次 drawElements 最多的四边形数 (16 位索引)

const VS = `
attribute vec2 aPos; attribute vec2 aUv; attribute vec4 aCol;
uniform vec2 uRes; uniform vec2 uInvTex;
varying highp vec2 vUv; varying lowp vec4 vCol;
void main() { vUv = aUv * uInvTex; vCol = aCol; gl_Position = vec4(aPos.x * uRes.x - 1.0, 1.0 - aPos.y * uRes.y, 0.0, 1.0); }`;
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex; varying vec2 vUv; varying lowp vec4 vCol;
void main() { gl_FragColor = texture2D(uTex, vUv) * vCol; }`;

// 3D: 把"俯视的像素坐标"映射回地面上的世界坐标, 再过透视相机。uMap = (1 / S, x 偏移, y 偏移, 离地高度)
const VS_PLANE = `
attribute vec2 aPos; attribute vec2 aUv; attribute vec4 aCol;
uniform mat4 uVP; uniform vec4 uMap; uniform vec2 uInvTex; uniform vec2 uFogRange;
varying highp vec2 vUv; varying lowp vec4 vCol; varying mediump float vFog;
void main() {
  vUv = aUv * uInvTex; vCol = aCol;
  gl_Position = uVP * vec4(aPos * uMap.x + uMap.yz, uMap.w, 1.0);
  vFog = clamp((gl_Position.w - uFogRange.x) * uFogRange.y, 0.0, 1.0);
}`;
const FS_PLANE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex; uniform vec3 uFogCol; varying vec2 vUv; varying lowp vec4 vCol; varying mediump float vFog;
void main() { vec4 c = texture2D(uTex, vUv) * vCol; gl_FragColor = vec4(c.rgb * (1.0 - vFog) + uFogCol * (c.a * vFog), c.a); }`;

const cssCache = new Map();
/** CSS 颜色 → [r, g, b (0..255), a (0..1)] */
function css(c) {
  let v = cssCache.get(c);
  if (v) return v;
  let m;
  if (typeof c !== 'string') v = [255, 255, 255, 1];
  else if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(c))) v = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  else {
    const p = parseColor(c);
    v = [p[0], p[1], p[2], 1];
  }
  cssCache.set(c, v);
  return v;
}

/** 预乘后的颜色打包成一个 uint32 (内存里是 R G B A)。additive: 输出 alpha 为 0 = 叠加混合 */
function pack(r, g, b, a, additive) {
  if (a > 1) a = 1;
  else if (!(a > 0)) return 0;
  return ((additive ? 0 : (a * 255 + 0.5) | 0) << 24 | ((b * a + 0.5) | 0) << 16 | ((g * a + 0.5) | 0) << 8 | ((r * a + 0.5) | 0)) >>> 0;
}

function makeBatch(cap) {
  const buf = new ArrayBuffer(cap * 4 * VB);
  return { cap, buf, f32: new Float32Array(buf), u16: new Uint16Array(buf), u32: new Uint32Array(buf), n: 0, cmds: [], cmdN: 0 };
}

function grow(b) {
  const nb = makeBatch(b.cap * 2);
  nb.u32.set(b.u32);
  b.cap = nb.cap;
  b.buf = nb.buf;
  b.f32 = nb.f32;
  b.u16 = nb.u16;
  b.u32 = nb.u32;
}

/** 往批次里加一个四边形 (4 个顶点按周边顺序; 三角形 = 后两个顶点重合) */
function quad(b, tex, x0, y0, u0, v0, c0, x1, y1, u1, v1, c1, x2, y2, u2, v2, c2, x3, y3, u3, v3, c3) {
  if (b.n >= b.cap) grow(b);
  const last = b.cmdN ? b.cmds[b.cmdN - 1] : null;
  if (last && last.tex === tex) last.count++;
  else {
    let c = b.cmds[b.cmdN];
    if (!c) c = b.cmds[b.cmdN] = { tex: null, start: 0, count: 0 };
    c.tex = tex;
    c.start = b.n;
    c.count = 1;
    b.cmdN++;
  }
  const i = b.n * 16, k = i * 2;
  const f = b.f32, u = b.u16, w = b.u32;
  f[i] = x0; f[i + 1] = y0; u[k + 4] = u0; u[k + 5] = v0; w[i + 3] = c0;
  f[i + 4] = x1; f[i + 5] = y1; u[k + 12] = u1; u[k + 13] = v1; w[i + 7] = c1;
  f[i + 8] = x2; f[i + 9] = y2; u[k + 20] = u2; u[k + 21] = v2; w[i + 11] = c2;
  f[i + 12] = x3; f[i + 13] = y3; u[k + 28] = u3; u[k + 29] = v3; w[i + 15] = c3;
  b.n++;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{depth?: boolean}} [opts] depth: 要深度缓冲 (3D 画法用)
 * @returns {any} 后端对象; 拿不到 WebGL 时返回 null (画布还没被占用, 可以改用 2D);
 *   拿到了但初始化失败时返回 {broken: true} (这张画布不能再用于 2D, 调用者要换一张)。
 */
export function createGL2D(canvas, opts = {}) {
  /** @type {WebGLRenderingContext|null} */
  let gl = null;
  try {
    const attrs = { alpha: false, antialias: false, depth: !!opts.depth, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false };
    gl = /** @type {any} */ (canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs));
  } catch {
    gl = null;
  }
  if (!gl) return null;

  let prog = null, vbo = null, ibo = null, fbo = null;
  let locPos = -1, locUv = -1, locCol = -1, uRes = null, uInvTex = null;
  let maxTex = 2048;
  let pageCap = 4096; // 贴图页边长的上限 (见 initGL)
  let pw = 1, ph = 1, gw = 1, gh = 1; // 满画质的像素尺寸 (各图层用的坐标): 主画面 / 发光层
  let rw = 1, rh = 1, grw = 1, grh = 1; // 真正的像素尺寸 (降画质时更小)
  let lost = false;
  let epoch = 1; // 贴图集的版本: 重置后旧的登记全部作废
  /** @type {Record<string, {pages: any[]}>} */
  let groups = {};
  /** @type {any[]} */
  let allTex = [];
  /** @type {any} */ let whiteTex = null;
  /** @type {any} */ let fboTex = null;
  let uploads = 0, drawCalls = 0;

  const main = makeBatch(4096);
  const glowB = makeBatch(1024);
  // 3D 画法多出来的两批 (2D 画法下一直是空的)
  const overB = makeBatch(2048);
  const overlayB = makeBatch(512);
  /** 现在往哪一批里加四边形 */
  let cur = main;
  // 3D: 地面平面用的着色器, 以及俯视像素坐标的范围和画布满画质的像素尺寸
  let progPlane = null, uPlaneVP = null, uPlaneMap = null, uPlaneInvTex = null, uPlaneFogRange = null, uPlaneFogCol = null;
  let fullW = 1, fullH = 1;

  function initGL() {
    const sh = (type, src) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, src);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error('shader compile failed: ' + gl.getShaderInfoLog(o));
      return o;
    };
    const link = (vs, fs) => {
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
      // 两个着色器的顶点属性用同样的位置, 换着色器时不用重新指定顶点格式
      gl.bindAttribLocation(pr, 0, 'aPos');
      gl.bindAttribLocation(pr, 1, 'aUv');
      gl.bindAttribLocation(pr, 2, 'aCol');
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('shader link failed: ' + gl.getProgramInfoLog(pr));
      return pr;
    };
    if (opts.depth) {
      progPlane = link(VS_PLANE, FS_PLANE);
      gl.useProgram(progPlane);
      uPlaneVP = gl.getUniformLocation(progPlane, 'uVP');
      uPlaneMap = gl.getUniformLocation(progPlane, 'uMap');
      uPlaneInvTex = gl.getUniformLocation(progPlane, 'uInvTex');
      uPlaneFogRange = gl.getUniformLocation(progPlane, 'uFogRange');
      uPlaneFogCol = gl.getUniformLocation(progPlane, 'uFogCol');
      gl.uniform1i(gl.getUniformLocation(progPlane, 'uTex'), 0);
    }
    prog = link(VS, FS);
    gl.useProgram(prog);
    locPos = gl.getAttribLocation(prog, 'aPos');
    locUv = gl.getAttribLocation(prog, 'aUv');
    locCol = gl.getAttribLocation(prog, 'aCol');
    uRes = gl.getUniformLocation(prog, 'uRes');
    uInvTex = gl.getUniformLocation(prog, 'uInvTex');
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
    // 很老的手机显卡的片元着色器没有高精度浮点: 贴图坐标的精度只够 1024 像素的贴图页, 再大会采样错位。
    try {
      const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (!hp || !hp.precision) pageCap = 1024;
    } catch {
      pageCap = 1024;
    }

    vbo = gl.createBuffer();
    ibo = gl.createBuffer();
    const idx = new Uint16Array(MAX_DRAW * 6);
    for (let i = 0; i < MAX_DRAW; i++) {
      const v = i * 4, o = i * 6;
      idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v; idx[o + 4] = v + 2; idx[o + 5] = v + 3;
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(locPos);
    gl.enableVertexAttribArray(locUv);
    gl.enableVertexAttribArray(locCol);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
    gl.activeTexture(gl.TEXTURE0);

    groups = {};
    allTex = [];
    epoch++;
    whiteTex = newTexture(4, 4, new Uint8Array(64).fill(255));
    whiteTex.white = true;
    whiteTex.wu = 2;
    whiteTex.wv = 2;
    fbo = gl.createFramebuffer();
    fboTex = null;
    makeFbo();
  }

  function newTexture(w, h, pixels) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels || null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const o = { t, w, h, white: false, wu: 0, wv: 0, shelves: null, nextY: 1 };
    allTex.push(o);
    return o;
  }

  function makeFbo() {
    if (fboTex) {
      gl.deleteTexture(fboTex.t);
      allTex.splice(allTex.indexOf(fboTex), 1);
    }
    fboTex = newTexture(grw, grh, null);
    fboTex.w = gw; // 贴图坐标按满画质的发光层像素给
    fboTex.h = gh;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex.t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** 一页贴图: 右下角 4×4 是白色 (纯色四边形用它, 这样纯色和贴图能在同一批里) */
  function newPage(size) {
    const p = newTexture(size, size, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, size - 4, size - 4, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(64).fill(255));
    p.white = true;
    p.wu = size - 2;
    p.wv = size - 2;
    p.shelves = [];
    return p;
  }

  /** 货架式装箱: 一排排地放, 高度相近的放同一排。放不下返回 null */
  function placeIn(p, W, H) {
    const lim = p.w - 6;
    for (let i = 0; i < p.shelves.length; i++) {
      const s = p.shelves[i];
      if (H <= s.h && H >= s.h * 0.7 && s.x + W <= lim) {
        const x = s.x;
        s.x += W;
        return { x, y: s.y };
      }
    }
    const sh = Math.ceil(H / 8) * 8;
    if (p.nextY + sh > lim || 1 + W > lim) return null;
    const s = { y: p.nextY, h: sh, x: 1 + W };
    p.nextY += sh;
    p.shelves.push(s);
    return { x: 1, y: s.y };
  }

  /** 把一张精灵登记进贴图集并上传。返回登记项 (画不了时 tex 为 null) */
  function add(img, group) {
    const w = img.width | 0, h = img.height | 0;
    /** @type {any} */
    const e = { epoch, tex: null, x: 0, y: 0, w, h, group };
    img._gl = e;
    if (w < 1 || h < 1 || w > maxTex || h > maxTex) return e;
    if (w > BIG || h > BIG) {
      e.tex = newTexture(w, h, null);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
      uploads++;
      return e;
    }
    const g = groups[group] || (groups[group] = { pages: [] });
    let at = null, page = null;
    for (let i = 0; i < g.pages.length && !at; i++) {
      at = placeIn(g.pages[i], w + 1, h + 1);
      if (at) page = g.pages[i];
    }
    if (!at) {
      page = newPage(Math.min(maxTex, pageCap, PAGE_SIZE[group] || PAGE_DEFAULT));
      g.pages.push(page);
      at = placeIn(page, w + 1, h + 1);
      if (!at) return e;
    } else gl.bindTexture(gl.TEXTURE_2D, page.t);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, at.x, at.y, gl.RGBA, gl.UNSIGNED_BYTE, img);
    uploads++;
    e.tex = page;
    e.x = at.x;
    e.y = at.y;
    return e;
  }

  function resetAtlas() {
    if (lost) return;
    for (const t of allTex) if (t !== whiteTex && t !== fboTex) gl.deleteTexture(t.t);
    allTex = [whiteTex, fboTex];
    groups = {};
    epoch++;
  }

  // ------------------------------------------------------------ 提交

  /** @param {any} b 批次 @param {number} rw 2D 着色器: 坐标范围的宽 (3D 的地面平面批次不用) @param {number} rh @param {any} [invTexLoc] 用哪个着色器的 uInvTex (缺省 = 2D 着色器) */
  function drawBatch(b, rw, rh, invTexLoc) {
    if (!b.n) return;
    const uIT = invTexLoc || uInvTex;
    if (!invTexLoc) gl.uniform2f(uRes, 2 / rw, 2 / rh);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(b.buf, 0, b.n * 4 * VB), gl.STREAM_DRAW);
    let base = -1, tw = 0, th = 0;
    const point = (off) => {
      if (off === base) return;
      base = off;
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, VB, off);
      gl.vertexAttribPointer(locUv, 2, gl.UNSIGNED_SHORT, false, VB, off + 8);
      gl.vertexAttribPointer(locCol, 4, gl.UNSIGNED_BYTE, true, VB, off + 12);
    };
    for (let i = 0; i < b.cmdN; i++) {
      const c = b.cmds[i];
      const tex = c.tex;
      gl.bindTexture(gl.TEXTURE_2D, tex.t);
      if (tex.w !== tw || tex.h !== th) {
        tw = tex.w;
        th = tex.h;
        gl.uniform2f(uIT, 1 / tw, 1 / th);
      }
      let start = c.start, left = c.count;
      if (start + left <= MAX_DRAW) {
        point(0);
        gl.drawElements(gl.TRIANGLES, left * 6, gl.UNSIGNED_SHORT, start * 12);
        drawCalls++;
      } else {
        while (left > 0) {
          const n = left > MAX_DRAW ? MAX_DRAW : left;
          point(start * 4 * VB);
          gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
          drawCalls++;
          start += n;
          left -= n;
        }
      }
      c.tex = null;
    }
  }

  // ------------------------------------------------------------ 路径 (细分成三角形)

  /** @type {number[]} */ const px = [];
  /** @type {number[]} */ const py = [];
  /** @type {number[]} */ const subStart = [];
  /** @type {boolean[]} */ const subClosed = [];
  /** @type {number[]} */ const mx = [];
  /** @type {number[]} */ const my = [];
  /** @type {number[]} */ const ear = [];
  let np = 0, ns = 0;

  const ctx = {
    isGL: true,
    /** 之后新登记的精灵放进哪一组贴图页 (同一图层的精灵放在一起, 一帧里换页的次数就少) */
    group: 'world',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    imageSmoothingEnabled: false,
    /** 贴图的染色 [r, g, b] (0..255), null = 不染。白色的位图数字靠它上色 */
    tint: null,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    // 当前变换 (和 canvas 的 setTransform 同一个意思)
    a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
    ident: true,

    setTransform(a, b, c, d, e, f) {
      this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
      this.ident = a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;
    },
    rotate(t) {
      const co = Math.cos(t), si = Math.sin(t);
      const a = this.a, b = this.b, c = this.c, d = this.d;
      this.a = a * co + c * si;
      this.b = b * co + d * si;
      this.c = c * co - a * si;
      this.d = d * co - b * si;
      this.ident = false;
    },

    /** drawImage(img, dx, dy) 或 drawImage(img, dx, dy, dw, dh) */
    drawImage(img, dx, dy, dw, dh) {
      let en = img._gl;
      if (!en || en.epoch !== epoch) en = add(img, this.group);
      const tex = en.tex;
      if (!tex) return;
      const w = dw === undefined ? en.w : dw, h = dh === undefined ? en.h : dh;
      let A = this.globalAlpha;
      A = A >= 1 ? 255 : A > 0 ? (A * 255 + 0.5) | 0 : 0;
      if (A === 0) return;
      const tn = this.tint;
      const col = tn ? pack(tn[0], tn[1], tn[2], A / 255, this.globalCompositeOperation === 'lighter')
        : this.globalCompositeOperation === 'lighter' ? (A | (A << 8) | (A << 16)) >>> 0 : (A | (A << 8) | (A << 16) | (A << 24)) >>> 0;
      const u0 = en.x, v0 = en.y, u1 = en.x + en.w, v1 = en.y + en.h;
      if (this.ident) {
        quad(cur, tex, dx, dy, u0, v0, col, dx + w, dy, u1, v0, col, dx + w, dy + h, u1, v1, col, dx, dy + h, u0, v1, col);
      } else {
        const a = this.a, b = this.b, c = this.c, d = this.d, e = this.e, f = this.f;
        const x1 = dx + w, y1 = dy + h;
        quad(cur, tex,
          a * dx + c * dy + e, b * dx + d * dy + f, u0, v0, col,
          a * x1 + c * dy + e, b * x1 + d * dy + f, u1, v0, col,
          a * x1 + c * y1 + e, b * x1 + d * y1 + f, u1, v1, col,
          a * dx + c * y1 + e, b * dx + d * y1 + f, u0, v1, col);
      }
    },

    /** 内容变了的 canvas (车的缓存): 在原来的位置重新上传 */
    refreshImage(img) {
      const en = img._gl;
      if (!en || en.epoch !== epoch || !en.tex || en.w !== img.width || en.h !== img.height) {
        if (en) en.epoch = -1;
        return;
      }
      gl.bindTexture(gl.TEXTURE_2D, en.tex.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, en.x, en.y, gl.RGBA, gl.UNSIGNED_BYTE, img);
      uploads++;
    },

    _solid() {
      const last = cur.cmdN ? cur.cmds[cur.cmdN - 1].tex : null;
      return last && last.white ? last : whiteTex;
    },
    _color(style) {
      const c = css(style);
      return pack(c[0], c[1], c[2], c[3] * this.globalAlpha, this.globalCompositeOperation === 'lighter');
    },

    fillRect(x, y, w, h) {
      const col = this._color(this.fillStyle);
      if (!col) return;
      const t = this._solid(), u = t.wu, v = t.wv;
      if (this.ident) {
        quad(cur, t, x, y, u, v, col, x + w, y, u, v, col, x + w, y + h, u, v, col, x, y + h, u, v, col);
      } else {
        const a = this.a, b = this.b, c = this.c, d = this.d, e = this.e, f = this.f;
        const x1 = x + w, y1 = y + h;
        quad(cur, t, a * x + c * y + e, b * x + d * y + f, u, v, col, a * x1 + c * y + e, b * x1 + d * y + f, u, v, col,
          a * x1 + c * y1 + e, b * x1 + d * y1 + f, u, v, col, a * x + c * y1 + e, b * x + d * y1 + f, u, v, col);
      }
    },
    clearRect() {},

    beginPath() {
      np = 0;
      ns = 0;
    },
    _pt(x, y) {
      const X = this.a * x + this.c * y + this.e, Y = this.b * x + this.d * y + this.f;
      if (!(X === X && Y === Y)) return;
      if (ns === 0) {
        subStart[0] = 0;
        subClosed[0] = false;
        ns = 1;
      } else if (np > subStart[ns - 1]) {
        const dx = X - px[np - 1], dy = Y - py[np - 1];
        if (dx * dx + dy * dy < 1e-4) return; // 和上一个点重合
      }
      px[np] = X;
      py[np] = Y;
      np++;
    },
    moveTo(x, y) {
      subStart[ns] = np;
      subClosed[ns] = false;
      ns++;
      this._pt(x, y);
    },
    lineTo(x, y) {
      this._pt(x, y);
    },
    closePath() {
      if (ns) subClosed[ns - 1] = true;
    },
    arc(cx, cy, r, a0, a1, ccw) {
      this.ellipse(cx, cy, r, r, 0, a0, a1, ccw);
    },
    ellipse(cx, cy, rx, ry, rot, a0, a1, ccw) {
      if (!(rx >= 0 && ry >= 0)) return;
      let d = a1 - a0;
      if (!ccw) {
        if (d < 0) d = d % TAU + TAU;
        else if (d > TAU) d = TAU;
      } else if (d > 0) d = d % TAU - TAU;
      else if (d < -TAU) d = -TAU;
      const sc = Math.sqrt(Math.abs(this.a * this.d - this.b * this.c));
      const rd = Math.max(rx, ry) * sc;
      // 弦到弧的最大偏差约 0.3 像素
      let n = Math.ceil(Math.abs(d) / Math.sqrt(2.4 / Math.max(rd, 0.6)));
      if (n < 3) n = 3;
      else if (n > 96) n = 96;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      for (let i = 0; i <= n; i++) {
        const t = a0 + (d * i) / n;
        const ex = Math.cos(t) * rx, ey = Math.sin(t) * ry;
        this._pt(cx + ex * cr - ey * sr, cy + ex * sr + ey * cr);
      }
    },

    fill() {
      const col = this._color(this.fillStyle);
      if (!col || !ns) return;
      const t = this._solid(), u = t.wu, v = t.wv;
      for (let s = 0; s < ns; s++) {
        const s0 = subStart[s];
        let n = (s + 1 < ns ? subStart[s + 1] : np) - s0;
        if (n > 2 && Math.abs(px[s0] - px[s0 + n - 1]) < 0.01 && Math.abs(py[s0] - py[s0 + n - 1]) < 0.01) n--;
        if (n < 3) continue;
        // 凸多边形: 从第一个点扇形展开, 每两个三角形合成一个四边形
        let convex = true, sign = 0;
        for (let i = 0; i < n && convex; i++) {
          const i0 = s0 + i, i1 = s0 + (i + 1) % n, i2 = s0 + (i + 2) % n;
          const cr = (px[i1] - px[i0]) * (py[i2] - py[i1]) - (py[i1] - py[i0]) * (px[i2] - px[i1]);
          if (cr > 1e-6) {
            if (sign < 0) convex = false;
            sign = 1;
          } else if (cr < -1e-6) {
            if (sign > 0) convex = false;
            sign = -1;
          }
        }
        if (convex) {
          const x0 = px[s0], y0 = py[s0];
          for (let i = 1; i < n - 1; i += 2) {
            const j = s0 + i, k = j + 1, l = i + 2 < n ? j + 2 : k;
            quad(cur, t, x0, y0, u, v, col, px[j], py[j], u, v, col, px[k], py[k], u, v, col, px[l], py[l], u, v, col);
          }
          continue;
        }
        // 凹多边形 (箭头): 切耳朵
        let area = 0;
        for (let i = 0; i < n; i++) {
          const i0 = s0 + i, i1 = s0 + (i + 1) % n;
          area += px[i0] * py[i1] - px[i1] * py[i0];
        }
        const sg = area >= 0 ? 1 : -1;
        let len = n;
        for (let i = 0; i < n; i++) ear[i] = s0 + i;
        let guard = n * n + 8;
        while (len > 3 && guard-- > 0) {
          let cut = false;
          for (let i = 0; i < len; i++) {
            const A = ear[(i + len - 1) % len], B = ear[i], C = ear[(i + 1) % len];
            const ax = px[A], ay = py[A], bx = px[B], by = py[B], cx2 = px[C], cy2 = py[C];
            if (((bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax)) * sg <= 1e-9) continue; // 凹顶点
            let inside = false;
            for (let j = 0; j < len && !inside; j++) {
              const P = ear[j];
              if (P === A || P === B || P === C) continue;
              const qx = px[P], qy = py[P];
              const d1 = ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) * sg;
              const d2 = ((cx2 - bx) * (qy - by) - (cy2 - by) * (qx - bx)) * sg;
              const d3 = ((ax - cx2) * (qy - cy2) - (ay - cy2) * (qx - cx2)) * sg;
              if (d1 >= 0 && d2 >= 0 && d3 >= 0) inside = true;
            }
            if (inside) continue;
            quad(cur, t, ax, ay, u, v, col, bx, by, u, v, col, cx2, cy2, u, v, col, cx2, cy2, u, v, col);
            for (let j = i; j < len - 1; j++) ear[j] = ear[j + 1];
            len--;
            cut = true;
            break;
          }
          if (!cut) break;
        }
        if (len >= 3) {
          const A = ear[0];
          for (let i = 1; i < len - 1; i++) {
            const B = ear[i], C = ear[i + 1];
            quad(cur, t, px[A], py[A], u, v, col, px[B], py[B], u, v, col, px[C], py[C], u, v, col, px[C], py[C], u, v, col);
          }
        }
      }
    },

    stroke() {
      if (!ns) return;
      const sc = Math.sqrt(Math.abs(this.a * this.d - this.b * this.c));
      let w = this.lineWidth * sc;
      if (!(w > 0)) return;
      const c = css(this.strokeStyle);
      let alpha = c[3] * this.globalAlpha;
      if (w < 1) {
        alpha *= w; // 比 1 像素还细: 按 1 像素画, 用透明度表示粗细
        w = 1;
      }
      const add2 = this.globalCompositeOperation === 'lighter';
      const col = pack(c[0], c[1], c[2], alpha, add2);
      if (!col) return;
      const hw = w / 2, hi = hw > 0.5 ? hw - 0.5 : 0, ho = hw + 0.5; // 两侧各 1 像素从不透明羽化到透明
      const t = this._solid(), u = t.wu, v = t.wv;
      const round = this.lineCap === 'round' && hw > 1.5;
      for (let s = 0; s < ns; s++) {
        const s0 = subStart[s];
        let n = (s + 1 < ns ? subStart[s + 1] : np) - s0;
        if (n < 2) continue;
        let closed = subClosed[s];
        if (n > 2 && Math.abs(px[s0] - px[s0 + n - 1]) < 0.01 && Math.abs(py[s0] - py[s0 + n - 1]) < 0.01) {
          closed = true; // 画满一圈的圆: 首尾相接
          n--;
        }
        if (closed && n < 3) closed = false;
        // 每个点的偏移方向: 前后两段法线的平均, 按夹角拉长 (最多 2 倍), 这样相邻两段之间没有缝也不重叠
        for (let i = 0; i < n; i++) {
          const p = s0 + i;
          let n1x = 0, n1y = 0, n2x = 0, n2y = 0, has1 = false, has2 = false;
          if (i > 0 || closed) {
            const q = s0 + (i + n - 1) % n;
            const dx = px[p] - px[q], dy = py[p] - py[q], l = Math.sqrt(dx * dx + dy * dy) || 1;
            n1x = -dy / l;
            n1y = dx / l;
            has1 = true;
          }
          if (i < n - 1 || closed) {
            const q = s0 + (i + 1) % n;
            const dx = px[q] - px[p], dy = py[q] - py[p], l = Math.sqrt(dx * dx + dy * dy) || 1;
            n2x = -dy / l;
            n2y = dx / l;
            has2 = true;
          }
          if (!has1) {
            mx[i] = n2x;
            my[i] = n2y;
          } else if (!has2) {
            mx[i] = n1x;
            my[i] = n1y;
          } else {
            let ax = n1x + n2x, ay = n1y + n2y;
            const l2 = ax * ax + ay * ay;
            if (l2 < 1e-6) {
              ax = n1x;
              ay = n1y;
            } else {
              const l = Math.sqrt(l2);
              ax /= l;
              ay /= l;
              let k = 1 / (ax * n1x + ay * n1y);
              if (!(k < 2)) k = 2;
              ax *= k;
              ay *= k;
            }
            mx[i] = ax;
            my[i] = ay;
          }
        }
        const segs = closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % n;
          const ax = px[s0 + i], ay = py[s0 + i], bx = px[s0 + j], by = py[s0 + j];
          const amx = mx[i], amy = my[i], bmx = mx[j], bmy = my[j];
          const aLo = ax + amx * ho, aLoY = ay + amy * ho, aLi = ax + amx * hi, aLiY = ay + amy * hi;
          const aRi = ax - amx * hi, aRiY = ay - amy * hi, aRo = ax - amx * ho, aRoY = ay - amy * ho;
          const bLo = bx + bmx * ho, bLoY = by + bmy * ho, bLi = bx + bmx * hi, bLiY = by + bmy * hi;
          const bRi = bx - bmx * hi, bRiY = by - bmy * hi, bRo = bx - bmx * ho, bRoY = by - bmy * ho;
          quad(cur, t, aLo, aLoY, u, v, 0, bLo, bLoY, u, v, 0, bLi, bLiY, u, v, col, aLi, aLiY, u, v, col);
          if (hi > 0) quad(cur, t, aLi, aLiY, u, v, col, bLi, bLiY, u, v, col, bRi, bRiY, u, v, col, aRi, aRiY, u, v, col);
          quad(cur, t, aRi, aRiY, u, v, col, bRi, bRiY, u, v, col, bRo, bRoY, u, v, 0, aRo, aRoY, u, v, 0);
        }
        if (round && !closed) {
          // 圆头: 两端各一个半圆
          const K = hw > 8 ? 8 : hw > 4 ? 6 : 4;
          for (let end = 0; end < 2; end++) {
            const p = end ? s0 + n - 1 : s0, q = end ? s0 + n - 2 : s0 + 1;
            let dx = px[p] - px[q], dy = py[p] - py[q];
            const l = Math.sqrt(dx * dx + dy * dy) || 1;
            dx /= l;
            dy /= l; // 指向线段外面
            const nx = -dy, ny = dx;
            const cx = px[p], cy = py[p];
            for (let k = 0; k < K; k += 2) {
              const t0 = (k / K) * Math.PI, t1 = ((k + 1) / K) * Math.PI, t2 = ((k + 2) / K) * Math.PI;
              quad(cur, t, cx, cy, u, v, col,
                cx + hw * (Math.cos(t0) * nx + Math.sin(t0) * dx), cy + hw * (Math.cos(t0) * ny + Math.sin(t0) * dy), u, v, col,
                cx + hw * (Math.cos(t1) * nx + Math.sin(t1) * dx), cy + hw * (Math.cos(t1) * ny + Math.sin(t1) * dy), u, v, col,
                cx + hw * (Math.cos(t2) * nx + Math.sin(t2) * dx), cy + hw * (Math.cos(t2) * ny + Math.sin(t2) * dy), u, v, col);
            }
          }
        }
      }
    },

    // ---------------------------------------------------------- 发光层 (半分辨率的离屏帧缓冲)
    glow: {
      isGL: true,
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      clearRect() {},
      drawImage(img, dx, dy, dw, dh) {
        let en = img._gl;
        if (!en || en.epoch !== epoch) en = add(img, 'glow');
        const tex = en.tex;
        if (!tex) return;
        const w = dw === undefined ? en.w : dw, h = dh === undefined ? en.h : dh;
        let A = this.globalAlpha;
        A = A >= 1 ? 255 : A > 0 ? (A * 255 + 0.5) | 0 : 0;
        if (A === 0) return;
        const col = (A | (A << 8) | (A << 16) | (A << 24)) >>> 0;
        const u0 = en.x, v0 = en.y, u1 = en.x + en.w, v1 = en.y + en.h;
        quad(glowB, tex, dx, dy, u0, v0, col, dx + w, dy, u1, v0, col, dx + w, dy + h, u1, v1, col, dx, dy + h, u0, v1, col);
      },
      /** 绕锚点旋转着画: 贴图里的 (ox, oy) 落在 (cx, cy), 转 (co, si)。彗尾用它, 不必为每个角度各存一张图 */
      drawRot(img, cx, cy, ox, oy, co, si) {
        let en = img._gl;
        if (!en || en.epoch !== epoch) en = add(img, 'glow');
        const tex = en.tex;
        if (!tex) return;
        let A = this.globalAlpha;
        A = A >= 1 ? 255 : A > 0 ? (A * 255 + 0.5) | 0 : 0;
        if (A === 0) return;
        const col = (A | (A << 8) | (A << 16) | (A << 24)) >>> 0;
        const u0 = en.x, v0 = en.y, u1 = en.x + en.w, v1 = en.y + en.h;
        const x0 = -ox, y0 = -oy, x1 = en.w - ox, y1 = en.h - oy;
        quad(glowB, tex,
          cx + x0 * co - y0 * si, cy + x0 * si + y0 * co, u0, v0, col,
          cx + x1 * co - y0 * si, cy + x1 * si + y0 * co, u1, v0, col,
          cx + x1 * co - y1 * si, cy + x1 * si + y1 * co, u1, v1, col,
          cx + x0 * co - y1 * si, cy + x0 * si + y1 * co, u0, v1, col);
      },
    },

    /** 把发光层的 (sx, sy, sw, sh) 这一块叠加到主画面的 (dx, dy, dw, dh)。要在这一帧的发光内容都画完之后调用 */
    compositeGlow(sx, sy, sw, sh, dx, dy, dw, dh) {
      if (!glowB.n) return;
      const col = 0x00ffffff; // 叠加
      // 帧缓冲的贴图是上下颠倒的 (第 0 行在下面)
      const v0 = gh - sy, v1 = gh - (sy + sh);
      quad(cur, fboTex, dx, dy, sx, v0, col, dx + dw, dy, sx + sw, v0, col, dx + dw, dy + dh, sx + sw, v1, col, dx, dy + dh, sx, v1, col);
    },

    // ---------------------------------------------------------- 一帧的开头和结尾
    beginFrame() {
      main.n = 0;
      main.cmdN = 0;
      glowB.n = 0;
      glowB.cmdN = 0;
      overB.n = 0;
      overB.cmdN = 0;
      overlayB.n = 0;
      overlayB.cmdN = 0;
      cur = main;
      this.setTransform(1, 0, 0, 1, 0, 0);
      this.globalAlpha = 1;
      this.globalCompositeOperation = 'source-over';
      this.glow.globalAlpha = 1;
      this.group = 'world';
    },
    endFrame() {
      this.quads = main.n + glowB.n;
      if (lost) return;
      drawCalls = 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      if (glowB.n) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, grw, grh);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        drawBatch(glowB, gw, gh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, rw, rh);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawBatch(main, pw, ph);
      this.drawCalls = drawCalls;
    },
    quads: 0,
    drawCalls: 0,

    // ---------------------------------------------------------- 3D 画法
    /** 之后的四边形加进哪一批: 'main' (地面上, 模型下面) / 'over' (离地的平面, 模型之后) / 'overlay' (屏幕坐标) */
    setBatch(name) {
      cur = name === 'over' ? overB : name === 'overlay' ? overlayB : main;
    },
    /** WebGL 上下文 (3D 画法自己画模型时用) */
    get gl() {
      return gl;
    },
    /**
     * 3D 画法一帧的收尾。顺序: 发光层 → 清屏 → 地面批次 (不测深度) → drawModels() → 离地批次 (测深度, 不写) → 屏幕批次。
     * @param {object} o
     * @param {Float32Array} o.vp     相机矩阵: (世界坐标 − 目标点) → 裁剪坐标
     * @param {number} o.invS         1 / S (俯视像素 → 世界单位)
     * @param {number} o.mapX         俯视像素 0 对应的世界 x (相对目标点)   @param {number} o.mapY
     * @param {number} o.zOver        'over' 批次离地多高 (世界单位)
     * @param {boolean} o.depthOver   'over' 批次要不要被模型挡住
     * @param {number[]} o.fogCol     雾的颜色 [r, g, b] 0..1; 也是清屏的颜色
     * @param {number} o.fogStart     离相机多远开始起雾   @param {number} o.fogEnd 多远全是雾
     * @param {() => number} o.drawModels  画 3D 模型 (自己设置着色器和缓冲), 返回它用了几次 draw call
     */
    endFrame3D(o) {
      this.quads = main.n + glowB.n + overB.n + overlayB.n;
      if (lost) return;
      drawCalls = 0;
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      if (glowB.n) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, grw, grh);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        drawBatch(glowB, gw, gh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, rw, rh);
      gl.clearColor(o.fogCol[0], o.fogCol[1], o.fogCol[2], 1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.depthMask(false);
      // 地面上的东西
      gl.useProgram(progPlane);
      gl.uniformMatrix4fv(uPlaneVP, false, o.vp);
      gl.uniform2f(uPlaneFogRange, o.fogStart, 1 / Math.max(1, o.fogEnd - o.fogStart));
      gl.uniform3f(uPlaneFogCol, o.fogCol[0], o.fogCol[1], o.fogCol[2]);
      gl.uniform4f(uPlaneMap, o.invS, o.mapX, o.mapY, 0);
      drawBatch(main, 0, 0, uPlaneInvTex);
      // 模型 (它会换着色器、缓冲和顶点格式; 画完把我们的换回来)
      const modelCalls = o.drawModels();
      gl.useProgram(progPlane);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.enableVertexAttribArray(0);
      gl.enableVertexAttribArray(1);
      gl.enableVertexAttribArray(2);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      // 离地的平面: 弹体和特效
      if (overB.n) {
        if (o.depthOver) {
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
        } else gl.disable(gl.DEPTH_TEST);
        gl.uniform4f(uPlaneMap, o.invS, o.mapX, o.mapY, o.zOver);
        drawBatch(overB, 0, 0, uPlaneInvTex);
      }
      gl.disable(gl.DEPTH_TEST);
      // 屏幕坐标的东西 (伤害数字)
      gl.useProgram(prog);
      drawBatch(overlayB, fullW, fullH);
      this.drawCalls = drawCalls + (modelCalls || 0);
    },
    /**
     * 3D 画法的尺寸。各图层按"俯视的像素坐标"出四边形, 范围是 virtW × virtH (不是真的画布, 只是坐标范围)。
     * @param {number} virtW @param {number} virtH
     * @param {number} glowW 发光层的坐标范围 @param {number} glowH
     * @param {number} glowRealW 发光层帧缓冲真正的像素 @param {number} glowRealH
     * @param {number} canvasW 画布真正的像素 (= canvas.width) @param {number} canvasH
     * @param {number} fW 画布满画质时的像素 ('overlay' 批次的坐标按它出) @param {number} fH
     */
    resize3D(virtW, virtH, glowW, glowH, glowRealW, glowRealH, canvasW, canvasH, fW, fH) {
      pw = virtW;
      ph = virtH;
      rw = canvasW;
      rh = canvasH;
      fullW = fW;
      fullH = fH;
      if (glowW !== gw || glowH !== gh || glowRealW !== grw || glowRealH !== grh) {
        gw = glowW;
        gh = glowH;
        grw = glowRealW;
        grh = glowRealH;
        if (!lost) makeFbo();
      }
    },

    /**
     * @param {number} w 主画面满画质的像素 (各图层的坐标按它出)   @param {number} h
     * @param {number} glowW 发光层满画质的像素                    @param {number} glowH
     * @param {number} realW 画布真正的像素宽 (= canvas.width)     @param {number} realH
     */
    resize(w, h, glowW, glowH, realW, realH) {
      pw = w;
      ph = h;
      rw = realW;
      rh = realH;
      const k = realW / w;
      const nrw = Math.max(1, Math.ceil(glowW * k)), nrh = Math.max(1, Math.ceil(glowH * k));
      if (glowW !== gw || glowH !== gh || nrw !== grw || nrh !== grh) {
        gw = glowW;
        gh = glowH;
        grw = nrw;
        grh = nrh;
        if (!lost) makeFbo();
      }
    },
    resetAtlas,
    get lost() {
      return lost;
    },
    get uploads() {
      return uploads;
    },
    /** 贴图集占了多少张贴图、多少像素 (自查用) */
    atlasInfo() {
      let pixels = 0;
      for (const t of allTex) pixels += t.w * t.h;
      return { textures: allTex.length, pixels, groups: Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.pages.length])) };
    },
    /** 读回当前画面 (自上而下的 RGBA)。只在刚画完的同一个任务里有效, 给截图比对用, 平时不要调 */
    readPixels() {
      const out = new Uint8ClampedArray(rw * rh * 4);
      if (lost) return { width: rw, height: rh, data: out };
      const raw = new Uint8Array(rw * rh * 4);
      gl.readPixels(0, 0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      const row = rw * 4;
      for (let y = 0; y < rh; y++) out.set(raw.subarray((rh - 1 - y) * row, (rh - y) * row), y * row);
      return { width: rw, height: rh, data: out };
    },
    /** 显卡的名字 (自查用; 会同步等显卡, 不要每帧调) */
    info() {
      try {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      } catch {
        return 'webgl';
      }
    },
  };

  try {
    initGL();
  } catch (err) {
    console.warn('WebGL 初始化失败, 改用 Canvas 2D:', err);
    return { broken: true };
  }

  // 手机浏览器切到后台时可能收回显卡资源: 收回期间不画, 还回来后重建 (精灵会在下次被画到时重新上传)
  canvas.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
    lost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      initGL();
      lost = false;
    } catch (err) {
      console.warn('WebGL 恢复失败:', err);
    }
  });

  return ctx;
}
