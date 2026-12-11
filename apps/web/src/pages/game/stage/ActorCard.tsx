import { useDroppable } from "@dnd-kit/core";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { StageActor } from "../actors/actorLabel";
import { NpcCardFace } from "../deck/NpcCard";
import { PlayerCardFace, type WornSlot, wornSummary } from "../deck/PlayerCard";
import { actorTargetDropId, PLAYER_CARD_DROP_ID } from "./dropIntent";
import type { StageSlot } from "./useStageLayout";

/**
 * 画布上的一张在场卡：自己的那张是换装落点，别人的是说话与耳语的落点。
 * 位置由页面给，这里只管摆。
 */
export default function ActorCard({
  actor,
  label,
  point,
  dragging,
  embedded,
  viewerName,
  worn,
  dropReady,
  onPointerDown,
  onOpen,
}: {
  actor: StageActor;
  /** 卡面上的称呼（`#3 掌柜的`）。 */
  label: string;
  /** 卡心落在世界坐标哪一点。 */
  point: StageSlot;
  /** 正被我拖着：跟手，投影加深。 */
  dragging: boolean;
  /** 这一趟已嵌在卡槽里：卡面下沉一道阴影。 */
  embedded: boolean;
  /** 自己那张卡上的名字：投影里给的就是我认得的那个。 */
  viewerName: string;
  /** 三个槽的读数，只有自己那张卡画。 */
  worn: readonly WornSlot[];
  /** 手牌里那张能穿：落到自己身上就穿。 */
  dropReady: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpen: () => void;
}) {
  /** 落到自己身上 = 穿上。 */
  const playerDrop = useDroppable({ id: PLAYER_CARD_DROP_ID, disabled: !actor.self });
  /** 落到别人身上 = 给这个人说话。自己的卡不接：目标名单里本就没有自己。 */
  const dialogueDrop = useDroppable({
    id: actorTargetDropId(actor.actorId),
    data: { dialogue: { token: actor.token } },
    disabled: actor.self,
  });
  const attach = (node: HTMLButtonElement | null) => {
    playerDrop.setNodeRef(node);
    dialogueDrop.setNodeRef(node);
  };
  const over = actor.self ? playerDrop.isOver && dropReady : dialogueDrop.isOver;
  const classes = [
    "card actor-card",
    actor.self ? "card--player actor-card--player" : "",
    actor.alive ? "" : "card--faded",
    dragging ? "actor-card--dragging" : "",
    embedded ? "actor-card--embedded" : "",
    over ? "actor-card--drop" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={attach}
      type="button"
      className={classes}
      // 卡始终正放（倾角是 `.card` 那套骨架的读数，这里给 0）。
      style={
        { left: point.x, top: point.y, zIndex: point.z, "--stack-tilt": "0deg" } as CSSProperties
      }
      aria-label={actor.self ? `主角 ${viewerName}（${wornSummary(worn)}）` : `NPC ${label}`}
      data-actor-id={actor.actorId}
      onPointerDown={onPointerDown}
      onClick={onOpen}
    >
      {/* 玩家与 NPC 同一张卡，只多底下那三个槽的图标。 */}
      {actor.self ? <PlayerCardFace name={viewerName} worn={worn} /> : <NpcCardFace name={label} />}
    </button>
  );
}
