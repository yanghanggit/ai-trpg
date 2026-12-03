import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";
import { initialOf } from "./initialOf";

/** 菜单里的入口；每个都对应一叠已有的浮窗。 */
export type MenuChoice = "me" | "act" | "inventory" | "people" | "places";

const CHOICES: { kind: MenuChoice; label: string }[] = [
  { kind: "me", label: "本人" },
  { kind: "act", label: "动作" },
  { kind: "inventory", label: "背包" },
  { kind: "people", label: "相识" },
  { kind: "places", label: "行迹" },
];

/**
 * 左下角小骷髅打开的临时菜单。
 *
 * 顶部不再常驻任何读数与按钮：身份、生命、属性与六个入口都收在这里。
 * 选一项就把这一层换成那一项（菜单是选择器，不是栈里的一层）；关掉选择的那一层
 * 回到棋盘。等地图与手牌落位后，这里会逐步缩小，最终只剩「本人」。
 */
export default function MenuDialog({
  view,
  onClose,
  onChoose,
}: {
  view: GameView;
  onClose: () => void;
  onChoose: (choice: MenuChoice) => void;
}) {
  const { viewer } = view;
  const maxHp = viewer.stats.find((stat) => stat.key === "maxHp")?.value ?? 0;

  return (
    <Dialog title="菜单" onClose={onClose}>
      <div className="menu__self">
        <span className="avatar" aria-hidden="true">
          {initialOf(viewer.name)}
        </span>
        <div className="menu__who">
          <p className="menu__name">{viewer.name}</p>
          <dl className="vitals">
            <div className="vitals__hp">
              <dt>生命</dt>
              <dd>
                {viewer.hp}
                <span className="vitals__max"> / {maxHp}</span>
              </dd>
            </div>
            {viewer.stats
              .filter((stat) => stat.key !== "maxHp")
              .map((stat) => (
                <div key={stat.key}>
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>
              ))}
          </dl>
        </div>
      </div>

      <ul className="menu__list">
        {CHOICES.map((choice) => (
          <li key={choice.kind}>
            <button type="button" className="menu__item" onClick={() => onChoose(choice.kind)}>
              <span>{choice.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
