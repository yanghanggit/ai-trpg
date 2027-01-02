import { useDroppable } from "@dnd-kit/core";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { StageActor } from "../actors/actorLabel";
import { statusEffectSummary, type WornSlot, wornSlotsOf, wornSummary } from "../deck/CardFoot";
import { NpcCardFace } from "../deck/NpcCard";
import { SelfCardFace } from "../deck/SelfCard";
import { actorTargetDropId, SELF_CARD_DROP_ID } from "./dropIntent";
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
  selfWorn,
  fullInfo,
  dropReady,
  onPointerDown,
  onOpen,
}: {
  actor: StageActor;
  /** 卡面上的称呼（`3 掌柜的`）。 */
  label: string;
  /** 卡心落在世界坐标哪一点。 */
  point: StageSlot;
  /** 正被我拖着：跟手，投影加深。 */
  dragging: boolean;
  /** 这一趟已嵌在卡槽里：卡面下沉一道阴影。 */
  embedded: boolean;
  /** 自己那张卡上的名字：投影里给的就是我认得的那个。 */
  viewerName: string;
  /** 自己那张卡：三个槽的读数，含还没交出去的换装。 */
  selfWorn: readonly WornSlot[];
  /** 「NPC 角色详情显示完整信息」：别人的卡也画那条读数，与主角同一套。 */
  fullInfo: boolean;
  /** 手牌里那张能穿：落到自己身上就穿。 */
  dropReady: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpen: () => void;
}) {
  /** 落到自己身上 = 穿上。 */
  const selfDrop = useDroppable({ id: SELF_CARD_DROP_ID, disabled: !actor.self });
  /** 落到别人身上 = 给这个人说话。自己的卡不接：目标名单里本就没有自己。 */
  const dialogueDrop = useDroppable({
    id: actorTargetDropId(actor.actorId),
    data: { dialogue: { signatureSeq: actor.signatureSeq } },
    disabled: actor.self,
  });
  const attach = (node: HTMLButtonElement | null) => {
    selfDrop.setNodeRef(node);
    dialogueDrop.setNodeRef(node);
  };
  const over = actor.self ? selfDrop.isOver && dropReady : dialogueDrop.isOver;
  const classes = [
    "card actor-card",
    actor.self ? "card--self actor-card--self" : "",
    actor.alive ? "" : "card--faded",
    dragging ? "actor-card--dragging" : "",
    embedded ? "actor-card--embedded" : "",
    over ? "actor-card--drop" : "",
  ]
    .filter(Boolean)
    .join(" ");

  // 别人的卡面与面板同开同关：完整信息关着时，一条读数都不画。
  const worn = actor.self ? selfWorn : fullInfo ? wornSlotsOf(actor.sheet) : [];
  const statusEffects = actor.self || fullInfo ? actor.sheet.statusEffects.length : 0;
  const who = actor.self ? `主角 ${viewerName}` : `NPC ${label}`;
  // 图标读不出来：穿戴与效果个数都得进名字里，否则只剩一段没有出处的图形。
  const reads = [
    worn.length === 0 ? null : wornSummary(worn),
    statusEffects === 0 ? null : statusEffectSummary(statusEffects),
  ]
    .filter((read) => read !== null)
    .join("；");

  return (
    <button
      ref={attach}
      type="button"
      className={classes}
      // 卡始终正放（倾角是 `.card` 那套骨架的读数，这里给 0）。
      style={
        { left: point.x, top: point.y, zIndex: point.z, "--stack-tilt": "0deg" } as CSSProperties
      }
      aria-label={reads === "" ? who : `${who}（${reads}）`}
      data-actor-id={actor.actorId}
      onPointerDown={onPointerDown}
      onClick={onOpen}
    >
      {/* 自己与 NPC 同一张卡，只差类别那一行与底下那条读数画不画穿戴。 */}
      {actor.self ? (
        <SelfCardFace name={viewerName} worn={worn} statusEffects={statusEffects} />
      ) : (
        <NpcCardFace name={label} worn={worn} statusEffects={statusEffects} />
      )}
    </button>
  );
}
