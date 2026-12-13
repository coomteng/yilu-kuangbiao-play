// 暂停界面和结算界面。
import { h, fmtTime, skillIcon } from './dom.js';

export function createPause(ui, { onResume, onQuit }) {
  const root = h('div', 'yk-overlay yk-pause');
  root.hidden = true;
  root.dataset.testid = 'pause-menu';
  const panel = h('div', 'yk-panel');
  panel.appendChild(h('div', 'yk-panel-title', '暂停'));
  const sub = h('div', 'yk-panel-sub');
  panel.appendChild(sub);
  const resume = h('button', 'yk-btn', '继续');
  resume.type = 'button';
  resume.dataset.testid = 'resume';
  resume.addEventListener('click', () => onResume());
  const quit = h('button', 'yk-btn yk-ghost', '撤退并结算');
  quit.type = 'button';
  quit.dataset.testid = 'quit';
  quit.addEventListener('click', () => onQuit());
  panel.appendChild(resume);
  panel.appendChild(quit);
  root.appendChild(panel);
  ui.appendChild(root);
  return {
    el: root,
    get visible() {
      return !root.hidden;
    },
    show(text) {
      sub.textContent = text || '';
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
    },
  };
}

export function createResult(ui, { SKILLS, onBack, onRetry }) {
  const root = h('div', 'yk-overlay yk-result');
  root.hidden = true;
  root.dataset.testid = 'result';
  const panel = h('div', 'yk-panel');
  const title = h('div', 'yk-panel-title');
  title.dataset.testid = 'result-title';
  const sub = h('div', 'yk-panel-sub');
  panel.appendChild(title);
  panel.appendChild(sub);

  const stats = h('div', 'yk-stats');
  const stat = (label, id) => {
    const box = h('div', 'yk-stat');
    box.appendChild(h('div', 'yk-stat-k', label));
    const v = h('div', 'yk-stat-v');
    v.dataset.testid = id;
    box.appendChild(v);
    stats.appendChild(box);
    return v;
  };
  const kills = stat('击杀', 'result-kills');
  const time = stat('用时', 'result-time');
  const level = stat('战车等级', 'result-level');
  const bosses = stat('击败首领', 'result-bosses');
  panel.appendChild(stats);

  const gain = h('div', 'yk-gain');
  gain.appendChild(h('div', 'yk-gain-k', '获得金币'));
  const gainV = h('div', 'yk-gain-v');
  gainV.appendChild(h('span', 'yk-coin'));
  const gainNum = h('span', '', '0');
  gainNum.dataset.testid = 'result-coins';
  gainV.appendChild(gainNum);
  gain.appendChild(gainV);
  const gainD = h('div', 'yk-gain-d');
  gain.appendChild(gainD);
  panel.appendChild(gain);

  const unlock = h('div', 'yk-unlock');
  unlock.hidden = true;
  panel.appendChild(unlock);

  const build = h('div', 'yk-build');
  panel.appendChild(build);

  const back = h('button', 'yk-btn', '回车库');
  back.type = 'button';
  back.dataset.testid = 'back-to-garage';
  back.addEventListener('click', () => onBack());
  const retry = h('button', 'yk-btn yk-ghost', '再来一局');
  retry.type = 'button';
  retry.dataset.testid = 'retry';
  retry.addEventListener('click', () => onRetry());
  panel.appendChild(back);
  panel.appendChild(retry);
  root.appendChild(panel);
  ui.appendChild(root);

  return {
    el: root,
    get visible() {
      return !root.hidden;
    },
    /**
     * @param {object} r
     * @param {boolean} r.won   @param {boolean} [r.quit] 主动撤退
     * @param {{id: number, name: string}} r.stage
     * @param {string} [r.difficultyName] 难度名 (普通档不传)
     * @param {number} r.kills  @param {number} r.time  @param {number} r.level  @param {number} r.bosses
     * @param {number} r.coinsGained 实际入账   @param {number} r.runCoins 战斗中捡到的   @param {number} r.bonus 通关奖励
     * @param {number} r.totalCoins 入账后的存款   @param {number|null} r.unlockedStage
     * @param {any} r.player
     */
    show(r) {
      root.classList.toggle('yk-won', !!r.won);
      root.classList.toggle('yk-lost', !r.won);
      title.textContent = r.won ? '胜利' : r.quit ? '撤退' : '失败';
      const where = `第 ${r.stage.id} 关 · ${r.stage.name}${r.difficultyName ? ' · ' + r.difficultyName : ''}`;
      sub.textContent = r.won ? `${where} · 通关` : r.quit ? `${where} · 中途撤离` : `${where} · 战车被毁`;
      kills.textContent = String(r.kills);
      time.textContent = fmtTime(r.time);
      level.textContent = String(r.level);
      bosses.textContent = String(r.bosses);
      gainNum.textContent = '+' + r.coinsGained;
      gainD.textContent = (r.won ? `战斗 ${r.runCoins} + 通关奖励 ${r.bonus}` : `战斗 ${r.runCoins}`) + ` · 存款 ${r.totalCoins}`;
      unlock.hidden = !r.unlockedStage;
      if (r.unlockedStage) unlock.textContent = `解锁第 ${r.unlockedStage} 关`;
      build.textContent = '';
      if (r.player) {
        for (const s of r.player.skills || []) {
          const def = SKILLS[s.id];
          if (def) build.appendChild(skillIcon(def, { level: s.level, maxLevel: def.maxLevel }));
        }
        for (const id of Object.keys(r.player.passives || {})) {
          const def = SKILLS[id];
          if (def && r.player.passives[id] > 0) build.appendChild(skillIcon(def, { level: r.player.passives[id], maxLevel: def.maxLevel, small: true }));
        }
      }
      root.hidden = false;
      root.classList.remove('yk-in');
      void root.offsetWidth;
      root.classList.add('yk-in');
    },
    hide() {
      root.hidden = true;
    },
  };
}
