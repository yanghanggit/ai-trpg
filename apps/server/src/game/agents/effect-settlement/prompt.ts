import { STAT_LABELS } from "@ai-trpg/engine/stats";
import type { StatusEffect } from "../../kernel/status-effects";
import type { StatusEffectTick } from "../../status-effects/tick";
import { EFFECT_SETTLEMENT_TOOL_NAMES } from "./tool-names";

/** 宿主的内部读数：判断轻重用。 */
export type EffectSettlementHost = {
  hp: number;
  maxHp: number;
  /** 源属性现值：本体 + 穿戴 + 已在身上的效果。 */
  strengths: { strength: number; agility: number };
  /** 终值现值：穿戴现算。 */
  finals: { damage: number; block: number };
};

/** 结算端的宪法：引擎级常量，不读世界内容。 */
export const EFFECT_SETTLEMENT_SYSTEM_PROMPT = `你是回合制的结算端，负责把已经挂上的状态效果按规则文本落实。

- 只输出工具调用，不写正文。
- 这几条是外挂状态，不是这个人的天性：只落它们自己的规则，不顺手替他写人物设定。
- 只执行规则文本里写了的事：文本说它顶掉什么，就顶掉什么；没写的不要补。
- 不判数值、不改属性、不替角色做决定，也不评价角色。
- 判定不成立就什么都不做。`;

function describeTick(tick: StatusEffectTick): string {
  const scope = tick.expired
    ? `时长 ${tick.durationBefore} → ${tick.durationAfter}，本回合到期`
    : tick.applied
      ? `时长 ${tick.durationBefore} → ${tick.durationAfter}`
      : "已经到期，本回合不再生效";
  return `- [${tick.effectName}] ${tick.content}｜${scope}`;
}

function describeEffect(effect: StatusEffect, duration: number): string {
  return `- [${effect.name}] ${effect.content}（key：${effect.key}，剩余 ${duration}）`;
}

/** 这一回合算出来的结果 + 当事人此刻身上有什么；结果先给，省得它从文案反推。 */
export function buildEffectSettlementPrompt(input: {
  actorName: string;
  stageName: string;
  /** 这一回合所有被结算的效果，含本回合到期的。 */
  ticks: readonly StatusEffectTick[];
  effects: readonly StatusEffect[];
  host: EffectSettlementHost;
  terminalToolName: string;
}): string {
  return `# 状态效果结算

这一回合的时长与数值后果已经算完并提交；你只执行标记为推理的那几条，用工具追加后果。

## 这一回合算出来的
${input.ticks.map(describeTick).join("\n")}

## 当事人身上此刻的效果
${input.effects.length === 0 ? "无" : input.effects.map((effect) => describeEffect(effect, effect.duration)).join("\n")}

## 结算对象
当事人：${input.actorName}
HP ${input.host.hp}/${input.host.maxHp}｜${STAT_LABELS.strength} ${input.host.strengths.strength}｜${STAT_LABELS.agility} ${input.host.strengths.agility}｜${STAT_LABELS.damage} ${input.host.finals.damage}｜${STAT_LABELS.block} ${input.host.finals.block}（现值，已含穿戴与在场效果）
此处：${input.stageName}

## 规则

- **依据**：只按每条效果自己的规则文本判断，同义与上下位都算，但不加文本里没有的条件。
- **动手**：${EFFECT_SETTLEMENT_TOOL_NAMES.remove} 只填 key，键从「当事人身上此刻的效果」里选；名字与文本由引擎写。
- **范围**：只动当事人自己身上的效果，不写别人的账。
- **读数**：上面的数值只用来判断轻重，不写进任何文本；后果只能通过工具落账。
- **终结**：无论移不移除，必调 ${input.terminalToolName}。`;
}
