// @ts-check
/**
 * 技能系统 (SPEC 5.4)。不 import src/core; 只通过传进来的 world 交互 (SPEC 5.3)。不碰 DOM。
 *
 *   SKILLS               {[id]: SkillDef}  11 武器 + 2 融合 + 8 车辆改装被动
 *   createSkillSystem()  {init, update, rollChoices, apply, grant}
 */
import { WEAPONS } from './weapons.js';
import { FUSIONS } from './fusions.js';
import { PASSIVES, PASSIVE_SLOTS } from './passives.js';
import { t, textProps } from '../i18n/index.js';

/**
 * @typedef {object} SkillDef
 * @property {string} id
 * @property {string} name    随当前语言变 (src/i18n)
 * @property {string} glyph   图标上的字: 中文是一个汉字, 其他语言是 1~2 个字母 (随当前语言变)
 * @property {string} color
 * @property {string} element
 * @property {'weapon'|'passive'|'fusion'} kind
 * @property {number} maxLevel
 * @property {string} desc
 * @property {(level:number) => string} levelDesc
 * @property {[string, string]} [fusionOf]
 *
 * @typedef {{id:string, level:number, cd:number, data:any}} SkillInstance
 * @typedef {{id:string, kind:'weapon'|'passive'|'fusion', name:string, desc:string, glyph:string, color:string, level:number, isNew:boolean}} Choice
 */

/** 融合所需的原技能等级 (SPEC 2.3)。 */
const FUSION_MIN_LEVEL = 3;
/** 开火时没有目标, 隔多久再试 (秒)。 */
const RETRY_DELAY = 0.1;
/** 三选一的权重: 已有技能的升级比新技能略容易出现。 */
const UPGRADE_WEIGHT = 1.4;

/** @type {Record<string, any>} 有 fire/tick 的实现 (武器 + 融合) */
const IMPL = {};
/** @type {Record<string, import('./passives.js').PassiveImpl>} */
const PASSIVE_IMPL = {};
/** @type {Record<string, SkillDef>} */
const defs = {};

/** @param {number} level @param {number} max */
const clampLevel = (level, max) => Math.max(1, Math.min(max, Math.floor(level) || 1));

/**
 * 建一个技能定义。name / glyph / desc 和 levelDesc() 的文字按当前语言从 src/i18n 的表里取。
 * @param {{id:string, color:string, element:string, kind:'weapon'|'passive'|'fusion', maxLevel:number, fusionOf?:[string, string]}} base
 * @param {(level:number) => string} levelDesc
 * @returns {SkillDef}
 */
function makeDef(base, levelDesc) {
  const key = `skill.${base.id}`;
  const def = textProps({ ...base, levelDesc }, { name: `${key}.name`, glyph: `${key}.glyph`, desc: `${key}.desc` });
  return /** @type {SkillDef} */ (Object.freeze(def));
}

for (const w of [...WEAPONS, ...FUSIONS]) {
  IMPL[w.id] = w;
  const max = w.levels.length;
  const f = /** @type {any} */ (w).fusionOf;
  defs[w.id] = makeDef(
    f
      ? { id: w.id, color: w.color, element: w.element, kind: 'fusion', maxLevel: max, fusionOf: /** @type {[string, string]} */ (Object.freeze([f[0], f[1]])) }
      : { id: w.id, color: w.color, element: w.element, kind: 'weapon', maxLevel: max },
    (level) => t(`skill.${w.id}.lv${clampLevel(level, max)}`),
  );
}
for (const p of PASSIVES) {
  PASSIVE_IMPL[p.id] = p;
  defs[p.id] = makeDef(
    { id: p.id, color: p.color, element: 'physical', kind: 'passive', maxLevel: p.maxLevel },
    (level) => t(`skill.${p.id}.lv`, p.levelArgs(level)),
  );
}

/** 全部技能定义。键的顺序: 武器 (同 SPEC 2.3 的表) → 融合 → 被动。 @type {Record<string, SkillDef>} */
export const SKILLS = Object.freeze(defs);

