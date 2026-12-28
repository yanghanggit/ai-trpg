import { type Stats, toStats } from "@ai-trpg/engine/stats";
import type { ActionKind, HeldActionKind, SlotActionKind } from "./actor-action";
import type { MessageAudience } from "./audience";
import type { ObservationTemplate } from "./observation-template";

/**
 * 词缀：短名字 + 一段规则文本，按触发舞台挂在道具上。
 *
 * `mode` 省略等于 `static`：由引擎按 `ops` 纯计算，必然出结果；
 * `agent` 交给推理端判定，允许携带条件、能做工具允许的任何追加。
 */
export type AffixMode = "static" | "agent";

/**
 * 词缀可引用的 `Stats.damage`，按宿主限定：`actor.damage` 取出手者快照的 `damage`（结算期现算），
 * `item.damage` 取承载道具的 `damage` 终值，`affix.damage` 取词缀自己的局部 `stats`。
 */
export type AffixStatRef = "actor.damage" | "item.damage" | "affix.damage";

/** 一次静态伤害贡献：常量或属性引用（可乘系数）。多条词缀的求和由结算统一做。 */
export type DamageAmount = number | { ref: AffixStatRef; factor?: number };

/**
 * 静态词缀可读取的引擎事实。
 *
 * 它不是内容层的自由条件：只有引擎已经能判定的状态才能进来，目前只有伏击。
 */
export const AFFIX_CONDITIONS = ["ambush"] as const;

export type AffixCondition = (typeof AFFIX_CONDITIONS)[number];

/** 观察模板的可见范围是内容字段（`stage` / `target`）；运行时归到受众词表（`stage` / `private`）。 */
export function observationTemplateAudience(
  visibility: "stage" | "target" | undefined,
): MessageAudience {
  return visibility === "target" ? "private" : "stage";
}

/** 静态词缀的指令；`observe` 用分段模板渲染后写舞台记忆与观察。 */
export type AffixOp =
  | { kind: "damage"; damageAmount: DamageAmount; when?: AffixCondition }
  | { kind: "observe"; template: ObservationTemplate; visibility?: "stage" | "target" };

export type Affix = {
  key: string;
  name: string;
  /** static：渲染模板；agent：规则原文。 */
  content: string;
  /** 省略等于 `static`。 */
  mode?: AffixMode;
  /** 局部属性块；只供本词缀表达式与渲染读取，不进入角色或道具的属性合成。 */
  stats?: Partial<Stats>;
  /** 只有 static 允许；agent 词缀的效果由工具决定。 */
  ops?: readonly AffixOp[];
};

/**
 * 道具能触发的动作。新增一个触发只在这里加一项：类型、内容校验、归一化与道具派发
 * 都从这份清单派生，不再逐处适配。
 */
export const AFFIX_TRIGGER_KINDS = ["strike", "cleave", "use", "fit"] as const satisfies readonly (
  | SlotActionKind
  | HeldActionKind
  | "fit"
)[];

export type AffixTriggerKind = (typeof AFFIX_TRIGGER_KINDS)[number];

/** 会造出一次命中的动作；`use` 只在声明了伤害 op 时命中。 */
export type HitAction = Extract<ActionKind, "strike" | "cleave" | "use" | "brawl">;

/** 道具按触发舞台声明的词缀；空列表等于该触发不可用。 */
export type AffixesByTriggerKind = Partial<Record<AffixTriggerKind, readonly Affix[]>>;

/** 一次静态结算的结构化事实；有角色目标时带 `targetActorId`，否则是无目标条目。 */
export type AffixStaticEntry = Readonly<{
  targetActorId?: string;
  /** 本条目生效的静态词缀文本行。 */
  lines: readonly string[];
  hasDamage: boolean;
  hit: boolean;
  /** 减防前伤害。 */
  intendedDamage: number;
  /** 减防后、扣血前伤害。 */
  mitigatedDamage: number;
  /** 按剩余生命截断后的实际扣血。 */
  dealtDamage: number;
  targetDied: boolean;
  /** 受击前目标已倒下。 */
  alreadyDead: boolean;
}>;

