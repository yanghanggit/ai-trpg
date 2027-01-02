import { ActionCardFace } from "./ActionCard";
import { type Card, unhandledCard } from "./card";
import { EffectCardFace } from "./EffectCard";
import { ItemCardFace } from "./ItemCard";

/**
 * 一张牌的正面：一个牌种一段。
 *
 * 显示只有这一个分派点——手牌、牌库、拖动占位、跟着指针的浮层都画它，
 * 所以加牌种不必去四处找「哪里还漏了一张脸」。数据与操作在 `card.ts`。
 */
export function CardFace({ card }: { card: Card }) {
  switch (card.type) {
    case "item":
      return <ItemCardFace item={card.item} />;
    case "action":
      return <ActionCardFace action={card.action} source={card.source} />;
    case "effect":
      return <EffectCardFace effect={card.effect} />;
    default:
      return unhandledCard(card);
  }
}
