// 界面公共的小工具 (DOM)。
import { parseColor } from '../render/util.js';
import { t, onLangChange } from '../i18n/index.js';

/**
 * 文字跟着语言变的元素: 记下 "哪个元素的哪个位置用哪个键", 换语言时重写一遍。
 * 只给整页只建一次的界面用 (HUD、三选一、暂停、结算); 车库每次回来都重建, 不用这个。
 * @type {Array<{el: any, key: string, attr: string|null}>}
 */
const bound = [];
onLangChange(() => {
  for (const b of bound) {
    if (b.attr) b.el.setAttribute(b.attr, t(b.key));
    else b.el.textContent = t(b.key);
  }
});

/** 建一个元素, 文字是表里 key 那一条, 换语言时自动跟着变。 @returns {any} */
export function ht(tag, cls, key) {
  const e = h(tag, cls, t(key));
  bound.push({ el: e, key, attr: null });
  return e;
}

/** 给元素的一个属性 (例如 aria-label) 绑一条文字。 */
export function bindAttr(el, attr, key) {
  el.setAttribute(attr, t(key));
  bound.push({ el, key, attr });
}

/**
 * 把一句带占位符的话写进元素, 占位符的位置放一个节点 (例如加粗的数字)。
 * fillRich(el, '战车升到 {n} 级', {n: <b>5</b>})
 * @param {HTMLElement} el @param {string} template @param {Record<string, Node>} nodes
 */
export function fillRich(el, template, nodes) {
  el.textContent = '';
  for (const part of template.split(/(\{\w+\})/)) {
    if (!part) continue;
    const m = /^\{(\w+)\}$/.exec(part);
    if (m && nodes[m[1]]) el.appendChild(nodes[m[1]]);
    else el.appendChild(document.createTextNode(part));
  }
}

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
 * 技能图标 = 色块 + 图标字 (SPEC 3): 中文是一个汉字, 其他语言是 1~2 个字母。武器 / 融合是圆角方块, 被动 (车辆改装) 是圆的。
 * @param {{glyph?: string, color?: string, kind?: string}} def
 * @param {{level?: number, maxLevel?: number, small?: boolean}} [opts]
 */
export function skillIcon(def, opts = {}) {
  const color = (def && def.color) || '#8a93a0';
  const glyph = (def && def.glyph) || '?';
  const el = h('div', 'yk-icon', glyph);
  if ([...glyph].length > 1) el.classList.add('yk-g2');
  el.style.setProperty('--c', color);
  const [r, g, b] = parseColor(color);
  if ((0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.66) el.classList.add('yk-dark-glyph');
  if (def && def.kind === 'passive') el.classList.add('yk-round');
  if (def && def.kind === 'fusion') el.classList.add('yk-fusion');
  if (opts.small) el.classList.add('yk-s');
  if (opts.level) {
    const max = opts.maxLevel && opts.level >= opts.maxLevel;
    const lv = h('span', 'yk-lv' + (max ? ' yk-max' : ''), max ? t('icon.max') : opts.level);
    el.appendChild(lv);
  }
  return el;
}
