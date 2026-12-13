// @ts-check
/**
 * 多语言 (SPEC M16)。不碰 DOM, 能在 Node 里跑。core / skills / meta / ui 都可以 import 它; 它不 import 任何别的模块。
 *
 *   t(key, params)   当前语言的文字; 文字里的 {name} 用 params.name 替换 (数字按当前语言的小数点写法)
 *   getLang() / setLang(id) / onLangChange(fn)
 *   pickLang({query, saved, languages})   决定用哪种语言: 链接参数 > 上次选的 > 浏览器语言 > 英文
 *   textProps(obj, {name: 'stage.1.name'})   给数据定义加上"按当前语言取值"的文字字段
 *
 * 在 Node 里 (测试、调数值的脚本) 没人调 setLang, 语言是中文, 与加多语言之前逐字相同。
 * 模拟逻辑不读文字, 所以换语言不影响战斗结果 (tests/i18n 有检查)。
 */
import zh from './zh.js';
import en from './en.js';
import de from './de.js';
import fr from './fr.js';
import it from './it.js';

/** @typedef {{id: string, name: string, short: string, htmlLang: string}} LangDef */

/** 界面上的顺序。name 是这种语言对自己的称呼 (不翻译); short 写在车库的语言按钮上。 @type {ReadonlyArray<Readonly<LangDef>>} */
export const LANGS = Object.freeze([
  Object.freeze({ id: 'zh', name: '中文', short: '中', htmlLang: 'zh-CN' }),
  Object.freeze({ id: 'en', name: 'English', short: 'EN', htmlLang: 'en' }),
  Object.freeze({ id: 'de', name: 'Deutsch', short: 'DE', htmlLang: 'de' }),
  Object.freeze({ id: 'fr', name: 'Français', short: 'FR', htmlLang: 'fr' }),
  Object.freeze({ id: 'it', name: 'Italiano', short: 'IT', htmlLang: 'it' }),
]);

/** 基准语言: 其他表缺键时退回它 (不该发生, tests/i18n 保证各表的键相同)。 */
export const BASE_LANG = 'zh';
/** 浏览器语言一个都不认识时用的语言。 */
export const FALLBACK_LANG = 'en';

/** @type {Record<string, Record<string, string>>} */
export const TABLES = { zh, en, de, fr, it };

let current = BASE_LANG;
let table = TABLES[current];
/** @type {Set<(lang: string) => void>} */
const listeners = new Set();

export const getLang = () => current;
export const isLang = (/** @type {unknown} */ id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(TABLES, id);

/**
 * @param {string} id 不认识的 id 不生效
 * @returns {boolean} 语言是否变了
 */
export function setLang(id) {
  if (!isLang(id) || id === current) return false;
  current = id;
  table = TABLES[id];
  for (const fn of [...listeners]) {
    try { fn(id); } catch { /* 监听者的错误不影响切换 */ }
  }
  return true;
}

/** @param {(lang: string) => void} fn @returns {() => void} 取消监听 */
export function onLangChange(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 数字 → 文字, 小数点按当前语言 (德 / 法 / 意是逗号)。 @param {number|string} n */
export function fmtNum(n) {
  const s = String(n);
  const dec = table['num.decimal'] || '.';
  return dec === '.' ? s : s.replace('.', dec);
}

/**
 * @param {string} key
 * @param {Record<string, string|number>} [params]
 * @returns {string} 没有这个键时返回键本身 (一眼能看出漏了)
 */
export function t(key, params) {
  let s = table[key];
  if (s === undefined) s = TABLES[BASE_LANG][key];
  if (s === undefined) return key;
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, name) => {
    const v = params[name];
    return v === undefined ? m : typeof v === 'number' ? fmtNum(v) : String(v);
  });
}

/** @param {string} key */
export const hasText = (key) => table[key] !== undefined || TABLES[BASE_LANG][key] !== undefined;

/**
 * 浏览器的语言标记 (例如 "de-CH", "zh-Hans-CN") → 我们的语言 id; 不认识返回 null。
 * @param {unknown} tag @returns {string|null}
 */
export function matchLang(tag) {
  if (typeof tag !== 'string' || !tag) return null;
  const low = tag.trim().toLowerCase();
  if (isLang(low)) return low;
  const primary = low.split(/[-_]/)[0];
  return isLang(primary) ? primary : null;
}

/**
 * 决定用哪种语言。
 * @param {{query?: string|null, saved?: string|null, languages?: ReadonlyArray<string>|null}} [src]
 *   query: 链接里的 ?lang=; saved: 上次选的; languages: navigator.languages
 * @returns {string}
 */
export function pickLang({ query, saved, languages } = {}) {
  const q = matchLang(query);
  if (q) return q;
  const s = matchLang(saved);
  if (s) return s;
  for (const tag of languages || []) {
    const m = matchLang(tag);
    if (m) return m;
  }
  return isLang(FALLBACK_LANG) ? FALLBACK_LANG : BASE_LANG;
}

/**
 * 给一个数据定义加上文字字段: 每次读都按当前语言查表, 所以切换语言后不用重建数据。
 * @template T @param {T} obj @param {Record<string, string>} keys 字段名 → 表里的键 @returns {T}
 */
export function textProps(obj, keys) {
  for (const prop of Object.keys(keys)) {
    const key = keys[prop];
    Object.defineProperty(obj, prop, { enumerable: true, configurable: false, get: () => t(key) });
  }
  return obj;
}
