// 输入: 浮动虚拟摇杆 (触屏 / 鼠标拖动) + WASD / 方向键 + 三选一的 1/2/3 + 暂停的 Esc。
//
//   const input = createInput({ area, ui, toLocal, canSteer, onChoose, onPause })
//   input.move()  →  {moveX, moveY}   各在 [-1,1], 向量长度 ≤ 1
import { h } from './dom.js';

const RADIUS = 80; // 摇杆的满偏半径 (界面逻辑像素)
const DEAD = 6;

const KEY_DIR = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

/**
 * @param {object} o
 * @param {HTMLElement} o.area      接收指针事件的区域 (整个战斗界面, 含两侧黑边)
 * @param {HTMLElement} o.ui        720×1280 的界面盒子, 摇杆画在里面
 * @param {(clientX: number, clientY: number) => {x: number, y: number}} o.toLocal  屏幕坐标 → 界面逻辑坐标
 * @param {() => boolean} o.canSteer   现在能不能开车 (战斗中、没暂停、没弹窗)
 * @param {(index: number) => void} o.onChoose
 * @param {() => void} o.onPause
 */
export function createInput({ area, ui, toLocal, canSteer, onChoose, onPause }) {
  const stick = h('div', 'yk-stick');
  const base = h('div', 'yk-stick-base');
  const knob = h('div', 'yk-stick-knob');
  stick.appendChild(base);
  stick.appendChild(knob);
  ui.appendChild(stick);

  let pointerId = null;
  let bx = 0, by = 0; // 摇杆底座的位置
  let sx = 0, sy = 0; // 摇杆输出
  const keys = new Set();
  const out = { moveX: 0, moveY: 0 };

  function place(kx, ky) {
    stick.style.transform = `translate(${bx}px, ${by}px)`;
    knob.style.transform = `translate(${kx}px, ${ky}px)`;
  }

  function release() {
    pointerId = null;
    sx = sy = 0;
    stick.classList.remove('yk-on');
  }

  function onDown(e) {
    if (pointerId !== null || !canSteer()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = /** @type {HTMLElement} */ (e.target);
    if (t && t.closest && t.closest('button, .yk-overlay')) return;
    pointerId = e.pointerId;
    const p = toLocal(e.clientX, e.clientY);
    bx = p.x;
    by = p.y;
    sx = sy = 0;
    place(0, 0);
    stick.classList.add('yk-on');
    try { area.setPointerCapture(e.pointerId); } catch { /* 合成事件没有可捕获的指针 */ }
    e.preventDefault();
  }

  function onMove(e) {
    if (e.pointerId !== pointerId) return;
    const p = toLocal(e.clientX, e.clientY);
    let dx = p.x - bx, dy = p.y - by;
    let len = Math.hypot(dx, dy);
    if (len > RADIUS) {
      // 拖出满偏半径: 底座跟着手指走
      bx += (dx / len) * (len - RADIUS);
      by += (dy / len) * (len - RADIUS);
      dx = p.x - bx;
      dy = p.y - by;
      len = RADIUS;
    }
    if (len < DEAD) {
      sx = sy = 0;
    } else {
      const mag = Math.min(1, (len - DEAD) / (RADIUS * 0.75 - DEAD));
      sx = (dx / len) * mag;
      sy = (dy / len) * mag;
    }
    place(dx, dy);
    e.preventDefault();
  }

  function onUp(e) {
    if (e.pointerId !== pointerId) return;
    release();
  }

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (KEY_DIR[e.code]) {
      keys.add(e.code);
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Digit1' || e.code === 'Numpad1' || e.key === '1') onChoose(0);
    else if (e.code === 'Digit2' || e.code === 'Numpad2' || e.key === '2') onChoose(1);
    else if (e.code === 'Digit3' || e.code === 'Numpad3' || e.key === '3') onChoose(2);
    else if (e.code === 'Escape' || e.key === 'Escape' || e.code === 'KeyP') onPause();
  }

  function onKeyUp(e) {
    keys.delete(e.code);
  }

  function onBlur() {
    keys.clear();
    release();
  }

  const noMenu = (e) => e.preventDefault();
  area.addEventListener('pointerdown', onDown);
  area.addEventListener('pointermove', onMove);
  area.addEventListener('pointerup', onUp);
  area.addEventListener('pointercancel', onUp);
  area.addEventListener('contextmenu', noMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    /** 当前的移动输入。摇杆优先, 没有就用键盘。 */
    move() {
      if (pointerId !== null) {
        out.moveX = sx;
        out.moveY = sy;
        return out;
      }
      let x = 0, y = 0;
      for (const k of keys) {
        x += KEY_DIR[k][0];
        y += KEY_DIR[k][1];
      }
      const len = Math.hypot(x, y);
      out.moveX = len > 0 ? x / len : 0;
      out.moveY = len > 0 ? y / len : 0;
      return out;
    },
    /** 松开摇杆 (弹窗出现、切界面时调用) */
    reset() {
      release();
      keys.clear();
    },
    destroy() {
      area.removeEventListener('pointerdown', onDown);
      area.removeEventListener('pointermove', onMove);
      area.removeEventListener('pointerup', onUp);
      area.removeEventListener('pointercancel', onUp);
      area.removeEventListener('contextmenu', noMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      stick.remove();
    },
  };
}
