import type { AffixTriggerKind } from "../kernel/affixes";

/** 词缀可能指向的目标类别；伤害 op 只能落在角色上。 */
export type AffixTargetKind = "actor" | "stage" | "scenery";

type AffixTriggerRule = {
  /** 能否指向角色；不能指向角色的触发不能声明伤害，观察模板也不能只写给目标。 */
  canTargetActor: boolean;
  /** 没有伤害 op 时是否也出一次命中。 */
  alwaysHits: boolean;
};

/**
 * 词缀触发的动作语义：内容校验、结算命中与 `use` 的伤害目标限制都读这一份。
 * 新增触发漏写会编译失败。
 */
export const AFFIX_TRIGGER_RULES = {
  strike: { canTargetActor: true, alwaysHits: true },
  cleave: { canTargetActor: true, alwaysHits: true },
  use: { canTargetActor: true, alwaysHits: false },
  fit: { canTargetActor: false, alwaysHits: false },
} as const satisfies Record<AffixTriggerKind, AffixTriggerRule>;

export function triggerTargetsActor(trigger: AffixTriggerKind): boolean {
  return AFFIX_TRIGGER_RULES[trigger].canTargetActor;
}

export function triggerAlwaysHits(trigger: AffixTriggerKind): boolean {
  return AFFIX_TRIGGER_RULES[trigger].alwaysHits;
}

/** 伤害 op 的目标约束：只有能指角色的触发允许伤害，且只能落在角色上。 */
export function triggerDamageAllowedAt(
  trigger: AffixTriggerKind,
  target: AffixTargetKind,
): boolean {
  return target === "actor" && triggerTargetsActor(trigger);
}
