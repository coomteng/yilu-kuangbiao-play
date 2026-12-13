// 战斗 HUD (DOM, 叠在画布上): 经验条、等级、血条、击杀、金币、时间与关卡进度、技能图标和等级、
// Boss 血条、Boss 来袭警告、获得技能的提示、受伤红边、暂停按钮。
// 每帧 update(state) 只在数值变化时才写 DOM。
// 语言只能在车库里换 (那时没有对局), 所以对局中写进 DOM 的文字不用跟着语言重写; 固定的标签用 ht() 建, 会自动跟着变。
import { h, ht, bindAttr, retrigger, fmtTime, skillIcon } from './dom.js';
import { t } from '../i18n/index.js';

export function createHud(ui, { SKILLS, onPause }) {
  const root = h('div', 'yk-hud');
  root.hidden = true;
  root.appendChild(h('div', 'yk-shade'));

  const hurt = h('div', 'yk-hurt');
  root.appendChild(hurt);

  // 经验条 + 等级
  const xp = h('div', 'yk-xp');
  const xpFill = h('div', 'yk-xp-fill');
  xp.appendChild(xpFill);
  xp.dataset.testid = 'hud-xp';
  root.appendChild(xp);
  const topLeft = h('div', 'yk-topleft');
  const level = h('div', 'yk-level');
  level.appendChild(ht('small', '', 'hud.level'));
  const levelNum = h('b', '', '1');
  levelNum.dataset.testid = 'hud-level';
  level.appendChild(levelNum);
  topLeft.appendChild(level);

  // 血条
  const hp = h('div', 'yk-hp');
  const hpBar = h('div', 'yk-hp-bar');
  const hpLag = h('div', 'yk-hp-lag');
  const hpFill = h('div', 'yk-hp-fill');
  hpBar.appendChild(hpLag);
  hpBar.appendChild(hpFill);
  hp.appendChild(hpBar);
  hp.appendChild(ht('div', 'yk-hp-tag', 'hud.hp'));
  const hpText = h('div', 'yk-hp-text');
  hpText.dataset.testid = 'hud-hp';
  hp.appendChild(hpText);
  topLeft.appendChild(hp);
  root.appendChild(topLeft);

  // 击杀 / 金币
  const chips = h('div', 'yk-chips');
  const killChip = h('div', 'yk-chip');
  killChip.appendChild(h('span', 'yk-killmark'));
  killChip.appendChild(ht('i', '', 'hud.kills'));
  const killNum = h('span', '', '0');
  killNum.dataset.testid = 'hud-kills';
  killChip.appendChild(killNum);
  const coinChip = h('div', 'yk-chip yk-coins');
  coinChip.appendChild(h('span', 'yk-coin'));
  coinChip.appendChild(ht('i', '', 'hud.coins'));
  const coinNum = h('span', '', '0');
  coinNum.dataset.testid = 'hud-coins';
  coinChip.appendChild(coinNum);
  chips.appendChild(killChip);
  chips.appendChild(coinChip);
  root.appendChild(chips);

  // 时间 + 关卡进度
  const clock = h('div', 'yk-clock');
  const time = h('div', 'yk-time', '0:00');
  time.dataset.testid = 'hud-time';
  const stageName = h('div', 'yk-stage');
  const prog = h('div', 'yk-prog');
  const progFill = h('div', 'yk-prog-fill');
  prog.appendChild(progFill);
  clock.appendChild(time);
  clock.appendChild(stageName);
  clock.appendChild(prog);
  root.appendChild(clock);

  // 暂停按钮
  const pauseBtn = h('button', 'yk-pause-btn');
  pauseBtn.type = 'button';
  pauseBtn.dataset.testid = 'pause';
  bindAttr(pauseBtn, 'aria-label', 'hud.pause');
  pauseBtn.addEventListener('click', () => onPause());
  root.appendChild(pauseBtn);

  const auto = ht('div', 'yk-auto', 'hud.auto');
  auto.hidden = true;
  root.appendChild(auto);

  // Boss 血条
  const boss = h('div', 'yk-boss');
  boss.hidden = true;
  const bossName = h('div', 'yk-boss-name');
  const bossBar = h('div', 'yk-boss-bar');
  const bossLag = h('div', 'yk-boss-lag');
  const bossFill = h('div', 'yk-boss-fill');
  const bossHp = h('div', 'yk-boss-hp');
  bossBar.appendChild(bossLag);
  bossBar.appendChild(bossFill);
  bossBar.appendChild(bossHp);
  boss.appendChild(bossName);
  boss.appendChild(bossBar);
  boss.dataset.testid = 'hud-boss';
  root.appendChild(boss);

  // Boss 来袭警告
  const warn = h('div', 'yk-warn');
  warn.appendChild(ht('div', 'yk-warn-k', 'hud.warning'));
  const warnName = h('div', 'yk-warn-n');
  warn.appendChild(warnName);
  warn.dataset.testid = 'hud-warning';
  root.appendChild(warn);

  const toast = h('div', 'yk-toast');
  root.appendChild(toast);

  // 技能图标
  const skills = h('div', 'yk-skills');
  const passiveRow = h('div', 'yk-skillrow');
  const weaponRow = h('div', 'yk-skillrow');
  weaponRow.dataset.testid = 'hud-skills';
  skills.appendChild(passiveRow);
  skills.appendChild(weaponRow);
  root.appendChild(skills);

  const debug = h('div', 'yk-debug');
  debug.hidden = true;
  root.appendChild(debug);

  ui.appendChild(root);

  // ---- 上一次写进 DOM 的值
  const last = {};
  let stage = null;
  let ENEMY_TYPES = {};
  let skillsKey = '';
  /** @type {Set<string>} */
  let known = new Set();
  let bossRef = null;

  function set(el, key, value) {
    if (last[key] !== value) {
      last[key] = value;
      el.textContent = value;
    }
  }
  function setW(el, key, frac) {
    const v = (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + '%';
    if (last[key] !== v) {
      last[key] = v;
      el.style.width = v;
    }
  }

  function rebuildSkills(player) {
    weaponRow.textContent = '';
    passiveRow.textContent = '';
    const next = new Set();
    for (const s of player.skills) {
      const def = SKILLS[s.id] || { glyph: '?', color: '#8a93a0', kind: 'weapon', maxLevel: 5 };
      const icon = skillIcon(def, { level: s.level, maxLevel: def.maxLevel });
      icon.dataset.skill = s.id;
      if (!known.has(s.id + ':' + s.level)) icon.classList.add('yk-new');
      next.add(s.id + ':' + s.level);
      weaponRow.appendChild(icon);
    }
    const slots = (player.stats && player.stats.skillSlots) || 0;
    for (let i = player.skills.length; i < slots; i++) weaponRow.appendChild(h('div', 'yk-icon yk-empty'));
    for (const id of Object.keys(player.passives || {})) {
      const lv = player.passives[id];
      if (!(lv > 0)) continue;
      const def = SKILLS[id] || { glyph: '?', color: '#8a93a0', kind: 'passive', maxLevel: 5 };
      const icon = skillIcon(def, { level: lv, maxLevel: def.maxLevel, small: true });
      icon.dataset.skill = id;
      if (!known.has(id + ':' + lv)) icon.classList.add('yk-new');
      next.add(id + ':' + lv);
      passiveRow.appendChild(icon);
    }
    known = next;
  }

  return {
    el: root,
    /** 新的一局 */
    reset(stageDef, enemyTypes) {
      stage = stageDef;
      ENEMY_TYPES = enemyTypes || {};
      for (const k of Object.keys(last)) delete last[k];
      skillsKey = '';
      known = new Set();
      bossRef = null;
      boss.hidden = true;
      warn.classList.remove('yk-go');
      toast.classList.remove('yk-go');
      hurt.classList.remove('yk-lowhp');
      hurt.style.opacity = '';
      stageName.textContent = t('stage.title', { n: stageDef.id, name: stageDef.name });
      // 进度条上的 Boss 标记
      prog.querySelectorAll('.yk-prog-mark').forEach((m) => m.remove());
      for (const mb of stageDef.miniBosses || []) {
        const m = h('div', 'yk-prog-mark');
        m.style.left = ((mb.t / stageDef.duration) * 100).toFixed(1) + '%';
        m.dataset.t = String(mb.t);
        prog.appendChild(m);
      }
      const fin = h('div', 'yk-prog-mark yk-final');
      fin.style.left = '100%';
      fin.dataset.t = String(stageDef.duration);
      prog.appendChild(fin);
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
    },
    setAuto(on) {
      auto.hidden = !on;
    },
    setDebug(text) {
      if (text === null) {
        debug.hidden = true;
        return;
      }
      debug.hidden = false;
      debug.textContent = text;
    },
    /** 被打中的红边强度 0..1 (来自渲染器) */
    setHurt(a) {
      const v = a > 0.01 ? a.toFixed(2) : '';
      if (last.hurt !== v) {
        last.hurt = v;
        hurt.style.opacity = v;
      }
    },
    /** @param {any[]} events */
    onEvents(events) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (!ev) continue;
        if (ev.type === 'bossWarning') {
          warnName.textContent = t('hud.incoming', { name: ev.name || t('hud.boss') });
          retrigger(warn, 'yk-go');
        } else if (ev.type === 'levelup') {
          retrigger(level, 'yk-pop');
        } else if (ev.type === 'skill') {
          const def = SKILLS[ev.id];
          if (!def) continue;
          toast.style.setProperty('--c', def.color);
          if (ev.fused) toast.textContent = t('hud.fused', { name: def.name });
          else if (ev.level <= 1) toast.textContent = t('hud.got', { name: def.name });
          else if (ev.level >= def.maxLevel) toast.textContent = t('hud.maxed', { name: def.name });
          else toast.textContent = t('hud.lv', { name: def.name, n: ev.level });
          retrigger(toast, 'yk-go');
        }
      }
    },
    /** @param {any} state game.state */
    update(state) {
      const p = state.player;
      set(levelNum, 'level', String(p.level));
      setW(xpFill, 'xp', p.xpNext > 0 ? p.xp / p.xpNext : 0);
      const hpNow = Math.max(0, Math.ceil(p.hp));
      set(hpText, 'hp', `${hpNow} / ${Math.round(p.maxHp)}`);
      const f = p.maxHp > 0 ? Math.max(0, p.hp) / p.maxHp : 0;
      setW(hpFill, 'hpw', f);
      setW(hpLag, 'hpl', f);
      const tone = f > 0.5 ? '' : f > 0.25 ? 'yk-mid' : 'yk-low';
      if (last.tone !== tone) {
        last.tone = tone;
        hpFill.className = 'yk-hp-fill' + (tone ? ' ' + tone : '');
        hurt.classList.toggle('yk-lowhp', tone === 'yk-low');
      }
      set(killNum, 'kills', String(state.run.kills));
      set(coinNum, 'coins', String(Math.floor(state.run.coins)));

      // 时间: 关底 Boss 出来之前是倒计时, 之后显示"决战"
      const left = state.duration - state.time;
      const final = left <= 0;
      set(time, 'time', final ? t('hud.final') : fmtTime(Math.ceil(left)));
      if (last.final !== final) {
        last.final = final;
        time.classList.toggle('yk-final', final); // 不能叫 yk-boss: 那是 Boss 血条的类名, 会把这行字定位到血条后面
      }
      setW(progFill, 'prog', state.time / state.duration);
      const tk = Math.floor(state.time);
      if (last.tk !== tk) {
        last.tk = tk;
        prog.querySelectorAll('.yk-prog-mark').forEach((m) => m.classList.toggle('yk-done', state.time >= Number(m.dataset.t) && !m.classList.contains('yk-final')));
      }

      // 技能图标
      let key = '';
      for (let i = 0; i < p.skills.length; i++) key += p.skills[i].id + p.skills[i].level + ',';
      key += '|';
      for (const id in p.passives) key += id + p.passives[id] + ',';
      key += '|' + ((p.stats && p.stats.skillSlots) || 0);
      if (key !== skillsKey) {
        skillsKey = key;
        rebuildSkills(p);
      }

      // Boss 血条
      const b = state.boss && !state.boss.dead ? state.boss : null;
      if (b !== bossRef) {
        bossRef = b;
        boss.hidden = !b;
        if (b) {
          const def = ENEMY_TYPES[b.type];
          bossName.textContent = (def && def.name) || t('hud.boss');
          delete last.bossw;
          delete last.bosshp;
        }
      }
      if (b) {
        const bf = b.maxHp > 0 ? Math.max(0, b.hp) / b.maxHp : 0;
        setW(bossFill, 'bossw', bf);
        setW(bossLag, 'bossl', bf);
        set(bossHp, 'bosshp', `${Math.max(0, Math.ceil(b.hp))} / ${b.maxHp}`);
      }
    },
  };
}
