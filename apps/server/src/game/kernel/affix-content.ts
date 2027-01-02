import { itemDamageOf } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { type Stats, toStats } from "@ai-trpg/engine/stats";
import { GameError } from "../errors";
import type { Affix, AffixStatRef } from "./affixes";

export type AffixContentInput = {
  /** 出手者的结算读数；`actor.damage` 读它。 */
  stats: Stats;
  item: { name: string; stats: Stats };
  affix: Affix;
  rules: GameplayRules;
};

function statValue(input: AffixContentInput, ref: AffixStatRef): number {
  if (ref === "actor.damage") {
    return input.stats.damage;
  }
  if (ref === "item.damage") {
    return itemDamageOf(input.item.stats, input.rules.itemDamage);
  }
  return toStats(input.affix.stats).damage;
}

/**
 * 渲染词缀文本里的 `{{actor.damage}}` / `{{item.damage}}` / `{{affix.damage}}` / `{{item.name}}`。
 *
 * 结算与自身详情共用这一份；未知引用属于内容错误，直接报错而不是原样留下占位符。
 */
export function renderAffixContent(input: AffixContentInput): string {
  return input.affix.content.replace(/\{\{([^}]+)\}\}/g, (_match, token: string) => {
    const key = token.trim();
    if (key === "item.name") {
      return input.item.name;
    }
    if (key === "actor.damage" || key === "item.damage" || key === "affix.damage") {
      return String(statValue(input, key as AffixStatRef));
    }
    throw new GameError("invalid_state", `词缀文本引用了未知属性: ${key}`);
  });
}
