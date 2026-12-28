import { useDroppable } from "@dnd-kit/core";
import type { ApiFailure } from "../../../api/describeApiError";
import { selfLabelOf } from "../../../features/games/actorName";
import type { GameView } from "../../../features/games/useGameView";
import { ACTOR_PORTRAIT_DROP_ID } from "../stage/dropIntent";
import ActorBody from "./ActorBody";
import ActorSheet from "./ActorSheet";
import { ActorPortrait } from "./Portrait";

type Item = GameView["viewer"]["items"][number];

/**
 * 自己这一份角色详情（投影里的 `self`）：同层大面板，不是模态。
 *
 * 立绘区与装备槽都是换装的落点：手牌拖进立绘或同槽的装备槽是穿上，身上的件拖回手牌
 * 是脱下。属性与手牌读服务器草稿的预览结果。
 */
export default function SelfActorDetail({
  view,
  activeItem,
  pending,
  blocked,
  wornReason,
  error,
  onOpenItem,
  onClose,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 草稿有净变化，待确认。 */
  pending: boolean;
  /** 此刻能不能动（回合 / 提交中 / 内容没声明）：不动时立绘不亮。 */
  blocked: boolean;
  /** 挡住「卸下」的理由；`null` 就是能动。 */
  wornReason: string | null;
  error: ApiFailure | null;
  /** 点开身上的一件；关掉退回来还是这一层。 */
  onOpenItem: (item: Item) => void;
  onClose: () => void;
}) {
  const self = view.stage.actors.find((actor) => actor.self);
  const selfLabel = selfLabelOf(view);
  const { setNodeRef, isOver } = useDroppable({ id: ACTOR_PORTRAIT_DROP_ID });
  // 拖着能穿的牌停在立绘上：描边亮起来，松手就是穿上。
  const hot = isOver && !blocked && activeItem?.wearableSlot !== undefined;
  // 当前拖动牌可落入的槽位。
  const activeSlot = blocked ? null : (activeItem?.wearableSlot?.key ?? null);

  return (
    <ActorSheet
      kind="主角"
      name={selfLabel}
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
            <ActorPortrait name={selfLabel} />
            {/* 只是标记，不是按钮。 */}
            {pending ? (
              <span className="detail-art__pending" aria-hidden="true">
                !
              </span>
            ) : null}
          </div>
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
        alive={self?.alive ?? true}
        form={self?.form ?? null}
        appearance={view.viewer.appearance}
        worn={{
          onOpen: onOpenItem,
          drag: { blockedReason: wornReason },
          drop: { activeSlot },
        }}
      />
    </ActorSheet>
  );
}
