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
  /** 这一身改过、还等着交出去；交出去在右下那颗键上。 */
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
  const { setNodeRef, isOver } = useDroppable({ id: ACTOR_PORTRAIT_DROP_ID });
  // 拖着能穿的牌停在立绘上：描边亮起来，松手就是穿上。
  const hot = isOver && !blocked && activeItem?.wearableSlot !== undefined;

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
            <ActorPortrait name={view.viewer.name} />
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
        token={self?.token ?? null}
        form={self?.form ?? null}
        appearance={view.viewer.appearance}
        worn={{ onOpen: onOpenItem, drag: { blockedReason: wornReason } }}
      />
    </ActorSheet>
  );
}
