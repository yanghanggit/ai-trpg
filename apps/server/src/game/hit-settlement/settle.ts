import { evaluateAffixPlugin } from "@ai-trpg/engine/affixes/engine";
import type { AffixActorFacts, AffixPluginContext } from "@ai-trpg/engine/affixes/types";
import { itemDamageOf, mitigateDamage } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { type Stats, toStats } from "@ai-trpg/engine/stats";
import { GameError } from "../errors";
import {
  type Affix,
  type AffixStatRef,
  type AffixTriggerKind,
  observationTemplateAudience,
  staticAffixes,
  triggerAlwaysHits,
} from "../kernel/affixes";

import type { RuleSnapshot } from "../values/rule-snapshot";
import type {
  HitActorSnapshot,
  HitInput,
  HitItemSnapshot,
  HitOutcome,
  HitTemplatedObservation,
  HpEffect,
} from "./types";

/**
 * 结算：纯函数，不读库、不调模型、不读全局规则开关。
 *
 * 减伤只在 `rule-slots/plugins/mitigation.ts` 的 `subtract-block` 插件实现一次，这里的每条伤害路径都调用它；
 * 输出是有序效果列表，逐条落账、不求和。
 */

type StaticContext = {
  /** 出手者的快照属性；`actor.damage` 读其中的 `damage`。 */
  stats: Stats;
  item: HitItemSnapshot;
  affix: Affix;
};

function statValue(context: StaticContext, ref: AffixStatRef, rules: GameplayRules): number {
  if (ref === "actor.damage") {
    return context.stats.damage;
  }
  if (ref === "item.damage") {
    return itemDamageOf(context.item.stats, rules.itemDamage);
  }
  return toStats(context.affix.stats).damage;
}

function actorFacts(snapshot: HitActorSnapshot): AffixActorFacts {
  return {
    stats: snapshot.stats,
    hp: snapshot.hp,
    concealed: snapshot.concealed,
    deathDeclared: snapshot.deathDeclared,
  };
}

/** `{{actor.damage}}` / `{{item.damage}}` / `{{affix.damage}}` / `{{item.name}}`；未知引用属于内容错误。 */
function renderContent(context: StaticContext, content: string, rules: GameplayRules): string {
  return content.replace(/\{\{([^}]+)\}\}/g, (_match, token: string) => {
    const key = token.trim();
    if (key === "item.name") {
      return context.item.name;
    }
    if (key === "actor.damage" || key === "item.damage" || key === "affix.damage") {
      return String(statValue(context, key as AffixStatRef, rules));
    }
    throw new GameError("invalid_state", `词缀文本引用了未知属性: ${key}`);
  });
}

/** 减防、截断、派生效果：所有伤害路径共用的收尾，减伤只在这一次发生。 */
function finish(input: {
  initiator: HitActorSnapshot;
  affected?: HitActorSnapshot;
  rules: RuleSnapshot;
  hit: boolean;
  hasDamageOps: boolean;
  intended: number;
  templatedObservations: readonly HitTemplatedObservation[];
  rendered: readonly string[];
  damageLines: readonly string[];
}): HitOutcome {
  const { initiator, affected, rules } = input;
  if (input.hit && !affected) {
    throw new GameError("invalid_action", "伤害结算需要被影响者");
  }
  const affectedWasDead = affected !== undefined && affected.hp <= 0;
  const mitigated =
    input.hit && affected
      ? mitigateDamage(input.intended, affected.stats, input.rules.switches.mitigation)
      : 0;
  const actual = input.hit && affected && !affectedWasDead ? Math.min(mitigated, affected.hp) : 0;

  const effects: HpEffect[] = [];
  if (input.hit && affected && !affectedWasDead) {
    // 带减防后的值；账本落账时再按剩余生命截断。
    effects.push({
      kind: "damage",
      role: "affected",
      actorId: affected.actorId,
      hpDelta: -mitigated,
    });
  }
  const lifesteal = Math.floor(actual * rules.params.lifestealRate);
  if (lifesteal > 0 && !initiator.deathDeclared) {
    effects.push({
      kind: "heal",
      role: "initiator",
      actorId: initiator.actorId,
      hpDelta: lifesteal,
    });
  }

  return {
    hit: input.hit,
    hasDamageOps: input.hasDamageOps,
    intended: input.intended,
    mitigated,
    actual,
    affectedWasDead,
    effects,
    templatedObservations: input.templatedObservations,
    rendered: input.rendered,
    damageLines: input.damageLines,
  };
}

