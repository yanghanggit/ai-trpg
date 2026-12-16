import type { GameView } from "../../../features/games/useGameView";
import Dialog from "./Dialog";

/** 菜单里的入口；每个都对应一叠已有的浮窗。 */
export type MenuChoice = "act" | "names" | "saves" | "world" | "settings";

/** 从上往下：越基本、越不常用越靠上；这一回合要动手的入口落在最下面。 */
const CHOICES: { kind: MenuChoice; label: string }[] = [
  { kind: "world", label: "基本世界信息" },
  { kind: "settings", label: "系统设置" },
  { kind: "names", label: "称呼" },
  { kind: "saves", label: "存档" },
  { kind: "act", label: "当前可用动作" },
];

/**
 * 左缘「菜单」滑出来的侧板。
 *
 * 它只是入口：点一项就换成那一项本身的浮窗（菜单是选择器，不是栈里的一层）。
 */
export default function MenuDialog({
  onClose,
  onChoose,
}: {
  view: GameView;
  onClose: () => void;
  onChoose: (choice: MenuChoice) => void;
}) {
  return (
    <Dialog title="菜单" variant="drawer-left" onClose={onClose}>
      <ul className="menu-list">
        {CHOICES.map((choice) => (
          <li key={choice.kind}>
            <button type="button" className="menu-list__item" onClick={() => onChoose(choice.kind)}>
              {choice.label}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
