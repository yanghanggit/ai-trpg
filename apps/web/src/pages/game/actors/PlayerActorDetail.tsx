import { useDroppable } from "@dnd-kit/core";
import type { ApiFailure } from "../../../api/describeApiError";
import type { GameView } from "../../../features/games/useGameView";
import { ACTOR_PORTRAIT_DROP_ID } from "../stage/dropIntent";
import ActorBody from "./ActorBody";
import ActorSheet from "./ActorSheet";
import { ActorPortrait } from "./Portrait";

type Item = GameView["viewer"]["items"][number];

/**
 * 玩家这一份角色详情（投影里的 `self`）：同层大面板，不是模态。
 *
 * 立绘区是换装的落点：手牌拖进来是穿上，身上的件拖回手牌是脱下。两种都直接落账，
 * 这里不留草稿，属性与手牌都读服务端的结果。
 */
export default function PlayerActorDetail({
  view,
  activeItem,
  activeWorn,
  pending,
  blocked,
  blockNote,
  wornReason,
  error,
  onOpenItem,
  onClose,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 正在拖的那件已装备件；没有拖拽时为 null。 */
  activeWorn: Item | null;
  /** 这一身改过、还等着交出去；交出去在右下那颗键上。 */
  pending: boolean;
  /** 此刻能不能动（回合 / 提交中 / 内容没声明）：理由由页面算好，这里只管挡。 */
  blocked: boolean;
  /** 挡住拖放的理由；只有内容没声明换装时才念给玩家。 */
  blockNote: string | null;
  /** 挡住「卸下」的理由；`null` 就是能动。 */
  wornReason: string | null;
  error: ApiFailure | null;
  /** 点开身上的一件；关掉退回来还是这一层。 */
  onOpenItem: (item: Item) => void;
  onClose: () => void;
}) {
  const self = view.stage.actors.find((actor) => actor.self);
  const { setNodeRef, isOver } = useDroppable({ id: ACTOR_PORTRAIT_DROP_ID });
  const slot = activeItem?.wearableSlot;
  const wearable = slot !== undefined;
  const hot = isOver && !blocked && wearable;
  const hint = hintOf({ activeWorn, activeItem, blocked, blockNote, pending, hot, slot });

  return (
    <ActorSheet
      kind="主角"
      name={view.viewer.name}
      note="角色详情"
      onClose={onClose}
      side={
        <>
          <div
            ref={setNodeRef}
            className={`detail-art${hot ? " detail-art--over" : ""}`}
            role="img"
            aria-label="立绘预留"
          >
            <ActorPortrait kind="主角" name={view.viewer.name} />
            {/* 只是标记，不是按钮。 */}
            {pending ? (
              <span className="detail-art__pending" aria-hidden="true">
                !
              </span>
            ) : null}
          </div>
          {hint === null ? null : (
            <p className={`actor-hint${hot ? " actor-hint--hot" : ""}`}>{hint}</p>
          )}
          {error === null ? null : (
            <p
              className={`form-error${error.kind === "rejected" ? " form-error--note" : ""}`}
              role="alert"
            >
              {error.message}
            </p>
          )}
        </>
      }
    >
      <ActorBody
        sheet={view.viewer}
        // 自己的效果全画：没进外观的那些，同样是发生在自己身上的事。
        effects={view.viewer.statusEffects}
        token={self?.token ?? null}
        form={self?.form ?? null}
        appearance={view.viewer.appearance}
        worn={{ onOpen: onOpenItem, drag: { blockedReason: wornReason } }}
      />
    </ActorSheet>
  );
}

/** 立绘下面那一句：此刻该把什么拖到哪儿，或者为什么拖不动。 */
function hintOf({
  activeWorn,
  activeItem,
  blocked,
  blockNote,
  pending,
  hot,
  slot,
}: {
  activeWorn: Item | null;
  activeItem: Item | null;
  blocked: boolean;
  blockNote: string | null;
  pending: boolean;
  hot: boolean;
  slot: Item["wearableSlot"];
}): string | null {
  if (activeWorn !== null) {
    return "松手落到手牌上，就把它放回手牌";
  }
  if (blocked) {
    return blockNote;
  }
  if (pending) {
    return "这一身还没交出去";
  }
  if (activeItem === null) {
    return "把手牌拖到立绘区换上；把身上的卡拖回手牌脱下";
  }
  if (slot === undefined) {
    return "这件穿不上";
  }
  return hot ? "松手，换上" : `拖到这里换上 · ${slot.label}`;
}
