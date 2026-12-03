import type { GameView } from "../../../features/games/useGameView";

/** 「我」的卡面：和道具卡同一套骨架，只换掉来源。 */
export function SelfCardFace({ name }: { name: string }) {
  return (
    <>
      <span className="card__kind">我</span>
      <span className="card__title">{name}</span>
    </>
  );
}

/**
 * 「我」也是一张牌：在牌库里和道具一样占一个位置，在手牌里出现在当前行。
 *
 * 牌库里的拖拽由外层 sortable 包装负责；这张卡只负责点击开本人明细。
 */
export default function SelfCard({
  name,
  actorId,
  onOpen,
  isNext = false,
  compact = false,
}: {
  name: string;
  actorId: string;
  onOpen: () => void;
  /** 轮到我了：手牌上的「我」卡带亮带与 ▶。 */
  isNext?: boolean;
  compact?: boolean;
}) {
  const classes = ["card", "card--self", compact ? "card--deck" : "", isNext ? "card--now" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={classes}
      aria-label={`我 ${name}`}
      data-actor-id={actorId}
      onClick={onOpen}
    >
      {isNext ? (
        <span className="card__now" title="轮到我">
          ▶
        </span>
      ) : null}
      <SelfCardFace name={name} />
    </button>
  );
}

export type SelfCardItem = GameView["viewer"];
