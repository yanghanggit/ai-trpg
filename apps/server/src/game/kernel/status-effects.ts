import { EMPTY_STATS, type Stats, toStats } from "./attributes";

/**
 * 状态效果：挂在角色身上的静态属性调整。
 *
 * 角色与道具是两个宿主：词缀按动作触发、产出一段结算；状态效果在场即生效，没有触发，
 * 只改现值。两者因此不共用类型——共用的是属性块与那条加法规则。
 *
 * 状态效果带一份剩余时长：`-1` 是永久，非负整数按 actor 回合递减；到 `0` 的下一次
 * tick 清除。v1 仍然只在开局注入，运行时只维护时长，不施加新效果。
 *
 * 效果只做加法、只调有结算读点的源属性（`EFFECT_STAT_KEYS`）。终值属于道具，智慧与
 * 生命上限没有读点；写进来就是「写了却不生效」的静默错，内容校验直接拒绝。
 *
 * `tick` 是每回合的静态数值后果：目前只支持固定值的伤害/治疗，DOT/HOT 共用这一形状；
 * 不写 `tick` 的效果只有属性加成与时长维护。
 */
export type StatusEffect = {
  /** 角色内唯一 key：去重靠它，将来的移除也靠它；改 `name` 不影响它。 */
  key: string;
  name: string;
  /** 给模型读的表现与规则文本；v1 不解析。 */
  content: string;
  /**
   * 剩余 actor 回合数：`-1` 永久；`>= 0` 每次 actor 回合结算时递减，到 `0` 清除。
   * 内容省略时按 `-1` 处理，兼容开局注入的静态效果。
   */
  duration: number;
  /** 属性调整；已归一化为完整 `Stats`，只有 `EFFECT_STAT_KEYS` 会是非 0 值。 */
  stats: Stats;
  /** 每回合的静态数值后果；省略表示只维护时长，不产生伤害/治疗。 */
  tick?: StatusEffectTickSpec;
};

/** 静态每回合效果：DOT 扣血、HOT 回血；`amount` 是固定正整数。 */
export type StatusEffectTickSpec = {
  kind: "damage" | "heal";
  amount: number;
};

/** 永久效果的时长哨兵；也是内容省略 duration 时的默认值。 */
export const PERMANENT_STATUS_EFFECT_DURATION = -1;

/**
 * 内容层形态：`stats` 可以省略字段，未写出的按 0 补齐；`duration` 省略即永久。
 */
export type StatusEffectInput = Omit<StatusEffect, "stats" | "duration"> & {
  stats?: Partial<Stats>;
  duration?: number;
};

/** 效果的中文名；面板与提示词共用这一份。 */
export const STATUS_EFFECT_LABEL = "状态效果";

/** v1 允许调整的属性：只放行有结算读点的源属性。 */
export const EFFECT_STAT_KEYS = ["strength", "agility"] as const;

/** 归一化：缺字段补 0、多余字段丢弃，运行时总是完整 `StatusEffect`。 */
export function toStatusEffect(input: StatusEffectInput): StatusEffect {
  return {
    key: input.key,
    name: input.name,
    content: input.content,
    duration: input.duration ?? PERMANENT_STATUS_EFFECT_DURATION,
    stats: toStats(input.stats),
    ...(input.tick === undefined ? {} : { tick: { ...input.tick } }),
  };
}

/** 读运行时效果时把缺失/非法的时长按永久处理，老行不会因为没这个字段就卡住推进。 */
export function statusEffectDuration(effect: StatusEffect): number {
  const duration = effect.duration;
  return Number.isInteger(duration) && duration >= PERMANENT_STATUS_EFFECT_DURATION
    ? duration
    : PERMANENT_STATUS_EFFECT_DURATION;
}

/**
 * 全部效果贡献的源属性：逐条只取 `EFFECT_STAT_KEYS`。
 *
 * 白名单而不是 `addStats` 的整块相加，是最后一道兜底：即使内容校验被绕过、终值或
 * 智慧混进了 `stats`，也不会从效果这里流出——角色不存终值这条口径不靠调用方自觉。
 */
export function statusEffectSources(effects: readonly StatusEffect[]): Stats {
  const total: Stats = { ...EMPTY_STATS };
  for (const effect of effects) {
    const stats = toStats(effect.stats);
    for (const key of EFFECT_STAT_KEYS) {
      total[key] += stats[key];
    }
  }
  return total;
}

/** 单条效果的展示文本；面板与提示词共用。 */
export function describeStatusEffect(effect: StatusEffect): string {
  return `[${effect.name}]${effect.content}`;
}
