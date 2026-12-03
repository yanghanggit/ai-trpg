import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

/** 卡片正面：手牌、牌库、拖拽浮层共用这一份，避免三处各写一遍。 */
export function ItemCardFace({ item }: { item: Item }) {
  return (
    <>
      {item.wornSlot === undefined ? null : <span className="card__worn">穿着</span>}
      <span className="card__kind">{item.kindLabel}</span>
      <span className="card__title">{item.name}</span>
      {item.reads.length === 0 ? null : (
        <span className="card__hint">
          {item.reads.map((read) => `${read.label} ${read.value}`).join(" · ")}
        </span>
      )}
    </>
  );
}
