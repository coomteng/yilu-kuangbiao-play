// 升级三选一界面。卡片: 图标 (色块 + glyph)、名称、"新" / "升级" / "融合" 标记、选了之后的等级、描述。
// 可以点卡片, 也可以按 1 / 2 / 3 (按键在 input.js 里, 通过 pick(i) 进来)。
import { h, skillIcon } from './dom.js';

const KIND_LABEL = { weapon: '武器', passive: '车辆改装', fusion: '融合技能' };

export function createLevelUp(ui, { SKILLS, onPick }) {
  const root = h('div', 'yk-overlay yk-levelup');
  root.hidden = true;
  root.dataset.testid = 'levelup';
  root.appendChild(h('div', 'yk-lu-rays'));
  const head = h('div', 'yk-lu-head');
  head.appendChild(h('div', 'yk-lu-title', '升级'));
  const sub = h('div', 'yk-lu-sub');
  head.appendChild(sub);
  root.appendChild(head);
  const cards = h('div', 'yk-cards');
  root.appendChild(cards);
  root.appendChild(h('div', 'yk-lu-tip', '点击卡片, 或按 1 / 2 / 3 选择'));
  ui.appendChild(root);

  /** @type {HTMLElement[]} */
  let cardEls = [];
  let shownAt = 0;
  let locked = false;

  /** @param {number} i  @param {boolean} [byPointer] 是不是点击 (键盘按 1/2/3 不用防误触) */
  function pick(i, byPointer) {
    if (root.hidden || locked || !cardEls[i]) return false;
    // 刚弹出来的 0.25 秒内不接受点击, 防止正在开车的手指误触
    if (byPointer && performance.now() - shownAt < 250) return false;
    locked = true;
    cardEls[i].classList.add('yk-picked');
    onPick(i);
    return true;
  }

  return {
    el: root,
    get visible() {
      return !root.hidden;
    },
    /** @param {any[]} choices SPEC 5.4 的 Choice[]  @param {number} playerLevel */
    show(choices, playerLevel) {
      cards.textContent = '';
      cardEls = [];
      locked = false;
      sub.innerHTML = '';
      sub.append('战车升到 ');
      sub.appendChild(h('b', '', playerLevel));
      sub.append(' 级 · 选择一项强化');
      choices.forEach((c, i) => {
        const def = SKILLS[c.id] || {};
        const kind = c.kind || def.kind || 'weapon';
        const card = h('button', 'yk-card yk-k-' + kind);
        card.type = 'button';
        card.dataset.testid = `choice-${i}`;
        card.dataset.skill = c.id;
        card.style.setProperty('--c', c.color || def.color || '#8a93a0');
        card.appendChild(skillIcon({ glyph: c.glyph || def.glyph, color: c.color || def.color, kind }));

        const body = h('div', 'yk-card-body');
        const top = h('div', 'yk-card-top');
        top.appendChild(h('span', 'yk-card-name', c.name || def.name || c.id));
        // "融合": 一个新的融合技能; "新": 第一次拿到; 其余是 "升级"
        if (kind === 'fusion' && c.isNew) top.appendChild(h('span', 'yk-tag yk-tag-fusion', '融合'));
        else if (c.isNew) top.appendChild(h('span', 'yk-tag yk-tag-new', '新'));
        else top.appendChild(h('span', 'yk-tag yk-tag-up', '升级'));
        body.appendChild(top);

        const meta = h('div', 'yk-card-meta');
        meta.appendChild(h('span', '', KIND_LABEL[kind] || '强化'));
        const max = def.maxLevel || 0;
        meta.appendChild(h('span', 'yk-lvtxt', max && c.level >= max ? `等级 ${c.level} · 满级` : `等级 ${c.level}`));
        if (max > 0 && max <= 8) {
          const pips = h('div', 'yk-pips');
          for (let k = 1; k <= max; k++) pips.appendChild(h('i', 'yk-pip' + (k < c.level ? ' yk-on' : k === c.level ? ' yk-now' : '')));
          meta.appendChild(pips);
        }
        body.appendChild(meta);
        body.appendChild(h('div', 'yk-card-desc', c.desc || def.desc || ''));
        card.appendChild(body);
        card.appendChild(h('span', 'yk-key', i + 1));
        card.addEventListener('click', () => pick(i, true));
        cards.appendChild(card);
        cardEls.push(card);
      });
      shownAt = performance.now();
      root.hidden = false;
      root.classList.remove('yk-in');
      void root.offsetWidth;
      root.classList.add('yk-in');
    },
    hide() {
      root.hidden = true;
    },
    pick,
  };
}
