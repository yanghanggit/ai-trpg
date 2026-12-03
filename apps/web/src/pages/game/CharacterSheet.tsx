import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../features/games/useGameView";
import MePanel from "./panels/MePanel";

/** 拖拽落在哪里算「穿到这个角色身上」。 */
export const CHARACTER_DROP_ID = "character-sheet";

type Item = GameView["viewer"]["items"][number];

/**
 * 「本人」：贴在牌桌右侧的同层侧板，不是模态浮窗。
 *
 * 它和手牌在同一层：手牌仍然看得见、点得动。把手牌拖到这块板上，落点就是这个人；
 * 具体去哪个槽由引擎的 `wearableSlot` 决定，这里不选槽。
 */
export default function CharacterSheet({
  view,
  activeItem,
  canEquip,
  pending,
  error,
  onOpenItem,
  onClose,
}: {
  view: GameView;
  /** 正在拖的那张手牌；没有拖拽时为 null。 */
  activeItem: Item | null;
  /** 轮到自己、且换装作业没在跑。 */
  canEquip: boolean;
  pending: boolean;
  error: string | null;
  onOpenItem: (name: string) => void;
  onClose: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: CHARACTER_DROP_ID });
  const slot = activeItem?.wearableSlot;
  const wearable = slot !== undefined;
  const hot = isOver && canEquip && wearable;
  const hint = pending
    ? "正在换装…"
    : !canEquip
      ? "还没轮到你：换装等自己的回合"
      : activeItem === null
        ? "把手里还没穿的东西拖到这里"
        : !wearable
          ? "这件穿不上"
          : hot
            ? "松手，穿上"
            : `拖到这里穿上 · ${slot.label}`;

  return (
    <section
      ref={setNodeRef}
      className={`sheet sheet--character${hot ? " sheet--character-over" : ""}`}
      role="dialog"
      aria-label="本人"
    >
      <header className="sheet__header">
        <h2>本人</h2>
        <span className="sheet__aside">{view.viewer.name}</span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="sheet__body">
        <MePanel view={view} onOpenItem={onOpenItem} />
      </div>
      <footer className="sheet__footer sheet__footer--character">
        {error === null ? null : (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className={`character-hint${hot ? " character-hint--hot" : ""}`}>{hint}</p>
      </footer>
    </section>
  );
}
