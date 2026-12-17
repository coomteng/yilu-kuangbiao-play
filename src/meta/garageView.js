// @ts-check
/**
 * garageView — 车库界面 (也是游戏主界面)。DOM + 一个预览 <canvas>。
 * 契约见 SPEC.md 5.1: mountGarage(rootEl, meta, {stages, onStart}) → {destroy(), refresh()}。
 *
 * 界面只建一次, 之后都是原地改文字/属性 (长按连续升级时按钮不会被重建)。
 * 所有反馈 (卡片闪光、金币飘字、进阶演出) 都由"状态前后对比"触发, 所以外部直接调
 * meta.upgradePart() / meta.addCoins() 之后 refresh() 也会有同样的反馈。
 */
import { PARTS, TIERS } from './index.js';
import { drawCar } from './carArt.js';
import { t, fmtNum } from '../i18n/index.js';

const STYLE_ID = 'gar-style';

const CSS = `
.gar-root{--gar-bg:#111316;--gar-panel:#1c2026;--gar-panel2:#262b33;--gar-line:#363d47;--gar-txt:#ece5d3;--gar-dim:#8f96a0;
  --gar-rust:#e0612a;--gar-haz:#f2c230;--gar-good:#8be04a;--gar-bad:#ff6a5a;
  position:relative;box-sizing:border-box;width:100%;height:100%;overflow:hidden;display:flex;flex-direction:column;
  background:radial-gradient(130% 55% at 50% 0%,#33241a 0%,#16181c 55%,#111316 100%);color:var(--gar-txt);
  font-family:"Noto Sans CJK SC","Noto Sans SC","PingFang SC","Microsoft YaHei","Hiragino Sans GB",system-ui,sans-serif;
  font-size:14px;line-height:1.35;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;
  -webkit-touch-callout:none;-webkit-text-size-adjust:100%;text-align:left}
.gar-root *{box-sizing:border-box}
.gar-scroll{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
:where(.gar-root) button{font:inherit;color:inherit;border:0;background:none;padding:0;margin:0;cursor:pointer;touch-action:manipulation;-webkit-appearance:none;appearance:none}
:where(.gar-root) button:disabled{cursor:default}
.gar-col{max-width:480px;margin:0 auto;padding:0 10px}
.gar-head{flex:none;position:relative;z-index:6;padding-bottom:7px;box-shadow:0 8px 12px -6px rgba(0,0,0,.7)}
.gar-main{display:flex;flex-direction:column}
.gar-main>*{order:1}
.gar-main>.gar-h,.gar-main>.gar-parts{order:3}
.gar-main>.gar-tier{order:4}
.gar-main>.gar-foot{order:5}
.gar-main.gar-ready>.gar-tier{order:2}
.gar-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 2px 8px}
.gar-title{font-size:27px;font-weight:900;font-style:italic;letter-spacing:3px;line-height:1.05;white-space:nowrap;
  background:linear-gradient(180deg,#ffe98a 0%,#f6a531 48%,#c9481b 100%);-webkit-background-clip:text;background-clip:text;
  -webkit-text-fill-color:transparent;color:#f6a531;filter:drop-shadow(0 2px 0 #000) drop-shadow(0 0 10px rgba(224,97,42,.35))}
.gar-subtitle{font-size:10.5px;letter-spacing:4px;color:var(--gar-dim);margin-top:3px;white-space:nowrap}
.gar-coins{position:relative;display:flex;align-items:center;gap:6px;padding:5px 13px 5px 6px;border-radius:999px;
  background:#0b0c0e;border:1px solid #5a4a1e;box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}
.gar-coin{display:inline-block;flex:none;width:18px;height:18px;border-radius:50%;
  background:radial-gradient(circle at 35% 30%,#fff3b0 0%,#f7c531 45%,#b97a10 100%);box-shadow:inset 0 0 0 2px rgba(120,70,0,.55),0 0 0 1px #2a1c00}
.gar-coin-s{width:11px;height:11px;box-shadow:inset 0 0 0 1.5px rgba(120,70,0,.55);vertical-align:-1px;margin-right:3px}
.gar-coins-label{font-size:11px;color:var(--gar-dim)}
.gar-coins-num{font-size:18px;font-weight:800;color:#ffd866;font-variant-numeric:tabular-nums;min-width:28px;text-align:right;display:inline-block;transform-origin:right center}
.gar-float{position:absolute;right:10px;top:100%;font-size:14px;font-weight:800;pointer-events:none;white-space:nowrap;
  text-shadow:0 1px 0 #000;animation:gar-float .9s ease-out forwards;z-index:9}
.gar-float-minus{color:var(--gar-bad)}
.gar-float-plus{color:var(--gar-good)}
@keyframes gar-float{0%{transform:translateY(-6px);opacity:0}15%{opacity:1}100%{transform:translateY(22px);opacity:0}}
@keyframes gar-pop{0%{transform:scale(1.55);color:#fff}100%{transform:scale(1)}}
.gar-pop{animation:gar-pop .32s ease-out}

.gar-stage{position:relative;border:1px solid var(--gar-line);border-radius:12px;overflow:hidden;background:#15181d}
.gar-stage::before{content:"";position:absolute;left:0;right:0;top:0;height:5px;z-index:2;
  background:repeating-linear-gradient(-45deg,var(--gar-haz) 0 9px,#17181a 9px 18px)}
.gar-canvas{display:block;width:100%;height:204px}
.gar-tierbadge{position:absolute;left:10px;top:13px;z-index:3;display:flex;align-items:center;gap:7px}
.gar-tiertag{font-size:13px;font-weight:900;font-style:italic;color:#17130a;background:var(--gar-haz);padding:1px 8px 1px 6px;border-radius:4px;
  box-shadow:0 2px 0 #7a5d0c}
.gar-tiername{font-size:21px;font-weight:900;letter-spacing:1px;text-shadow:0 2px 0 #000,0 0 8px rgba(0,0,0,.8)}
.gar-tierdesc{padding:6px 10px 7px;font-size:11.5px;color:#bdb6a6;background:#191c21;border-top:1px solid var(--gar-line);min-height:28px}
.gar-white{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:4}
.gar-white.gar-go{animation:gar-white 1.1s ease-out}
@keyframes gar-white{0%{opacity:0}28%{opacity:.95}40%{opacity:.8}100%{opacity:0}}
.gar-banner{position:absolute;left:0;right:0;bottom:0;z-index:5;text-align:center;pointer-events:none;opacity:0;
  padding:5px 8px 7px;background:rgba(12,9,4,.93);border-top:2px solid var(--gar-haz);transform-origin:50% 100%}
.gar-banner.gar-go{animation:gar-banner 3s ease-out}
@keyframes gar-banner{0%{opacity:0;transform:translateY(100%)}10%{opacity:0;transform:translateY(100%)}
  20%{opacity:1;transform:translateY(0) scale(1.06)}26%{transform:translateY(0) scale(1)}85%{opacity:1;transform:translateY(0)}100%{opacity:0;transform:translateY(0)}}
.gar-banner-k{display:inline-block;font-size:11.5px;letter-spacing:5px;color:#17130a;background:var(--gar-haz);font-weight:900;padding:0 3px 0 8px;border-radius:3px;vertical-align:5px;margin-right:8px}
.gar-banner-n{display:inline-block;font-size:27px;font-weight:900;font-style:italic;letter-spacing:4px;color:#fff;text-shadow:0 0 14px var(--gar-rust),0 2px 0 #000;line-height:1.2}
.gar-banner-p{font-size:12.5px;color:#ffe9b0}

.gar-perks{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-top:8px}
.gar-perk{padding:4px 1px 5px;border-radius:6px;background:var(--gar-panel);border:1px solid var(--gar-line);text-align:center;
  font-size:11px;color:#5f666f;white-space:nowrap;overflow:hidden}
.gar-perk b{display:block;font-size:10px;font-style:italic;font-weight:900;letter-spacing:1px}
.gar-perk.gar-on{color:var(--gar-txt);border-color:#8a5a22;background:linear-gradient(180deg,#3a2a17,#231d18)}
.gar-perk.gar-on b{color:var(--gar-haz)}
.gar-perk.gar-upnext{border-style:dashed;border-color:#6d5a2a;color:#a3986f}

.gar-stats{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-top:6px}
.gar-stat{padding:3px 1px 2px;border-radius:6px;background:var(--gar-panel);text-align:center;overflow:hidden}
.gar-stat-l{font-size:10px;color:var(--gar-dim);white-space:nowrap;line-height:1.25}
.gar-stat-v{font-size:14.5px;line-height:1.25;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;transition:color .5s}
.gar-stat.gar-up .gar-stat-v{color:var(--gar-good);transition:none}
.gar-stat.gar-up{animation:gar-statup .5s ease-out}
@keyframes gar-statup{0%{background:#3f5a26}100%{background:var(--gar-panel)}}

.gar-h{display:flex;align-items:baseline;justify-content:space-between;margin:10px 2px 6px;font-size:13px;font-weight:800;letter-spacing:2px;color:#d9cfb6}
.gar-h small{font-size:11px;font-weight:400;letter-spacing:0;color:var(--gar-dim)}
.gar-h::before{content:"";display:inline-block;width:4px;height:13px;background:var(--gar-rust);margin-right:7px;transform:skewX(-14deg);flex:none;align-self:center}
.gar-h span{flex:1}

.gar-tier{display:grid;grid-template-columns:1fr 98px;gap:10px;align-items:stretch;margin-top:8px;padding:10px;border-radius:10px;
  background:linear-gradient(135deg,#33261a 0%,#1d2026 70%);border:1px solid #6a4a22}
.gar-tier-k{font-size:11px;color:var(--gar-dim);letter-spacing:2px}
.gar-tier-n{font-size:17px;font-weight:900;color:var(--gar-haz);margin:1px 0 2px}
.gar-tier-n i{font-style:italic;margin-right:6px}
.gar-tier-p{font-size:12px;color:var(--gar-txt)}
.gar-tier-d{font-size:11px;color:var(--gar-dim);margin-top:1px}
.gar-req{display:flex;align-items:center;gap:4px;margin-top:7px;flex-wrap:wrap}
.gar-reqchip{width:21px;height:21px;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;
  background:#15171b;color:#59606a;border:1px solid #333a43}
.gar-reqchip.gar-on{color:#15171b;border-color:rgba(0,0,0,.4)}
.gar-reqtxt{font-size:11.5px;color:var(--gar-dim);margin-left:3px}
.gar-reason{font-size:11.5px;margin-top:5px;color:var(--gar-bad)}
.gar-reason.gar-ok{color:var(--gar-good)}
.gar-tierbtn{position:relative;border-radius:10px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:76px;
  background:linear-gradient(180deg,#ffe27a,#f2a72c 55%,#d6601f);color:#1d1305 !important;border-bottom:4px solid #7c3610 !important;
  box-shadow:0 0 0 1px #1a1206,0 0 16px rgba(242,194,48,.45);animation:gar-glow 1.3s ease-in-out infinite}
.gar-tierbtn:active{transform:translateY(2px);border-bottom-width:2px !important}
.gar-tierbtn-t{font-size:21px;font-weight:900;letter-spacing:5px;margin-right:-5px}
.gar-tierbtn-c{font-size:12.5px;font-weight:800}
.gar-tierbtn:disabled{background:#2c3138;color:#737a84 !important;border-bottom-color:#1e2227 !important;box-shadow:0 0 0 1px #1a1c20;animation:none;transform:none}
.gar-tierbtn:disabled .gar-coin{filter:grayscale(1) brightness(.7)}
@keyframes gar-glow{0%,100%{box-shadow:0 0 0 1px #1a1206,0 0 8px rgba(242,194,48,.3)}50%{box-shadow:0 0 0 1px #1a1206,0 0 22px rgba(242,194,48,.85)}}

.gar-parts{display:grid;gap:6px}
.gar-part{position:relative;display:grid;grid-template-columns:42px minmax(0,1fr) 86px;gap:9px;align-items:center;padding:8px 8px 8px 9px;
  border-radius:10px;background:var(--gar-panel);border:1px solid var(--gar-line);overflow:hidden}
.gar-part::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--gar-pc,#888)}
.gar-part::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:0;
  background:linear-gradient(100deg,transparent 0%,rgba(255,232,150,.75) 50%,transparent 100%);transform:translateX(-100%)}
.gar-part.gar-flash{animation:gar-cardpop .38s ease-out}
.gar-part.gar-flash::after{animation:gar-sweep .45s ease-out}
.gar-part.gar-deny{animation:gar-shake .3s linear}
@keyframes gar-cardpop{0%{transform:scale(1.025);border-color:var(--gar-haz);background:#3a3220}100%{transform:scale(1)}}
@keyframes gar-sweep{0%{opacity:1;transform:translateX(-100%)}100%{opacity:0;transform:translateX(100%)}}
@keyframes gar-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
.gar-icon{width:42px;height:42px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:23px;font-weight:900;color:#15171b;
  background:var(--gar-pc,#888);box-shadow:inset 0 -5px 0 rgba(0,0,0,.22),inset 0 2px 0 rgba(255,255,255,.35),0 0 0 1px #0c0d0f;line-height:1}
.gar-pmid{min-width:0}
.gar-prow{display:flex;align-items:baseline;gap:7px;white-space:nowrap}
.gar-pname{font-size:14.5px;font-weight:800}
.gar-plv{font-size:12.5px;font-weight:800;color:var(--gar-haz);font-variant-numeric:tabular-nums;display:inline-block;transform-origin:left center}
.gar-pips{display:flex;gap:2px;margin:3px 0 3px;max-width:150px}
.gar-pip{flex:1;height:4px;border-radius:1px;background:#0b0c0e;box-shadow:inset 0 0 0 1px #4a525d}
.gar-pip.gar-on{background:var(--gar-pc,#888);box-shadow:none}
.gar-cur{font-size:11.5px;color:var(--gar-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gar-next{font-size:11.5px;color:var(--gar-good);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gar-next.gar-capped{color:#b9a05a}
.gar-upbtn{height:54px;border-radius:9px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;
  background:linear-gradient(180deg,#ffb84a,#e0612a);color:#1d1305 !important;border-bottom:3px solid #86350f !important;box-shadow:0 0 0 1px #1a1206}
.gar-upbtn:active{transform:translateY(2px);border-bottom-width:1px !important}
.gar-upbtn-t{font-size:15.5px;font-weight:900;letter-spacing:3px;margin-right:-3px}
.gar-upbtn-c{font-size:12.5px;font-weight:800;font-variant-numeric:tabular-nums}
.gar-upbtn:disabled{background:#2a2e35;color:#7a818b !important;border-bottom-color:#1c1f24 !important;box-shadow:0 0 0 1px #17191c;transform:none}
.gar-upbtn.gar-poor:disabled .gar-upbtn-c{color:var(--gar-bad)}
.gar-upbtn:disabled .gar-coin{filter:grayscale(.6) brightness(.8)}

.gar-foot{margin:12px 0 10px;font-size:11px;color:#6f7680;text-align:center}
.gar-reset{text-decoration:underline;color:#6f7680 !important;margin-left:10px;font-size:11px !important}
.gar-reset.gar-arm{color:var(--gar-bad) !important}
.gar-credits{margin-top:6px;font-size:10px;line-height:1.35;color:#5d646e}

.gar-dock{position:relative;flex:none;z-index:8;padding:8px 0 calc(10px + env(safe-area-inset-bottom,0px));
  background:#0c0d10;border-top:1px solid #3a3020;box-shadow:0 -8px 14px rgba(0,0,0,.55)}
.gar-diff{display:grid;grid-template-columns:auto repeat(3,minmax(0,1fr));gap:5px;align-items:center;margin-bottom:5px}
.gar-diff-l{font-size:11.5px;color:var(--gar-dim);padding:0 4px 0 2px}
.gar-diffbtn{height:28px;border-radius:8px;background:var(--gar-panel) !important;border:1px solid var(--gar-line) !important;font-size:13px;font-weight:800;text-align:center;min-width:0}
.gar-diffbtn.gar-sel{border-color:var(--gar-haz) !important;background:linear-gradient(180deg,#4a3a14,#2a2416) !important;color:var(--gar-haz);box-shadow:0 0 10px rgba(242,194,48,.3)}
.gar-diffdesc{font-size:11px;color:var(--gar-dim);text-align:center;margin:0 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:15px}
.gar-stages{display:grid;gap:5px}
.gar-stagebtn{padding:4px 2px 5px;border-radius:8px;background:var(--gar-panel) !important;border:1px solid var(--gar-line) !important;text-align:center;overflow:hidden;min-width:0}
.gar-stagebtn b{display:block;font-size:10.5px;font-weight:400;color:var(--gar-dim)}
.gar-stagebtn span{display:block;font-size:12.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gar-stagebtn.gar-sel{border-color:var(--gar-haz) !important;background:linear-gradient(180deg,#4a3a14,#2a2416) !important;box-shadow:0 0 10px rgba(242,194,48,.3)}
.gar-stagebtn.gar-sel b{color:var(--gar-haz)}
.gar-stagebtn:disabled{opacity:.42}
.gar-stagedesc{font-size:11.5px;color:var(--gar-dim);text-align:center;margin:5px 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:16px}
.gar-start{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:60px;border-radius:12px;overflow:hidden;
  background:linear-gradient(180deg,#ffc04a 0%,#ee7a26 55%,#c8491a 100%);color:#1d1305 !important;border-bottom:5px solid #7a300d !important;
  box-shadow:0 0 0 2px #17110a,0 6px 18px rgba(224,97,42,.35)}
.gar-start::before,.gar-start::after{content:"";position:absolute;top:0;bottom:0;width:30px;
  background:repeating-linear-gradient(-45deg,#1b1408 0 7px,rgba(0,0,0,0) 7px 14px);opacity:.75}
.gar-start::before{left:0}
.gar-start::after{right:0}
.gar-start:active{transform:translateY(3px);border-bottom-width:2px !important}
.gar-start-t{font-size:27px;font-weight:900;font-style:italic;letter-spacing:14px;margin-right:-14px;line-height:1.1;text-shadow:0 1px 0 rgba(255,255,255,.4)}
.gar-start-s{font-size:11.5px;font-weight:700;opacity:.85}
@media (max-width:400px){.gar-part{grid-template-columns:36px minmax(0,1fr) 72px;gap:7px;padding:8px 7px 8px 9px}
  .gar-icon{width:36px;height:36px;font-size:20px}.gar-cur,.gar-next{font-size:11px;letter-spacing:-.2px}.gar-upbtn-t{font-size:14.5px}.gar-upbtn-c{font-size:12px}}
.gar-root:not(:lang(zh)){font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue","Noto Sans",Arial,sans-serif}
.gar-icon.gar-g2{font-size:17px;letter-spacing:-.5px}
.gar-reqchip.gar-g2{font-size:10px;letter-spacing:-.5px}
/* 非中文 (SPEC M16): 字比中文长得多 — 去掉大字间距; 原来"一行, 超出省略"的地方改成可以折行; 窄格子里的字缩小。中文不受影响。 */
:root:not(:lang(zh)) .gar-title{font-size:22px;letter-spacing:.5px}
:root:not(:lang(zh)) .gar-subtitle{letter-spacing:1.5px}
:root:not(:lang(zh)) .gar-coins-label{display:none}
:root:not(:lang(zh)) .gar-tiername{font-size:17px;letter-spacing:0}
:root:not(:lang(zh)) .gar-banner-k{letter-spacing:1px;padding:0 6px}
:root:not(:lang(zh)) .gar-banner-n{font-size:19px;letter-spacing:.5px}
:root:not(:lang(zh)) .gar-banner-p{font-size:11.5px;line-height:1.25}
:root:not(:lang(zh)) .gar-perk{white-space:normal;font-size:9.5px;line-height:1.15;padding:4px 2px 5px}
:root:not(:lang(zh)) .gar-stat-l{font-size:9px}
:root:not(:lang(zh)) .gar-h{letter-spacing:.5px}
:root:not(:lang(zh)) .gar-tier-k{letter-spacing:.5px}
:root:not(:lang(zh)) .gar-tierbtn-t{font-size:15px;letter-spacing:0;margin-right:0}
:root:not(:lang(zh)) .gar-tierbtn-c{font-size:11.5px}
:root:not(:lang(zh)) .gar-part{grid-template-columns:42px minmax(0,1fr) 90px}
:root:not(:lang(zh)) .gar-prow{white-space:normal;flex-wrap:wrap;gap:0 7px}
:root:not(:lang(zh)) .gar-pname{font-size:13.5px}
:root:not(:lang(zh)) .gar-cur,:root:not(:lang(zh)) .gar-next{white-space:normal;overflow:visible;text-overflow:clip;font-size:11px;line-height:1.25;letter-spacing:0}
:root:not(:lang(zh)) .gar-upbtn{height:auto;min-height:54px;padding:4px 2px !important}
:root:not(:lang(zh)) .gar-upbtn-t{font-size:13px;letter-spacing:0;margin-right:0}
:root:not(:lang(zh)) .gar-upbtn-c{font-size:11px;line-height:1.1;text-align:center}
:root:not(:lang(zh)) .gar-diffdesc{white-space:normal;overflow:visible;text-overflow:clip;font-size:10.5px;line-height:1.25}
:root:not(:lang(zh)) .gar-stagebtn b{font-size:9.5px}
:root:not(:lang(zh)) .gar-stagebtn span{white-space:normal;overflow:visible;text-overflow:clip;font-size:10px;line-height:1.15;min-height:23px}
:root:not(:lang(zh)) .gar-stagedesc{white-space:normal;overflow:visible;text-overflow:clip;font-size:11px;line-height:1.25}
:root:not(:lang(zh)) .gar-start-t{letter-spacing:6px;margin-right:-6px}
.gar-lang{position:relative;flex:none;margin-left:auto}
.gar-langbtn{height:28px;min-width:38px;padding:0 7px !important;border-radius:8px;background:#0b0c0e !important;border:1px solid var(--gar-line) !important;
  font-size:11.5px;font-weight:800;letter-spacing:.5px;color:var(--gar-dim) !important}
.gar-langmenu{position:absolute;right:0;top:calc(100% + 5px);z-index:20;min-width:124px;padding:4px;border-radius:10px;background:var(--gar-panel2);
  border:1px solid var(--gar-line);box-shadow:0 10px 24px rgba(0,0,0,.7)}
.gar-langmenu[hidden]{display:none}
.gar-langopt{display:block;width:100%;padding:8px 10px !important;border-radius:7px;text-align:left;font-size:14px;font-weight:700;white-space:nowrap}
.gar-langopt.gar-sel{background:#3a3016 !important;color:var(--gar-haz) !important}
@media (max-height:780px){.gar-canvas{height:164px}.gar-tierdesc{display:none}.gar-top{padding:7px 2px 6px}.gar-title{font-size:23px}.gar-subtitle{display:none}
  .gar-stagedesc{display:none}.gar-stages{margin-bottom:7px}.gar-start{height:54px}.gar-diffdesc{display:none}.gar-diff{margin-bottom:6px}}
@media (max-height:560px){.gar-root{display:block;overflow-y:auto}.gar-scroll{overflow:visible}.gar-head{box-shadow:none}.gar-dock{position:sticky;bottom:0}}
`;

