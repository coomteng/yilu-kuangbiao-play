// @ts-check
/** 逻辑视野 (世界单位), 以玩家为中心。 */
export const VIEW_W = 720;
export const VIEW_H = 1280;
/** 固定步长。 */
export const DT = 1 / 60;

/** 同屏怪物上限 (刷怪器不会超过; world.spawnEnemy 可以超过, 基准测试用)。 */
export const MAX_ENEMIES = 600;

export const PLAYER_R = 26;
/** 玩家受击后的无敌时间 (秒)。 */
export const PLAYER_IFRAME = 0.4;
/** 车头转向速率 (rad/s)。 */
export const PLAYER_TURN_RATE = 10;

/** 同一只怪两次接触攻击的间隔 (秒)。 */
export const CONTACT_CD = 0.8;
/** 同一只怪两次被撞击的间隔 (秒)。 */
export const RAM_CD = 0.5;
/** 中毒 / 灼烧的结算间隔 (秒)。 */
export const DOT_TICK = 0.5;
/** 元素联动倍率。 */
export const SYNERGY_MUL = 1.5;

/** 地上拾取物的数量上限; 超过后新的经验晶体会吞并最旧的一颗 (经验不丢)。 */
export const MAX_PICKUPS = 600;
/** 经验晶体和金币在地上躺这么多秒后, 自动飞向战车 (不用回头去捡; 拾取范围决定的是"立刻吸到")。 */
export const PICKUP_AUTO_AGE = 8;
/** 事件缓冲的软上限: 超过后丢弃纯表现类事件 (damage / fx / pickup), 防止无人 drain 时内存无限增长。 */
export const EVENT_SOFT_CAP = 6000;

/** 怪离玩家超过这个矩形 (半宽 / 半高) 就被挪回视野外的刷怪环。 */
export const RELOCATE_X = VIEW_W / 2 + 240;
export const RELOCATE_Y = VIEW_H / 2 + 240;

/** 升到下一级需要的经验。 @param {number} level 当前等级 */
export function xpForLevel(level) {
  return Math.round(3 + 4 * level + 0.9 * level * level);
}