/** 静态结算交给推理端的事实；多目标每个目标一条。 */
export type AffixStaticResult = Readonly<{
  entries: readonly AffixStaticEntry[];
}>;

/** 落账之后该补一次词缀判定：哪个动作、什么触发、静态阶段已经造成了什么。 */
export type AffixFollowUp = {
  actorId: string;
  itemId: string;
  trigger: AffixTriggerKind;
  /** 这次动作作用到的角色；单体动作一项，多目标一份名单。 */
  targetActorIds?: readonly string[];
  defaultFeedback: string;
  /** 静态结算事实。 */
  staticResult?: AffixStaticResult;
};

/** 一次触发指向什么：`actor` 才吃命中，`anchor` 只落在可交互锚点上。 */
export type AffixTargetKind = "actor" | "stage" | "anchor";

/**
 * 每个触发的形状：能指向哪些目标、没有伤害 op 时是否也出一次命中。
 *
 * 派发端与内容校验都读这张表，不按触发名写分支：新增触发只补一行。
 */
export const AFFIX_TRIGGER_RULES = {
  strike: { targets: ["actor"], alwaysHits: true },
  cleave: { targets: ["actor"], alwaysHits: true },
  use: { targets: ["actor", "stage", "anchor"], alwaysHits: false },
  fit: { targets: ["anchor"], alwaysHits: false },
} as const satisfies Record<
  AffixTriggerKind,
  { targets: readonly AffixTargetKind[]; alwaysHits: boolean }
>;

/** 这个触发能否指向角色：决定它能不能声明伤害 op。 */
export function triggerTargetsActor(trigger: AffixTriggerKind): boolean {
  return (AFFIX_TRIGGER_RULES[trigger].targets as readonly AffixTargetKind[]).includes("actor");
}

/** 这个触发没有伤害 op 时是否也出一次命中。 */
export function triggerAlwaysHits(trigger: AffixTriggerKind): boolean {
  return AFFIX_TRIGGER_RULES[trigger].alwaysHits;
}

/** 省略 `mode` 等于 static；物化时统一成显式值，避免等价判定被 `undefined` 干扰。 */
export function affixMode(affix: Affix): AffixMode {
  return affix.mode ?? "static";
}

function normalizeAffix(affix: Affix): Affix {
  return {
    ...affix,
    mode: affixMode(affix),
    ...(affix.stats === undefined ? {} : { stats: toStats(affix.stats) }),
  };
}

/** 归一化词缀表：空列表等同于未声明，避免 `[]` 与 `undefined` 参与等价判定。 */
export function normalizeAffixesByTriggerKind(
  affixes: AffixesByTriggerKind | undefined,
): AffixesByTriggerKind {
  const result: AffixesByTriggerKind = {};
  for (const trigger of AFFIX_TRIGGER_KINDS) {
    const list = affixes?.[trigger];
    if (list && list.length > 0) {
      result[trigger] = list.map(normalizeAffix);
    }
  }
  return result;
}

export function affixesFor(
  item: { affixes: AffixesByTriggerKind },
  trigger: AffixTriggerKind,
): readonly Affix[] {
  return item.affixes[trigger] ?? [];
}

/** 身上哪几件道具声明了这个触发；名单只由道具自己的词缀决定。 */
export function itemsWithTrigger<T extends { affixes: AffixesByTriggerKind }>(
  items: readonly T[],
  trigger: AffixTriggerKind,
): T[] {
  return items.filter((item) => hasAffixesFor(item, trigger));
}

export function hasAffixesFor(
  item: { affixes: AffixesByTriggerKind },
  trigger: AffixTriggerKind,
): boolean {
  return affixesFor(item, trigger).length > 0;
}

export function agentAffixes(
  item: { affixes: AffixesByTriggerKind },
  trigger: AffixTriggerKind,
): readonly Affix[] {
  return affixesFor(item, trigger).filter((affix) => affixMode(affix) === "agent");
}

export function staticAffixes(
  item: { affixes: AffixesByTriggerKind },
  trigger: AffixTriggerKind,
): readonly Affix[] {
  return affixesFor(item, trigger).filter((affix) => affixMode(affix) === "static");
}
