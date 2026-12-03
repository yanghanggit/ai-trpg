import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../features/games/useGameView";
import { initialOf } from "./initialOf";
import MePanel from "./panels/MePanel";

/** 拖拽落在立绘区，就算穿到这个角色身上。 */
export const CHARACTER_PORTRAIT_DROP_ID = "character-portrait";

type Item = GameView["viewer"]["items"][number];

/**
 * 角色详情：点击主角卡展开的同层大面板，不是模态浮窗。
 *
 * 左边是角色明细，右边是留给未来立绘的卡片位；两者都在牌桌这一层，底部手牌始终可见。
 * 把手牌拖到立绘区就是穿上，具体槽位由引擎的 `wearableSlot` 决定；明细里的已装备件
 * 点一下就是卸下。
 */
export default function CharacterDetail({
  view,
  activeItem,
  canEquip,
  canUnequip,
  pending,
  error,
  onUnequip,
  onClose,
  modal = false,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 轮到自己、且换装作业没在跑。 */
  canEquip: boolean;
  /** 同上：卸下也只在有行动权时打开。 */
  canUnequip: boolean;
  pending: boolean;
  error: string | null;
  onUnequip: (item: Item) => void;
  onClose: () => void;
  /** 牌库上层：放进原生 dialog 里，去掉自己的绝对定位；外壳由调用方包。 */
  modal?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: CHARACTER_PORTRAIT_DROP_ID });
  const slot = activeItem?.wearableSlot;
  const wearable = slot !== undefined;
  const hot = isOver && canEquip && wearable;
  const hint = pending
    ? "正在换装…"
    : !canEquip
      ? "还没轮到你：换装等自己的回合"
      : activeItem === null
        ? "把手牌拖到立绘区穿上"
        : !wearable
          ? "这件穿不上"
          : hot
            ? "松手，穿上"
            : `拖到这里穿上 · ${slot.label}`;

  return (
    <section
      className={modal ? "character-detail character-detail--modal" : "character-detail"}
      role={modal ? undefined : "dialog"}
      aria-label={modal ? undefined : "角色详情"}
    >
      <header className="character-detail__head">
        <span className="character-detail__kind">主角</span>
        <h2 className="character-detail__name">{view.viewer.name}</h2>
        <span className="character-detail__label">角色详情</span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          <MePanel view={view} canUnequip={canUnequip} onUnequip={onUnequip} />
        </div>

        <div className="detail-side">
          <div
            ref={setNodeRef}
            className={`detail-art${hot ? " detail-art--over" : ""}`}
            role="img"
            aria-label="立绘预留"
          >
            <span className="detail-art__initial">{initialOf(view.viewer.name)}</span>
            <span className="detail-art__kind">主角</span>
            <span className="detail-art__name">{view.viewer.name}</span>
            <span className="detail-art__note">立绘预留</span>
          </div>
          <p className={`character-hint${hot ? " character-hint--hot" : ""}`}>{hint}</p>
          {error === null ? null : (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
