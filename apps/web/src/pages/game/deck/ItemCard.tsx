import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

/**
 * 道具的正面。
 *
 * 只有这一个牌种这么画；手牌、牌库、占位与浮层都经 `CardFace` 走到这里，
 * 所以卡面上加一行只需改这一处。
 */
export function ItemCardFace({ item }: { item: Item }) {
  return (
    <>
      {item.wornSlot === undefined ? null : <span className="card__worn">穿着</span>}
      <span className="card__kind">{item.kindLabel}</span>
      <span className="card__title">{item.name}</span>
    </>
  );
}
