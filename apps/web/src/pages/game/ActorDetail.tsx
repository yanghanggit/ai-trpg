import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../features/games/useGameView";
import ActorSheet, { ActorPortrait } from "./ActorSheet";
import MePanel from "./panels/MePanel";

/** 拖拽落在立绘区，就算穿到这个角色身上。 */
export const ACTOR_PORTRAIT_DROP_ID = "actor-portrait";

type Item = GameView["viewer"]["items"][number];

/**
 * 角色详情：同层大面板，不是模态。拖手牌进立绘区是试穿，点明细里的已装备件是卸下。
 *
 * 从舞台画布上自己那张卡点开——换装只有这一个入口。
 */
export default function ActorDetail({
  view,
  activeItem,
  canEquip,
  canUnequip,
  draft,
  baseline,
  pending,
  error,
  onUnequip,
  onClose,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 自己的回合且没有作业在跑；两个动作共用这一个门。 */
  canEquip: boolean;
  canUnequip: boolean;
  /** 试穿中的差异：有它就说明关掉这一层等于放弃。 */
  draft?: { hint: string };
  /** 试穿中的对照读数，用来标增减。 */
  baseline?: GameView["viewer"];
  pending: boolean;
  error: string | null;
  onUnequip: (item: Item) => void;
  onClose: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: ACTOR_PORTRAIT_DROP_ID });
  const slot = activeItem?.wearableSlot;
  const wearable = slot !== undefined;
  const hot = isOver && canEquip && wearable;
  const hint = pending
    ? "正在试穿…"
    : !canEquip
      ? "还没轮到你：换装等自己的回合"
      : activeItem === null
        ? "把手牌拖到立绘区试穿"
        : !wearable
          ? "这件穿不上"
          : hot
            ? "松手，试穿"
            : `拖到这里试穿 · ${slot.label}`;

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
          </div>
          <p className={`actor-hint${hot ? " actor-hint--hot" : ""}`}>{hint}</p>
          {error === null ? null : (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </>
      }
    >
      {draft === undefined ? null : (
        <p className="actor-draft" role="status">
          <span className="actor-draft__title">试穿中</span>
          <span className="actor-draft__hint">{draft.hint}</span>
          <span className="actor-draft__note">关掉这一层即放弃</span>
        </p>
      )}
      <MePanel
        view={view}
        {...(baseline === undefined ? {} : { baseline })}
        worn={{ blockedReason: canUnequip ? null : "还没轮到你", onPick: onUnequip }}
      />
    </ActorSheet>
  );
}
