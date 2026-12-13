// 界面公共的小工具 (DOM)。
import { parseColor } from '../render/util.js';

/** 建一个元素。 @returns {any} */
export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}

/** 重新触发一个 CSS 动画类 */
export function retrigger(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** 秒 → "m:ss" */
export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/**
 * 技能图标 = 色块 + 一个汉字 (SPEC 3)。武器 / 融合是圆角方块, 被动 (车辆改装) 是圆的。
 * @param {{glyph?: string, color?: string, kind?: string}} def
 * @param {{level?: number, maxLevel?: number, small?: boolean}} [opts]
 */
export function skillIcon(def, opts = {}) {
  const color = (def && def.color) || '#8a93a0';
  const el = h('div', 'yk-icon', (def && def.glyph) || '?');
  el.style.setProperty('--c', color);
  const [r, g, b] = parseColor(color);
  if ((0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.66) el.classList.add('yk-dark-glyph');
  if (def && def.kind === 'passive') el.classList.add('yk-round');
  if (def && def.kind === 'fusion') el.classList.add('yk-fusion');
  if (opts.small) el.classList.add('yk-s');
  if (opts.level) {
    const max = opts.maxLevel && opts.level >= opts.maxLevel;
    const lv = h('span', 'yk-lv' + (max ? ' yk-max' : ''), max ? '满' : opts.level);
    el.appendChild(lv);
  }
  return el;
}