/**
 * 标签文字在 src/i18n 的 stat.<key> 里。
 * @typedef {{key: string, fmt: (v: number) => string, lowerBetter?: boolean}} StatDef
 */

const trim1 = (/** @type {number} */ v) => String(Math.round(v * 10) / 10);
const fmtInt = (/** @type {number} */ v) => String(Math.round(v));
const fmtPct = (/** @type {number} */ v) => `${fmtNum(trim1(v * 100))}%`;
const fmtMul = (/** @type {number} */ v) => `×${fmtNum(v.toFixed(2))}`;

/** @type {StatDef[]} */
const STAT_DEFS = [
  { key: 'attack', fmt: fmtInt },
  { key: 'maxHp', fmt: fmtInt },
  { key: 'speed', fmt: fmtInt },
  { key: 'critChance', fmt: fmtPct },
  { key: 'critMul', fmt: fmtMul },
  { key: 'damageReduction', fmt: fmtPct },
  { key: 'cooldownMul', fmt: fmtPct, lowerBetter: true },
  { key: 'ramDamage', fmt: (v) => (v < 0.5 ? t('stat.none') : fmtInt(v)) },
  { key: 'pickupRadius', fmt: fmtInt },
  { key: 'xpMul', fmt: fmtMul },
];

/**
 * @param {Document} doc
 */
function injectStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  (doc.head || doc.documentElement).appendChild(st);
}

/**
 * 挂载车库界面。
 * @param {HTMLElement} rootEl
 * @param {any} meta  createMeta() 的返回值
 * @param {{stages?: Array<{id: number, name?: string, desc?: string}>, onStart?: (stageId: number) => void,
 *          difficulties?: Array<{id: string, name: string, desc?: string}>,
 *          languages?: ReadonlyArray<{id: string, name: string, short?: string}>, language?: string, onLanguage?: (id: string) => void}} [opts]
 *   difficulties: 难度列表 (SPEC M14); 不给就不显示难度一行。
 *   languages / language / onLanguage: 语言列表、当前语言、玩家选了另一种语言时的回调 (SPEC M16); 少于两种语言就不显示切换按钮。
 *   界面上的文字在挂载时按当前语言写好; 换语言由调用方 destroy() 后重新挂载
 * @returns {{destroy(): void, refresh(): void}}
 */
export function mountGarage(rootEl, meta, opts = {}) {
  const doc = rootEl.ownerDocument;
  const win = /** @type {Window & typeof globalThis} */ (doc.defaultView);
  const stages = Array.isArray(opts.stages) ? opts.stages : [];
  const onStart = typeof opts.onStart === 'function' ? opts.onStart : null;
  const difficulties = Array.isArray(opts.difficulties) && typeof meta.difficulty === 'function' ? opts.difficulties : [];
  const languages = Array.isArray(opts.languages) && opts.languages.length > 1 && typeof opts.onLanguage === 'function' ? opts.languages : [];
  injectStyle(doc);

  /**
   * @param {string} tag @param {string} [cls] @param {string} [text]
   * @returns {any}
   */
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  /** 重新触发一个 CSS 动画类 @param {HTMLElement} e @param {string} cls */
  const retrigger = (e, cls) => {
    e.classList.remove(cls);
    void e.offsetWidth;
    e.classList.add(cls);
  };
  /** @type {Array<() => void>} */
  const cleanups = [];
  /** @param {EventTarget} target @param {string} type @param {(e: any) => void} fn @param {any} [o] */
  const on = (target, type, fn, o) => {
    target.addEventListener(type, fn, o);
    cleanups.push(() => target.removeEventListener(type, fn, o));
  };

  // ------------------------------------------------------------ 建 DOM
  const root = el('div', 'gar-root');
  // 三段: 头部 (标题/金币/汽车预览/属性, 不滚动, 升级时车一直看得见) + 中间可滚动的列表 + 底部的选关和出发
  const head = el('div', 'gar-head');
  const headCol = el('div', 'gar-col');
  head.appendChild(headCol);
  root.appendChild(head);
  const scroll = el('div', 'gar-scroll');
  const col = el('div', 'gar-col gar-main');
  scroll.appendChild(col);
  root.appendChild(scroll);

  // 顶部
  const top = el('div', 'gar-top');
  const titleBox = el('div');
  titleBox.appendChild(el('div', 'gar-title', t('app.title')));
  titleBox.appendChild(el('div', 'gar-subtitle', t('app.subtitle')));
  const coinsBox = el('div', 'gar-coins');
  coinsBox.appendChild(el('i', 'gar-coin'));
  coinsBox.appendChild(el('span', 'gar-coins-label', t('garage.coins')));
  const coinsNum = el('span', 'gar-coins-num');
  coinsNum.dataset.testid = 'coins';
  coinsBox.appendChild(coinsNum);
  top.appendChild(titleBox);
  // 语言: 一个写着当前语言代号的小按钮, 点开是各语言自己的名字
  /** @type {HTMLButtonElement|null} */
  let langBtn = null;
  /** @type {HTMLElement|null} */
  let langMenu = null;
  if (languages.length) {
    const langBox = el('div', 'gar-lang');
    const curLang = languages.find((l) => l.id === opts.language);
    langBtn = el('button', 'gar-langbtn', (curLang && curLang.short) || String(opts.language || '').toUpperCase());
    langBtn.type = 'button';
    langBtn.dataset.testid = 'lang';
    langBtn.setAttribute('aria-label', t('garage.lang'));
    langBtn.setAttribute('aria-haspopup', 'true');
    langMenu = el('div', 'gar-langmenu');
    langMenu.hidden = true;
    for (const l of languages) {
      /** @type {HTMLButtonElement} */
      const b = el('button', 'gar-langopt' + (l.id === opts.language ? ' gar-sel' : ''), l.name);
      b.type = 'button';
      b.dataset.testid = `lang-${l.id}`;
      b.lang = l.id;
      langMenu.appendChild(b);
    }
    langBox.appendChild(langBtn);
    langBox.appendChild(langMenu);
    top.appendChild(langBox);
  }
  top.appendChild(coinsBox);
  headCol.appendChild(top);

  // 预览
  const stage = el('div', 'gar-stage');
  /** @type {HTMLCanvasElement} */
  const canvas = el('canvas', 'gar-canvas');
  canvas.dataset.testid = 'car-preview';
  canvas.width = 2;
  canvas.height = 2;
  stage.appendChild(canvas);
  const badge = el('div', 'gar-tierbadge');
  const tierTag = el('span', 'gar-tiertag');
  const tierName = el('span', 'gar-tiername');
  tierName.dataset.testid = 'tier-name';
  badge.appendChild(tierTag);
  badge.appendChild(tierName);
  stage.appendChild(badge);
  const white = el('div', 'gar-white');
  stage.appendChild(white);
  const banner = el('div', 'gar-banner');
  banner.appendChild(el('div', 'gar-banner-k', t('garage.tierUpDone')));
  const bannerName = el('div', 'gar-banner-n');
  const bannerPerk = el('div', 'gar-banner-p');
  banner.appendChild(bannerName);
  banner.appendChild(bannerPerk);
  stage.appendChild(banner);
  const tierDesc = el('div', 'gar-tierdesc');
  stage.appendChild(tierDesc);
  headCol.appendChild(stage);

  // 各阶特性
  const perksBox = el('div', 'gar-perks');
  const perkEls = TIERS.map((t) => {
    const p = el('div', 'gar-perk');
    p.appendChild(el('b', '', `T${t.tier}`));
    p.appendChild(doc.createTextNode(t.perkName || t.name));
    p.title = t.perk;
    perksBox.appendChild(p);
    return p;
  });
  col.appendChild(perksBox);

  // 属性摘要
  const statsBox = el('div', 'gar-stats');
  const statCells = STAT_DEFS.map((def) => {
    const c = el('div', 'gar-stat');
    c.appendChild(el('div', 'gar-stat-l', t(`stat.${def.key}`)));
    const v = el('div', 'gar-stat-v');
    c.appendChild(v);
    statsBox.appendChild(c);
    return { def, cell: c, valueEl: v, shown: NaN, target: NaN, text: '' };
  });
  headCol.appendChild(statsBox);

  // 进阶
  const tierPanel = el('div', 'gar-tier');
  const tierInfo = el('div');
  const tierK = el('div', 'gar-tier-k');
  const tierN = el('div', 'gar-tier-n');
  const tierP = el('div', 'gar-tier-p');
  const tierD = el('div', 'gar-tier-d');
  const reqBox = el('div', 'gar-req');
  const reqChips = PARTS.map((p) => {
    const c = el('span', 'gar-reqchip' + ([...p.glyph].length > 1 ? ' gar-g2' : ''), p.glyph);
    c.title = p.name;
    reqBox.appendChild(c);
    return c;
  });
  const reqTxt = el('span', 'gar-reqtxt');
  reqBox.appendChild(reqTxt);
  const reason = el('div', 'gar-reason');
  tierInfo.appendChild(tierK);
  tierInfo.appendChild(tierN);
  tierInfo.appendChild(tierP);
  tierInfo.appendChild(tierD);
  tierInfo.appendChild(reqBox);
  tierInfo.appendChild(reason);
  /** @type {HTMLButtonElement} */
  const tierBtn = el('button', 'gar-tierbtn');
  tierBtn.type = 'button';
  tierBtn.dataset.testid = 'tier-up';
  const tierBtnT = el('span', 'gar-tierbtn-t', t('garage.tierUp'));
  const tierBtnC = el('span', 'gar-tierbtn-c');
  tierBtn.appendChild(tierBtnT);
  tierBtn.appendChild(tierBtnC);
  tierPanel.appendChild(tierInfo);
  tierPanel.appendChild(tierBtn);
  col.appendChild(tierPanel);

  // 部件
  const partsHead = el('div', 'gar-h');
  partsHead.appendChild(el('span', '', t('garage.parts')));
  const partsHint = el('small', '', t('garage.holdHint'));
  partsHead.appendChild(partsHint);
  col.appendChild(partsHead);
  const partsBox = el('div', 'gar-parts');
  /** @type {Record<string, {card: HTMLElement, lv: HTMLElement, pips: HTMLElement[], cur: HTMLElement, next: HTMLElement, btn: HTMLButtonElement, btnT: HTMLElement, btnC: HTMLElement}>} */
  const partEls = {};
  for (const p of PARTS) {
    const card = el('div', 'gar-part');
    card.style.setProperty('--gar-pc', p.color);
    card.dataset.part = p.id;
    card.title = p.desc;
    card.appendChild(el('div', 'gar-icon' + ([...p.glyph].length > 1 ? ' gar-g2' : ''), p.glyph));
    const mid = el('div', 'gar-pmid');
    const row = el('div', 'gar-prow');
    row.appendChild(el('span', 'gar-pname', p.name));
    const lv = el('span', 'gar-plv');
    lv.dataset.testid = `level-${p.id}`;
    row.appendChild(lv);
    mid.appendChild(row);
    const pipsBox = el('div', 'gar-pips');
    const pips = [];
    for (let i = 0; i < 5; i++) {
      const pip = el('i', 'gar-pip');
      pipsBox.appendChild(pip);
      pips.push(pip);
    }
    mid.appendChild(pipsBox);
    const cur = el('div', 'gar-cur');
    const next = el('div', 'gar-next');
    mid.appendChild(cur);
    mid.appendChild(next);
    card.appendChild(mid);
    /** @type {HTMLButtonElement} */
    const btn = el('button', 'gar-upbtn');
    btn.type = 'button';
    btn.dataset.testid = `upgrade-${p.id}`;
    const btnT = el('span', 'gar-upbtn-t', t('garage.upgrade'));
    const btnC = el('span', 'gar-upbtn-c');
    btn.appendChild(btnT);
    btn.appendChild(btnC);
    card.appendChild(btn);
    partsBox.appendChild(card);
    partEls[p.id] = { card, lv, pips, cur, next, btn, btnT, btnC };
  }
  col.appendChild(partsBox);

  // 战绩 + 清档
  const foot = el('div', 'gar-foot');
  const record = el('span');
  /** @type {HTMLButtonElement} */
  const resetBtn = el('button', 'gar-reset', t('garage.reset'));
  resetBtn.type = 'button';
  foot.appendChild(record);
  foot.appendChild(resetBtn);
  // 署名 (SPEC M17): 3D 画法里怪的模型是别人的作品, 其中几个要求署名
  const credits = el('div', 'gar-credits', t('garage.credits'));
  credits.dataset.testid = 'credits';
  foot.appendChild(credits);
  col.appendChild(foot);

  // 底部: 选关 + 出发
  const dock = el('div', 'gar-dock');
  const dockCol = el('div', 'gar-col');
  const stagesBox = el('div', 'gar-stages');
  stagesBox.style.gridTemplateColumns = `repeat(${Math.max(1, Math.min(5, stages.length))},minmax(0,1fr))`;
  const stageBtns = stages.map((s, i) => {
    /** @type {HTMLButtonElement} */
    const b = el('button', 'gar-stagebtn');
    b.type = 'button';
    b.dataset.testid = `stage-${s.id}`;
    b.appendChild(el('b', '', t('stage.short', { n: i + 1 })));
    b.appendChild(el('span', '', s.name || t('stage.fallback', { n: s.id })));
    stagesBox.appendChild(b);
    return b;
  });
  // 难度: 一行三个按钮
  const diffBox = el('div', 'gar-diff');
  diffBox.appendChild(el('span', 'gar-diff-l', t('garage.difficulty')));
  const diffBtns = difficulties.map((d) => {
    /** @type {HTMLButtonElement} */
    const b = el('button', 'gar-diffbtn', d.name);
    b.type = 'button';
    b.dataset.testid = `difficulty-${d.id}`;
    b.title = d.desc || '';
    diffBox.appendChild(b);
    return b;
  });
  const diffDesc = el('div', 'gar-diffdesc');
  diffDesc.dataset.testid = 'difficulty-desc';
  const stageDesc = el('div', 'gar-stagedesc');
  /** @type {HTMLButtonElement} */
  const startBtn = el('button', 'gar-start');
  startBtn.type = 'button';
  startBtn.dataset.testid = 'start';
  startBtn.appendChild(el('span', 'gar-start-t', t('garage.start')));
  const startSub = el('span', 'gar-start-s');
  startBtn.appendChild(startSub);
  if (difficulties.length) {
    dockCol.appendChild(diffBox);
    dockCol.appendChild(diffDesc);
  }
  if (stages.length) {
    dockCol.appendChild(stagesBox);
    dockCol.appendChild(stageDesc);
  }
  dockCol.appendChild(startBtn);
  dock.appendChild(dockCol);
  root.appendChild(dock);

  rootEl.appendChild(root);

  // ------------------------------------------------------------ 状态
  let destroyed = false;
  /** 上一次 update 时的状态, 用来做前后对比 @type {{coins: number, tier: number, stageUnlocked: number, parts: Record<string, number>}|null} */
  let prev = null;
  /** @type {number|null} */
  let selectedStage = null;

  /** 预览图上正在画的外观 (进阶演出时会晚一点才换成新的) */
  let shown = meta.carAppearance();
  /** @type {{t0: number, from: any, swapped: boolean}|null} */
  let tierFx = null;
  /** @type {{t0: number, color: string}|null} */
  let punchFx = null;
  /** @type {Array<{x: number, y: number, vx: number, vy: number, life: number, max: number, color: string, size: number}>} */
  const sparks = [];
  let nowSec = 0;

  const isUnlocked = (/** @type {{id: number}} */ s) => s.id <= meta.save.stageUnlocked;

  function pickDefaultStage() {
    if (!stages.length) return null;
    const unlocked = stages.filter(isUnlocked);
    return (unlocked.length ? unlocked[unlocked.length - 1] : stages[0]).id;
  }

  /** @param {number} n @param {string} color */
  function burst(n, color) {
    const cw = canvas.clientWidth || 360, ch = canvas.clientHeight || 230;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 220;
      const life = 0.35 + Math.random() * 0.5;
      sparks.push({
        x: cw / 2 + Math.cos(a) * 20, y: ch * 0.57 + Math.sin(a) * 14,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, max: life,
        color: Math.random() < 0.35 ? '#ffffff' : color, size: 1.5 + Math.random() * 2.5,
      });
    }
    if (sparks.length > 240) sparks.splice(0, sparks.length - 240);
  }

  /** @param {number} delta */
  function floatCoins(delta) {
    const f = el('span', `gar-float ${delta < 0 ? 'gar-float-minus' : 'gar-float-plus'}`, `${delta < 0 ? '-' : '+'}${Math.abs(delta)}`);
    coinsBox.appendChild(f);
    const kill = () => { if (f.parentNode) f.parentNode.removeChild(f); };
    f.addEventListener('animationend', kill);
    win.setTimeout(kill, 1200);
  }

  // ------------------------------------------------------------ 把 meta 的状态写到界面上
  function update() {
    if (destroyed) return;
    const save = meta.save;
    const tier = save.tier;
    const T = TIERS[tier - 1];
    const cap = meta.partCap();
    const coins = save.coins;
    const first = prev === null;

    // 金币
    coinsNum.textContent = String(coins);
    coinsNum.dataset.value = String(coins);
    if (prev && prev.coins !== coins) {
      retrigger(coinsNum, 'gar-pop');
      floatCoins(coins - prev.coins);
    }

    // 阶级
    tierTag.textContent = `T${tier}`;
    tierName.textContent = T.name;
    tierName.dataset.tier = String(tier);
    tierDesc.textContent = T.desc;
    perkEls.forEach((p, i) => {
      p.classList.toggle('gar-on', i < tier);
      p.classList.toggle('gar-upnext', i === tier);
    });

    // 属性 (数字用补间跳动)
    const stats = meta.carStats();
    for (const sc of statCells) {
      const v = Number(stats[sc.def.key]) || 0;
      if (first || Number.isNaN(sc.shown)) {
        sc.shown = v;
        sc.target = v;
        sc.text = sc.def.fmt(v);
        sc.valueEl.textContent = sc.text;
      } else if (v !== sc.target) {
        sc.target = v;
        retrigger(sc.cell, 'gar-up');
        const cell = sc.cell;
        win.setTimeout(() => cell.classList.remove('gar-up'), 700);
      }
      sc.valueEl.dataset.value = String(v);
    }

    // 部件
    let capped = 0;
    PARTS.forEach((p, i) => {
      const e = partEls[p.id];
      const lvl = meta.partLevel(p.id);
      const cost = meta.partCost(p.id);
      e.lv.textContent = t('garage.partLv', { n: lvl, cap });
      e.lv.dataset.level = String(lvl);
      e.lv.dataset.cap = String(cap);
      const inTier = lvl - (cap - 5);
      e.pips.forEach((pip, k) => pip.classList.toggle('gar-on', k < inTier));
      e.cur.textContent = t('garage.cur', { text: meta.partEffectText(p.id, lvl) });
      const atCap = cost === null;
      if (atCap) {
        capped++;
        e.next.textContent = t(tier >= TIERS.length ? 'garage.maxed' : 'garage.capHint');
        e.next.classList.add('gar-capped');
        e.btnT.textContent = t(tier >= TIERS.length ? 'garage.btnMax' : 'garage.btnFull');
        e.btnC.textContent = tier >= TIERS.length ? '' : t('garage.needTier');
        e.btn.disabled = true;
        e.btn.classList.remove('gar-poor');
      } else {
        e.next.textContent = t('garage.next', { text: meta.partEffectText(p.id, lvl + 1) });
        e.next.classList.remove('gar-capped');
        e.btnT.textContent = t('garage.upgrade');
        e.btnC.textContent = '';
        e.btnC.appendChild(el('i', 'gar-coin gar-coin-s'));
        e.btnC.appendChild(doc.createTextNode(String(cost)));
        const poor = coins < cost;
        e.btn.disabled = poor;
        e.btn.classList.toggle('gar-poor', poor);
      }
      e.btn.dataset.cost = atCap ? '' : String(cost);
      reqChips[i].classList.toggle('gar-on', atCap);
      reqChips[i].style.background = atCap ? p.color : '';
      if (prev && prev.parts[p.id] !== lvl && prev.tier === tier && lvl > prev.parts[p.id]) {
        retrigger(e.card, 'gar-flash');
        retrigger(e.lv, 'gar-pop');
        punchFx = { t0: nowSec, color: p.color };
        burst(14, p.color);
      }
    });

    // 进阶面板
    const can = meta.canTierUp();
    const next = TIERS[tier] || null;
    if (next) {
      tierK.textContent = t('garage.nextTier');
      tierN.textContent = '';
      tierN.appendChild(el('i', '', `T${next.tier}`));
      tierN.appendChild(doc.createTextNode(next.name));
      tierP.textContent = t('garage.perk', { text: next.perk });
      tierD.textContent = t('garage.tierDesc', { desc: next.desc, cap: next.partCap });
      reqBox.style.display = '';
      reqTxt.textContent = t('garage.req', { n: capped, total: PARTS.length, cap });
      reason.textContent = can.ok ? t('garage.canTier') : can.reason || '';
      reason.classList.toggle('gar-ok', !!can.ok);
      tierBtnT.textContent = t('garage.tierUp');
      tierBtnC.textContent = '';
      tierBtnC.appendChild(el('i', 'gar-coin gar-coin-s'));
      tierBtnC.appendChild(doc.createTextNode(String(can.cost)));
    } else {
      tierK.textContent = t('garage.topTier');
      tierN.textContent = '';
      tierN.appendChild(el('i', '', `T${tier}`));
      tierN.appendChild(doc.createTextNode(T.name));
      tierP.textContent = t('garage.perk', { text: T.perk });
      tierD.textContent = t('garage.topTierDesc');
      reqBox.style.display = 'none';
      reason.textContent = '';
      tierBtnT.textContent = t('garage.btnTopTier');
      tierBtnC.textContent = '';
    }
    // 部件都到上限后, 进阶面板挪到部件列表上面 (这时它才是下一步要点的东西)
    col.classList.toggle('gar-ready', !!next && capped === PARTS.length);
    tierBtn.disabled = !can.ok;
    tierBtn.dataset.cost = String(can.cost);
    tierBtn.title = can.ok ? '' : can.reason || '';

    // 选关
    if (selectedStage === null || !stages.some((s) => s.id === selectedStage && isUnlocked(s))) selectedStage = pickDefaultStage();
    if (prev && save.stageUnlocked > prev.stageUnlocked) selectedStage = pickDefaultStage(); // 新解锁的关自动选中
    stages.forEach((s, i) => {
      const b = stageBtns[i];
      const open = isUnlocked(s);
      b.disabled = !open;
      b.classList.toggle('gar-sel', s.id === selectedStage);
      b.title = open ? s.desc || '' : t('garage.locked');
    });
    const sel = stages.find((s) => s.id === selectedStage) || null;
    stageDesc.textContent = sel ? sel.desc || '' : '';
    // 难度 (存的 id 不认识时按"普通"或第一项显示)
    const curDiff = difficulties.length ? difficulties.find((d) => d.id === meta.difficulty()) || difficulties.find((d) => d.id === 'normal') || difficulties[0] : null;
    difficulties.forEach((d, i) => diffBtns[i].classList.toggle('gar-sel', d === curDiff));
    diffDesc.textContent = curDiff ? curDiff.desc || '' : '';
    startSub.textContent = (sel ? t('stage.title', { n: stages.indexOf(sel) + 1, name: sel.name || '' }) : '') + (curDiff ? `${sel ? ' · ' : ''}${curDiff.name}` : '');
    startBtn.dataset.stage = selectedStage === null ? '' : String(selectedStage);

    // 战绩
    const st = save.stats || { runs: 0, kills: 0, wins: 0 };
    record.textContent = t('garage.record', { runs: st.runs, wins: st.wins, kills: st.kills });

    // 预览图: 进阶 → 演出; 其他 → 立刻换
    if (prev && tier > prev.tier) {
      tierFx = { t0: nowSec, from: shown, swapped: false };
      bannerName.textContent = T.name;
      bannerPerk.textContent = t('garage.newPerk', { text: T.perk });
      retrigger(white, 'gar-go');
      retrigger(banner, 'gar-go');
      scroll.scrollTop = 0; // 进阶后部件列表从头看起
    } else if (!tierFx || tierFx.swapped) {
      shown = meta.carAppearance();
    }

    prev = { coins, tier, stageUnlocked: save.stageUnlocked, parts: { ...save.parts } };
  }

  // ------------------------------------------------------------ 交互
  /** @param {string} id @returns {boolean} */
  function doUpgrade(id) {
    const ok = meta.upgradePart(id);
    if (ok) update();
    else retrigger(partEls[id].card, 'gar-deny');
    return ok;
  }

  // 长按连续升级: 按住 0.38 秒后开始连升, 越来越快; 松手/移出/失败时停。
  /** @type {{id: string, timer: number, fired: boolean, interval: number}|null} */
  let hold = null;
  let suppressClick = false;
  function stopHold() {
    if (!hold) return;
    win.clearTimeout(hold.timer);
    if (hold.fired) {
      suppressClick = true;
      win.setTimeout(() => { suppressClick = false; }, 80);
    }
    hold = null;
  }
  function holdTick() {
    if (!hold || destroyed) return;
    const h = hold;
    h.fired = true;
    if (partEls[h.id].btn.disabled || !doUpgrade(h.id)) { stopHold(); return; }
    h.interval = Math.max(55, h.interval * 0.86);
    h.timer = win.setTimeout(holdTick, h.interval);
  }
  for (const p of PARTS) {
    const { btn } = partEls[p.id];
    on(btn, 'pointerdown', (e) => {
      if (e.button) return;
      stopHold();
      hold = { id: p.id, timer: win.setTimeout(holdTick, 380), fired: false, interval: 150 };
    });
    on(btn, 'pointerleave', stopHold);
    on(btn, 'pointercancel', stopHold);
    on(btn, 'contextmenu', (e) => e.preventDefault());
    on(btn, 'click', () => {
      if (suppressClick) { suppressClick = false; return; }
      if (hold && hold.fired) return;
      doUpgrade(p.id);
    });
  }
  on(win, 'pointerup', stopHold);
  on(win, 'blur', stopHold);

  on(tierBtn, 'click', () => {
    if (meta.tierUp()) update();
  });

  stages.forEach((s, i) => {
    on(stageBtns[i], 'click', () => {
      if (!isUnlocked(s)) return;
      selectedStage = s.id;
      update();
    });
  });
  difficulties.forEach((d, i) => {
    on(diffBtns[i], 'click', () => {
      meta.setDifficulty(d.id); // meta 通知监听者 → 车库刷新
      update();
    });
  });
  on(startBtn, 'click', () => {
    if (selectedStage === null && stages.length) return;
    if (onStart) onStart(/** @type {number} */ (selectedStage === null ? 1 : selectedStage));
  });

  if (langBtn && langMenu) {
    const menu = langMenu, btn = langBtn;
    on(btn, 'click', (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
    });
    languages.forEach((l, i) => {
      on(menu.children[i], 'click', () => {
        menu.hidden = true;
        if (l.id !== opts.language && opts.onLanguage) opts.onLanguage(l.id); // 调用方会把车库按新语言重建
      });
    });
    on(doc, 'click', () => { menu.hidden = true; }); // 点别处收起
  }

  let resetArm = 0;
  on(resetBtn, 'click', () => {
    if (!resetBtn.classList.contains('gar-arm')) {
      resetBtn.classList.add('gar-arm');
      resetBtn.textContent = t('garage.resetConfirm');
      resetArm = win.setTimeout(() => { resetBtn.classList.remove('gar-arm'); resetBtn.textContent = t('garage.reset'); }, 3000);
      return;
    }
    win.clearTimeout(resetArm);
    resetBtn.classList.remove('gar-arm');
    resetBtn.textContent = t('garage.reset');
    meta.reset();
    prev = null;
    selectedStage = null;
    update();
  });

  // ------------------------------------------------------------ 预览画布
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  /** @type {HTMLCanvasElement|null} 缓存的车库地面 */
  let bg = null;
  let bgW = 0, bgH = 0, dpr = 1;

  /** 车库地面画一次缓存起来 @param {number} cw @param {number} ch */
  function buildBackground(cw, ch) {
    bg = /** @type {HTMLCanvasElement} */ (doc.createElement('canvas'));
    bg.width = canvas.width;
    bg.height = canvas.height;
    const g = /** @type {CanvasRenderingContext2D} */ (bg.getContext('2d'));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = cw / 2, cy = ch * 0.57;
    const rad = g.createRadialGradient(cx, cy, 10, cx, cy, Math.max(cw, ch) * 0.75);
    rad.addColorStop(0, '#4a5462');
    rad.addColorStop(0.45, '#333b47');
    rad.addColorStop(1, '#15181d');
    g.fillStyle = rad;
    g.fillRect(0, 0, cw, ch);
    // 水泥地的分缝
    g.strokeStyle = 'rgba(0,0,0,0.28)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = cx % 64; x < cw; x += 64) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, ch); }
    for (let y = cy % 64; y < ch; y += 64) { g.moveTo(0, y + 0.5); g.lineTo(cw, y + 0.5); }
    g.stroke();
    // 油渍和裂缝 (位置固定)
    const blobs = [[0.14, 0.78, 26, 9], [0.83, 0.3, 20, 7], [0.68, 0.86, 30, 8], [0.3, 0.22, 16, 6]];
    g.fillStyle = 'rgba(0,0,0,0.2)';
    for (const [bx, by, rx, ry] of blobs) {
      g.beginPath();
      g.ellipse(bx * cw, by * ch, rx, ry, 0.3, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.moveTo(cw * 0.05, ch * 0.4); g.lineTo(cw * 0.11, ch * 0.47); g.lineTo(cw * 0.09, ch * 0.55); g.lineTo(cw * 0.15, ch * 0.62);
    g.moveTo(cw * 0.9, ch * 0.62); g.lineTo(cw * 0.94, ch * 0.7); g.lineTo(cw * 0.92, ch * 0.8);
    g.stroke();
    // 车位线 (磨损的黄漆)
    g.strokeStyle = 'rgba(242,194,48,0.4)';
    g.lineWidth = 3;
    g.setLineDash([22, 9, 6, 9]);
    g.beginPath();
    const bw = Math.min(cw * 0.47, 232), bh = Math.min(ch * 0.44, 104);
    g.rect(cx - bw, cy - bh, bw * 2, bh * 2);
    g.stroke();
    g.setLineDash([]);
    // 四角的警示斜纹
    g.fillStyle = 'rgba(242,194,48,0.5)';
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const px = cx + sx * (bw - 6 - k * 9), py = cy + sy * (bh - 4);
          g.beginPath();
          g.moveTo(px, py); g.lineTo(px - sx * 5, py); g.lineTo(px - sx * 5 - sx * 7, py - sy * 12); g.lineTo(px - sx * 7, py - sy * 12);
          g.closePath();
          g.fill();
        }
      }
    }
    // 暗角
    const vig = g.createLinearGradient(0, 0, 0, ch);
    vig.addColorStop(0, 'rgba(0,0,0,0.45)');
    vig.addColorStop(0.25, 'rgba(0,0,0,0)');
    vig.addColorStop(0.8, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.4)');
    g.fillStyle = vig;
    g.fillRect(0, 0, cw, ch);
    bgW = cw;
    bgH = ch;
  }

  /** @param {number} t 秒 @param {number} dt */
  function drawPreview(t, dt) {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const d = Math.min(3, win.devicePixelRatio || 1);
    const pw = Math.round(cw * d), ph = Math.round(ch * d);
    if (canvas.width !== pw || canvas.height !== ph || d !== dpr) {
      canvas.width = pw;
      canvas.height = ph;
      dpr = d;
      bg = null;
    }
    if (!bg || bgW !== cw || bgH !== ch) buildBackground(cw, ch);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(/** @type {HTMLCanvasElement} */ (bg), 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = cw / 2, cy = ch * 0.57;
    // 高阶的车更大, 预览里略微收一点, 免得尾焰和撞角出框 (T5 仍比 T1 大约 1.4 倍)
    let scale = Math.min(cw / 200, ch / 124) * (1 - 0.03 * ((shown.tier || 1) - 1));
    let shake = 0;
    let appearance = shown;
    /** @type {Array<[number, number, string]>} 冲击波环: [半径, 透明度, 颜色] */
    const rings = [];

    if (tierFx) {
      const p = t - tierFx.t0;
      if (p < 0.3) { // 蓄力: 旧车抖动、收缩
        appearance = tierFx.from;
        shake = (p / 0.3) * 4;
        scale *= 1 - 0.08 * (p / 0.3);
        rings.push([150 * (1 - p / 0.3) + 30, 0.7 * (p / 0.3), '#f2c230']);
      } else {
        if (!tierFx.swapped) { // 白光最亮的时候换车
          tierFx.swapped = true;
          shown = meta.carAppearance();
          burst(70, '#f2c230');
          burst(30, '#ff7a2f');
        }
        appearance = shown;
        const q = p - 0.3;
        scale *= 1 + 0.42 * Math.exp(-q * 5.5) * Math.cos(q * 13);
        if (q < 0.9) rings.push([40 + q * 330, 1 - q / 0.9, '#f2c230']);
        if (q > 0.12 && q < 1.1) rings.push([20 + (q - 0.12) * 300, 1 - (q - 0.12) / 0.98, '#ff7a2f']);
        if (q > 1.6) tierFx = null;
      }
    }
    if (punchFx) {
      const p = t - punchFx.t0;
      if (p < 0.4) {
        scale *= 1 + 0.1 * Math.pow(1 - p / 0.4, 2) * Math.cos(p * 18);
        rings.push([36 + p * 300, 0.8 * (1 - p / 0.4), punchFx.color]);
      } else punchFx = null;
    }

    for (const [r, a, color] of rings) {
      if (a <= 0) continue;
      ctx.globalAlpha = Math.min(1, a);
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 待机: 引擎抖动 + 车身轻轻摆
    const jx = shake ? (Math.random() - 0.5) * shake : 0;
    const jy = shake ? (Math.random() - 0.5) * shake : Math.sin(t * 34) * 0.35;
    drawCar(ctx, appearance, {
      x: cx + jx, y: cy + jy, angle: -0.06 + Math.sin(t * 0.55) * 0.045, scale, time: t, mounts: [],
    });

    // 火花
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life -= dt;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - 2.2 * dt;
      s.vy = s.vy * (1 - 2.2 * dt) + 160 * dt;
      ctx.globalAlpha = Math.min(1, (s.life / s.max) * 1.6);
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  /** 属性数字的补间 @param {number} dt */
  function tweenStats(dt) {
    for (const sc of statCells) {
      if (sc.shown === sc.target) continue;
      const diff = sc.target - sc.shown;
      const eps = Math.max(1e-4, Math.abs(sc.target) * 0.002);
      if (Math.abs(diff) <= eps) sc.shown = sc.target;
      else sc.shown += diff * Math.min(1, dt * 11);
      const text = sc.def.fmt(sc.shown);
      if (text !== sc.text) {
        sc.text = text;
        sc.valueEl.textContent = text;
      }
    }
  }

  let raf = 0;
  let lastT = 0;
  /** @param {number} ms */
  function frame(ms) {
    if (destroyed) return;
    raf = win.requestAnimationFrame(frame);
    const t = ms / 1000;
    const dt = lastT ? Math.min(0.05, Math.max(0, t - lastT)) : 0.016;
    lastT = t;
    nowSec = t;
    tweenStats(dt);
    try {
      drawPreview(t, dt);
    } catch (err) {
      // 画图出错不能把主界面拖死: 停掉动画并报出来
      win.cancelAnimationFrame(raf);
      throw err;
    }
  }

  // 存档有变化时自动刷新 (例如调试钩子直接调 meta.addCoins)
  const unsubscribe = typeof meta.subscribe === 'function' ? meta.subscribe(() => update()) : null;

  update();
  nowSec = (win.performance && win.performance.now ? win.performance.now() : 0) / 1000;
  drawPreview(nowSec, 0.016);
  raf = win.requestAnimationFrame(frame);

  return {
    /** 按 meta 的当前状态刷新界面 (回到车库、或外部改了存档之后调用)。 */
    refresh() { update(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      win.cancelAnimationFrame(raf);
      stopHold();
      win.clearTimeout(resetArm);
      if (unsubscribe) unsubscribe();
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