const WEAPON_IDS = WEAPONS.map((w) => w.id);
const FUSION_IDS = FUSIONS.map((f) => f.id);
const PASSIVE_IDS = PASSIVES.map((p) => p.id);

/** @param {any} player @param {string} id @returns {SkillInstance | undefined} */
function findSkill(player, id) {
  const list = player.skills;
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return undefined;
}

/** @param {SkillDef} def @param {number} level @param {boolean} isNew @returns {Choice} */
function makeChoice(def, level, isNew) {
  return {
    id: def.id, kind: def.kind, name: def.name,
    desc: def.kind === 'fusion' && isNew
      ? t('skill.fusionCard', { a: SKILLS[def.fusionOf[0]].name, b: SKILLS[def.fusionOf[1]].name, desc: def.levelDesc(level) })
      : def.levelDesc(level),
    glyph: def.glyph, color: def.color, level, isNew,
  };
}

/**
 * @returns {{
 *   init(world:any): void,
 *   update(world:any, dt:number): void,
 *   rollChoices(world:any, n?:number): Choice[],
 *   apply(world:any, choice:Choice): boolean,
 *   grant(world:any, skillId:string): boolean,
 * }}
 */
export function createSkillSystem() {
  /** 开局时 player.stats 的快照; 被动的百分比加成以它为基数。 @type {WeakMap<object, any>} */
  const baseStats = new WeakMap();

  function baseOf(player) {
    let b = baseStats.get(player);
    if (!b) {
      b = { ...player.stats };
      baseStats.set(player, b);
    }
    return b;
  }

  /** @param {any} world @param {SkillInstance} inst */
  function removeSkill(world, inst) {
    const list = world.state.player.skills;
    const i = list.indexOf(inst);
    if (i < 0) return -1;
    const impl = IMPL[inst.id];
    if (impl && impl.onRemove) impl.onRemove(world, inst);
    list.splice(i, 1);
    return i;
  }

  /**
   * 给一个技能升 1 级 (没有就新增; 融合会吃掉两个原技能, 融合技能从 1 级开始)。不检查槽位。
   * @param {any} world @param {string} skillId
   * @returns {boolean} 是否真的改了东西
   */
  function grant(world, skillId) {
    const def = SKILLS[skillId];
    if (!def) return false;
    const player = world.state.player;
    if (!player.skills) player.skills = [];
    if (!player.passives) player.passives = {};
    const base = baseOf(player);

    if (def.kind === 'passive') {
      const lv = player.passives[skillId] || 0;
      if (lv >= def.maxLevel) return false;
      player.passives[skillId] = lv + 1;
      PASSIVE_IMPL[skillId].apply(player.stats, base, world);
      world.emit({ type: 'skill', id: skillId, level: lv + 1, fused: false });
      return true;
    }

    const impl = IMPL[skillId];
    let inst = findSkill(player, skillId);
    let fused = false;
    if (inst) {
      if (inst.level >= def.maxLevel) return false;
      inst.level++;
    } else {
      inst = { id: skillId, level: 1, cd: 0, data: {} };
      let at = -1;
      if (def.kind === 'fusion' && def.fusionOf) {
        for (const partId of def.fusionOf) {
          const part = findSkill(player, partId);
          if (!part) continue;
          const i = removeSkill(world, part);
          if (at < 0 || i < at) at = i;
          fused = true;
        }
      }
      if (at >= 0) player.skills.splice(Math.min(at, player.skills.length), 0, inst);
      else player.skills.push(inst);
    }
    if (impl.onLevel) impl.onLevel(world, inst, impl.levels[inst.level - 1]);
    world.emit({ type: 'skill', id: skillId, level: inst.level, fused });
    return true;
  }

  return {
    init(world) {
      const player = world.state.player;
      if (!player.skills) player.skills = [];
      if (!player.passives) player.passives = {};
      baseOf(player);
      const start = player.stats.startSkills || [];
      for (let i = 0; i < start.length; i++) {
        if (!findSkill(player, start[i])) grant(world, start[i]);
      }
    },

    update(world, dt) {
      const player = world.state.player;
      const skills = player.skills;
      const cdMul = Math.max(0.1, player.stats.cooldownMul || 1);
      for (let i = 0; i < skills.length; i++) {
        const inst = skills[i];
        const impl = IMPL[inst.id];
        if (!impl) continue;
        const p = impl.levels[Math.min(inst.level, impl.levels.length) - 1];
        if (impl.tick) impl.tick(world, inst, p, dt);
        inst.cd -= dt;
        if (inst.cd > 0) continue;
        if (impl.fire(world, inst, p)) {
          const period = Math.max(dt, p.cd * cdMul);
          // 带上这一步多走的零头, 长期频率才准
          inst.cd = inst.cd > -dt ? inst.cd + period : period;
        } else {
          inst.cd = RETRY_DELAY; // 没目标: 稍后再试 (不必每步都做一次范围查询)
        }
      }
    },

    rollChoices(world, n = 3) {
      const player = world.state.player;
      const skills = player.skills || [];
      const passives = player.passives || {};
      const slots = player.stats.skillSlots ?? 5;
      /** @type {Choice[]} */
      const out = [];
      if (!(n > 0)) return out;

      // 1. 融合可用时优先出现
      for (const id of FUSION_IDS) {
        if (out.length >= n) return out;
        const def = SKILLS[id];
        if (findSkill(player, id)) continue;
        const a = findSkill(player, def.fusionOf[0]);
        const b = findSkill(player, def.fusionOf[1]);
        if (a && b && a.level >= FUSION_MIN_LEVEL && b.level >= FUSION_MIN_LEVEL) {
          out.push(makeChoice(def, 1, true)); // 融合即 1 级 (SPEC 7 M4)
        }
      }

      // 2. 其余候选, 顺序固定 (SKILLS 的顺序), 保证同样的 rng 序列得到同样的结果
      /** @type {Choice[]} */
      const pool = [];
      /** @type {number[]} */
      const weights = [];
      const weaponFull = skills.length >= slots;
      for (const id of WEAPON_IDS) {
        const def = SKILLS[id];
        const inst = findSkill(player, id);
        if (inst) {
          if (inst.level >= def.maxLevel) continue;
          pool.push(makeChoice(def, inst.level + 1, false));
          weights.push(UPGRADE_WEIGHT);
        } else if (!weaponFull) {
          pool.push(makeChoice(def, 1, true));
          weights.push(IMPL[id].weight || 1);
        }
      }
      for (const id of FUSION_IDS) {
        const def = SKILLS[id];
        const inst = findSkill(player, id);
        if (!inst || inst.level >= def.maxLevel) continue;
        pool.push(makeChoice(def, inst.level + 1, false));
        weights.push(UPGRADE_WEIGHT);
      }
      let passiveCount = 0;
      for (const id of PASSIVE_IDS) if (passives[id] > 0) passiveCount++;
      const passiveFull = passiveCount >= PASSIVE_SLOTS;
      for (const id of PASSIVE_IDS) {
        const def = SKILLS[id];
        const lv = passives[id] || 0;
        if (lv >= def.maxLevel) continue;
        if (lv === 0 && passiveFull) continue;
        pool.push(makeChoice(def, lv + 1, lv === 0));
        weights.push(lv > 0 ? UPGRADE_WEIGHT : 1);
      }

      // 3. 按权重不放回抽取
      while (out.length < n && pool.length > 0) {
        let total = 0;
        for (let i = 0; i < weights.length; i++) total += weights[i];
        let r = world.rng() * total;
        let pick = pool.length - 1;
        for (let i = 0; i < weights.length; i++) {
          r -= weights[i];
          if (r < 0) {
            pick = i;
            break;
          }
        }
        out.push(pool[pick]);
        pool.splice(pick, 1);
        weights.splice(pick, 1);
      }
      return out;
    },

    apply(world, choice) {
      if (!choice) return false;
      return grant(world, choice.id);
    },

    grant,
  };
}
