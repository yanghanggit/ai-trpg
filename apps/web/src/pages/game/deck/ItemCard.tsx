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

/**
 * 一件道具的卡：手牌里是大卡，牌库里是小一档的紧凑卡；点击开现有道具浮窗。
 *
 * 牌库的拖拽由外层 `DeckDialog` 的 sortable 包装负责，这张卡只管「长什么样、点了做什么」。
 */
export default function ItemCard({
  item,
  onOpen,
  compact = false,
}: {
  item: Item;
  onOpen: () => void;
  compact?: boolean;
}) {
  const classes = ["card", "card--item", compact ? "card--deck" : ""].filter(Boolean).join(" ");

  return (
    <button
      type="button"
      className={classes}
      aria-label={`${item.kindLabel} ${item.name}`}
      onClick={onOpen}
    >
      <ItemCardFace item={item} />
    </button>
  );
}
