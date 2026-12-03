import type { GameView } from "../../../features/games/useGameView";

/**
 * 「我」的卡面：和道具卡同一套骨架，类别写「主角」。
 *
 * 身上穿着几件不另做一张清单，只压一个「穿戴 n」胶囊；有穿戴时用强调色，
 * 一眼能看出这个人现在是不是披挂齐了。
 */
export function SelfCardFace({ name, wearCount = 0 }: { name: string; wearCount?: number }) {
  return (
    <>
      <span className="card__kind">主角</span>
      <span className="card__title">{name}</span>
      <span className={`card__wear${wearCount > 0 ? " card__wear--on" : ""}`}>
        穿戴 {wearCount}
      </span>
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
  wearCount = 0,
  onOpen,
  isNext = false,
  compact = false,
}: {
  name: string;
  actorId: string;
  wearCount?: number;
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
      aria-label={`主角 ${name}`}
      data-actor-id={actorId}
      onClick={onOpen}
    >
      {isNext ? (
        <span className="card__now" title="轮到我">
          ▶
        </span>
      ) : null}
      <SelfCardFace name={name} wearCount={wearCount} />
    </button>
  );
}

export type SelfCardItem = GameView["viewer"];
