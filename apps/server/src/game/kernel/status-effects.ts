import {
  EMPTY_STATS,
  STAT_LABELS,
  STATUS_EFFECT_STAT_KEYS,
  type StatKey,
  type Stats,
  toStats,
} from "@ai-trpg/engine/stats";

/**
 * 状态效果：挂在角色身上的静态属性调整。
 *
 * 角色与道具是两个宿主：词缀按动作触发、产出一段结算；状态效果在场即生效，没有触发，
 * 只改现值。两者因此不共用类型——共用的是属性块与那条加法规则。
 *
 * 状态效果带一份剩余时长：`-1` 是永久，非负整数按 actor 回合递减；到 `0` 的下一次
 * 结算清除。新增只在建局注入、舞台的 `add_status_effect` 与开发期 CLI 三处。
 *
 * 效果只做加法、只调白名单里的源属性（`STATUS_EFFECT_STAT_KEYS` 是默认白名单）。终值由角色本体
 * 与道具提供，效果写终值会被内容校验拒绝。
 *
 * `mode` 与词缀同一分法：`static` 由引擎按 `ops` 纯计算，`agent` 由推理端按 `content`
 * 判定，能做什么由工具集决定；省略等于 `static`。`ops` 目前只有固定值的伤害/治疗（DOT/HOT），
 * 不写 `ops` 的静态效果只维护时长。
 *
 * `appearance` 是这一条效果「看见的样子」：非空即参与外观公式，空串按未声明处理。
 * 它是外观的一个分量，不是规则——不写数值、不写时长。
 */
export type StatusEffect = {
  /** 全局定义空间内唯一的 key；去重靠它，改 `name` 不影响它。 */
  key: string;
  name: string;
  /** 给模型读的表现与规则文本；v1 不解析。 */
  content: string;
  /**
   * 剩余 actor 回合数：`-1` 永久；`>= 0` 每次 actor 回合结算时递减，到 `0` 清除。
   * 内容省略时按 `-1` 处理，兼容开局注入的静态效果。
   */
  duration: number;
  /** 属性调整；已归一化为完整 `Stats`，只有白名单键会是非 0 值。 */
  stats: Stats;
  /** 省略等于 `static`。 */
  mode?: StatusEffectMode;
  /** 只有 static 允许；agent 效果的后果由工具决定。 */
  ops?: readonly StatusEffectOp[];
  /** 参与外观的可见文本；省略表示这条效果看不见。 */
  appearance?: string;
};

/** 谁来结算这一条：引擎按 ops 算，或推理端按 content 判定。 */
export type StatusEffectMode = "static" | "agent";

/** 静态每回合效果：DOT 扣血 `damageAmount`、HOT 回血 `healAmount`；均为固定正整数。 */
export type StatusEffectOp =
  | { kind: "damage"; damageAmount: number }
  | { kind: "heal"; healAmount: number };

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

/** 逐回合效果的读数名：面板读的是「每回合改了什么」。 */
export const STATUS_EFFECT_OP_LABELS: Record<StatusEffectOp["kind"], string> = {
  damage: "每回合伤害",
  heal: "每回合治疗",
};

/** 省略 `mode` 等于 static；物化时统一成显式值，避免等价判定被 `undefined` 干扰。 */
export function statusEffectMode(statusEffect: StatusEffect): StatusEffectMode {
  return statusEffect.mode ?? "static";
}

/** 归一化：缺字段补 0、多余字段丢弃，运行时总是完整 `StatusEffect`。 */
export function toStatusEffect(input: StatusEffectInput): StatusEffect {
  return {
    key: input.key,
    name: input.name,
    content: input.content,
    duration: input.duration ?? PERMANENT_STATUS_EFFECT_DURATION,
    stats: toStats(input.stats),
    mode: input.mode ?? "static",
    ...(input.ops === undefined ? {} : { ops: input.ops.map((op) => ({ ...op })) }),
    ...visibleAppearanceOf(input.appearance),
  };
}

/** 空串与纯空白等于没声明：外观只收真写了这一句的效果。 */
function visibleAppearanceOf(appearance: string | undefined): { appearance?: string } {
  const text = appearance?.trim() ?? "";
  return text.length === 0 ? {} : { appearance: text };
}

/** 这条效果参不参与外观：只此一处判定。 */
export function statusEffectParticipatesInAppearance(statusEffect: StatusEffect): boolean {
  return (statusEffect.appearance ?? "").trim().length > 0;
}

/** 读运行时效果时把缺失/非法的时长按永久处理，老行不会因为没这个字段就卡住推进。 */
export function statusEffectDuration(statusEffect: Pick<StatusEffect, "duration">): number {
  const duration = statusEffect.duration;
  return Number.isInteger(duration) && duration >= PERMANENT_STATUS_EFFECT_DURATION
    ? duration
    : PERMANENT_STATUS_EFFECT_DURATION;
}

/**
 * 全部效果贡献的源属性：逐条只取 `STATUS_EFFECT_STAT_KEYS`。
 *
 * 白名单而不是 `addStats` 的整块相加，是最后一道兜底：即使内容校验被绕过、终值或
 * 智慧混进了 `stats`，也不会从效果这里流出——状态效果只改源属性的口径不靠调用方自觉。
 */
export function statusEffectSources(
  statusEffects: readonly StatusEffect[],
  allowed: readonly StatKey[] = STATUS_EFFECT_STAT_KEYS,
): Stats {
  const total: Stats = { ...EMPTY_STATS };
  for (const statusEffect of statusEffects) {
    const stats = toStats(statusEffect.stats);
    for (const key of allowed) {
      total[key] += stats[key];
    }
  }
  return total;
}

/** 效果剩余时长的可读文本。 */
export function describeStatusEffectDuration(statusEffect: Pick<StatusEffect, "duration">): string {
  const duration = statusEffectDuration(statusEffect);
  if (duration < 0) {
    return "永久";
  }
  return duration === 0 ? "即将消散" : `剩余 ${duration} 回合`;
}

function statusEffectStatsText(statusEffect: StatusEffect): string | undefined {
  const parts = (Object.keys(STAT_LABELS) as StatKey[]).flatMap((key) => {
    const value = statusEffect.stats[key];
    if (value === 0) {
      return [];
    }
    return [`${STAT_LABELS[key]} ${value > 0 ? "+" : ""}${value}`];
  });
  return parts.length === 0 ? undefined : `属性调整：${parts.join("、")}`;
}

function statusEffectOpsText(statusEffect: StatusEffect): string | undefined {
  if (statusEffect.ops === undefined || statusEffect.ops.length === 0) {
    return undefined;
  }
  return statusEffect.ops
    .map((op) => {
      const amount = op.kind === "damage" ? op.damageAmount : op.healAmount;
      return `${STATUS_EFFECT_OP_LABELS[op.kind]} ${amount}`;
    })
    .join("、");
}

/** 单条效果的细节行：名称、内容与声明字段（时长、属性、每回合结算、外观）。 */
export function describeStatusEffect(statusEffect: StatusEffect): string {
  const parts = [describeStatusEffectDuration(statusEffect)];
  const stats = statusEffectStatsText(statusEffect);
  if (stats !== undefined) {
    parts.push(stats);
  }
  const ops = statusEffectOpsText(statusEffect);
  if (ops !== undefined) {
    parts.push(ops);
  }
  const appearance = statusEffect.appearance?.trim();
  if (appearance !== undefined && appearance.length > 0) {
    parts.push(`外观：${appearance}`);
  }
  return `[${statusEffect.name}]${statusEffect.content}（${parts.join("｜")}）`;
}
