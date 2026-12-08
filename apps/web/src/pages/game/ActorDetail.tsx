import { useDroppable } from "@dnd-kit/core";
import type { ApiFailure } from "../../api/describeApiError";
import type { GameView } from "../../features/games/useGameView";
import ActorSheet from "./ActorSheet";
import { ActorPortrait } from "./Portrait";
import MePanel from "./panels/MePanel";
import { ACTOR_PORTRAIT_DROP_ID } from "./stage/dropIntent";

type Item = GameView["viewer"]["items"][number];

/**
 * 角色详情：同层大面板，不是模态。拖手牌进立绘区是穿上，点明细里的已装备件是脱下。
 *
 * 两个动作都直接落账：客户端不留草稿、不模拟穿戴，属性与手牌都读服务端的真实结果。
 * 落账之后这一身就「等着交出去」——由右下的「更新外观」结束这个回合。
 */
export default function ActorDetail({
  view,
  activeItem,
  pending,
  blocked,
  blockNote,
  wornReason,
  error,
  onUnequip,
  onClose,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 这一身改过、还等着交出去：立绘角上点一颗「!」，最终裁决在右下那颗键。 */
  pending: boolean;
  /** 此刻能不能动（回合 / 提交中 / 内容没声明）：理由由页面算好，这里只管挡。 */
  blocked: boolean;
  /** 挡住拖放的理由；只有内容没声明换装时才说，其余情况不念给玩家。 */
  blockNote: string | null;
  /** 挡住「卸下」的理由：轮不到我、内容没声明、正在提交，各有一句话。 */
  wornReason: string | null;
  error: ApiFailure | null;
  onUnequip: (item: Item) => void;
  onClose: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: ACTOR_PORTRAIT_DROP_ID });
  const slot = activeItem?.wearableSlot;
  const wearable = slot !== undefined;
  const hot = isOver && !blocked && wearable;
  const hint = blocked
    ? blockNote
    : pending
      ? "这一身还没交出去"
      : activeItem === null
        ? "把手牌拖到立绘区换上"
        : !wearable
          ? "这件穿不上"
          : hot
            ? "松手，换上"
            : `拖到这里换上 · ${slot.label}`;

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
            {/* 只是提示，不是按钮：交出去那一下在右下那颗键上，这里不再开第二个入口。 */}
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
      <MePanel view={view} worn={{ blockedReason: wornReason, onPick: onUnequip }} />
    </ActorSheet>
  );
}