export function settleHit(input: HitInput): HitOutcome {
  const { action, initiator, item, ambush, rules } = input;
  // `brawl` 不是词缀触发：它没有道具，但仍然走同一条结算，`intended` 取快照 `damage`。
  const trigger: AffixTriggerKind | undefined = action === "brawl" ? undefined : action;
  const context: Omit<StaticContext, "affix"> | undefined = item
    ? { stats: initiator.stats, item }
    : undefined;
  const pluginBase: Omit<AffixPluginContext, "affix"> | undefined =
    item && trigger
      ? {
          trigger,
          initiator: actorFacts(initiator),
          ...(input.affected ? { affected: actorFacts(input.affected) } : {}),
          item: { stats: item.stats },
          rules: rules.switches,
          ambush,
        }
      : undefined;

  let affixDamage = 0;
  let hasDamageOps = false;
  const templatedObservations: HitTemplatedObservation[] = [];
  const rendered: string[] = [];
  const damageLines: string[] = [];

  for (const affix of item && trigger ? staticAffixes(item, trigger) : []) {
    if (!context || !pluginBase) {
      continue;
    }
    const contextForAffix: StaticContext = { ...context, affix };
    const pluginContext: AffixPluginContext = {
      ...pluginBase,
      affix: { stats: toStats(affix.stats) },
    };
    const line = `[${affix.name}]${renderContent(contextForAffix, affix.content, rules.switches)}`;
    let active = false;
    let hasDamage = false;
    for (const op of affix.ops ?? []) {
      if (op.kind === "damage") {
        const result = evaluateAffixPlugin(op, pluginContext);
        if (result.status === "inactive") {
          continue;
        }
        affixDamage += result.damageAmount;
        hasDamageOps = true;
        hasDamage = true;
        active = true;
        continue;
      }
      const observation: HitTemplatedObservation = {
        affixName: affix.name,
        template: op.template,
        audience: observationTemplateAudience(op.visibility),
      };
      // 同一词缀在同一目标上只留最后一条观察；多目标由逐目标结算各自保留。
      const existing = templatedObservations.findIndex(
        (candidate) => candidate.affixName === affix.name,
      );
      if (existing >= 0) {
        templatedObservations[existing] = observation;
      } else {
        templatedObservations.push(observation);
      }
      active = true;
    }
    if (active) {
      rendered.push(line);
    }
    if (hasDamage) {
      damageLines.push(line);
    }
  }

  // `brawl` 恒命中；武器动作看触发表，`use` 只有声明伤害才出命中。
  const hit = trigger === undefined ? true : triggerAlwaysHits(trigger) || hasDamageOps;
  const intended = (action === "brawl" ? initiator.stats.damage : 0) + affixDamage;

  return finish({
    initiator,
    ...(input.affected ? { affected: input.affected } : {}),
    rules: input.rules,
    hit,
    hasDamageOps,
    intended,
    templatedObservations,
    rendered,
    damageLines,
  });
}

/** agent 追加的伤害：数值由推理端给出，减防仍在引擎发生一次。 */
export function settleAdditionalHitDamage(input: {
  initiator: HitActorSnapshot;
  affected: HitActorSnapshot;
  rawDamage: number;
  rules: RuleSnapshot;
}): HitOutcome {
  return finish({
    initiator: input.initiator,
    affected: input.affected,
    rules: input.rules,
    hit: true,
    hasDamageOps: true,
    intended: Math.max(0, input.rawDamage),
    templatedObservations: [],
    rendered: [],
    damageLines: [],
  });
}
