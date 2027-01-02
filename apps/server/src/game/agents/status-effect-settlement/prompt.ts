import { STAT_LABELS } from "@ai-trpg/engine/stats";
import type { StatusEffect } from "../../kernel/status-effects";
import type { WorldState } from "../../kernel/world-state";
import type { StatusEffectTick } from "../../status-effects/tick";
import { worldFunctionPrompt } from "../world-function";
import { STATUS_EFFECT_SETTLEMENT_TOOL_NAMES } from "./tool-names";

/** 宿主的内部读数：判断轻重用。 */
export type StatusEffectSettlementHost = {
  hp: number;
  maxHp: number;
  /** 源属性现值：本体 + 穿戴 + 已在身上的效果。 */
  strengths: { strength: number; agility: number };
  /** 终值现值：穿戴现算。 */
  finals: { damage: number; block: number };
};

/** 状态效果结算的宪法：建局时装配好的完整文本。 */
export function buildStatusEffectSettlementSystemPrompt(world: WorldState): string {
  return worldFunctionPrompt(world, "statusEffectSettlement");
}

function describeTick(tick: StatusEffectTick): string {
  const scope = tick.expired
    ? `时长 ${tick.durationBefore} → ${tick.durationAfter}，本回合到期`
    : tick.applied
      ? `时长 ${tick.durationBefore} → ${tick.durationAfter}`
      : "已经到期，本回合不再生效";
  return `- [${tick.statusEffectName}] ${tick.content}｜${scope}`;
}

function describeHeldStatusEffect(statusEffect: StatusEffect, duration: number): string {
  return `- [${statusEffect.name}] ${statusEffect.content}（key：${statusEffect.key}，剩余 ${duration}）`;
}

/** 这一回合算出来的结果 + 当事人此刻身上有什么；结果先给，省得它从文案反推。 */
export function buildStatusEffectSettlementPrompt(input: {
  actorName: string;
  stageName: string;
  /** 这一回合所有被结算的效果，含本回合到期的。 */
  ticks: readonly StatusEffectTick[];
  statusEffects: readonly StatusEffect[];
  host: StatusEffectSettlementHost;
  terminalToolName: string;
}): string {
  return `# 状态效果结算

这一回合的时长与数值后果已经算完并提交；你只执行标记为推理的那几条，用工具追加后果。

## 这一回合算出来的
${input.ticks.map(describeTick).join("\n")}

## 当事人身上此刻的效果
${input.statusEffects.length === 0 ? "无" : input.statusEffects.map((statusEffect) => describeHeldStatusEffect(statusEffect, statusEffect.duration)).join("\n")}

## 结算对象
当事人：${input.actorName}
HP ${input.host.hp}/${input.host.maxHp}｜${STAT_LABELS.strength} ${input.host.strengths.strength}｜${STAT_LABELS.agility} ${input.host.strengths.agility}｜${STAT_LABELS.damage} ${input.host.finals.damage}｜${STAT_LABELS.block} ${input.host.finals.block}（现值，已含穿戴与在场效果）
此处：${input.stageName}

## 规则

- **动手**：${STATUS_EFFECT_SETTLEMENT_TOOL_NAMES.remove} 只填 key，键从「当事人身上此刻的效果」里选；名字与文本由引擎写。
- **读数**：上面的数值只用来判断轻重，不写进任何文本；后果只能通过工具落账。
- **终结**：无论移不移除，必调 ${input.terminalToolName}。`;
}
