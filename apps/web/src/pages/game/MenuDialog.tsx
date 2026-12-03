import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";

/** 菜单里的入口；每个都对应一叠已有的浮窗。 */
export type MenuChoice = "act" | "people" | "places" | "map";

const CHOICES: { kind: MenuChoice; label: string }[] = [
  { kind: "act", label: "动作" },
  { kind: "people", label: "相识" },
  { kind: "places", label: "行迹" },
  { kind: "map", label: "地图" },
];

/**
 * 左下角「菜单」打开的这一页。
 *
 * 它只有两类东西：入口（动作 / 相识 / 行迹 / 地图）与这一局的宏观信息。身份与生命不在这里，
 * 也不在别处常驻——本人明细从手牌上的主角卡打开。选一项就把这一层换成那一项
 * （菜单是选择器，不是栈里的一层）；关掉选择的那一层回到棋盘。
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
  const { game } = view;

  return (
    <Dialog title="菜单" variant="menu" onClose={onClose}>
      <div className="menu">
        <div className="menu__main">
          <ul className="menu__list">
            {CHOICES.map((choice) => (
              <li key={choice.kind}>
                <button type="button" className="menu__item" onClick={() => onChoose(choice.kind)}>
                  <span>{choice.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <section className="menu__meta" aria-label="这一局">
          <h3>这一局</h3>
          <dl>
            <div>
              <dt>局</dt>
              <dd>{game.name}</dd>
            </div>
            <div>
              <dt>slug</dt>
              <dd>
                <code>{game.slug}</code>
              </dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd>{game.status}</dd>
            </div>
            <div>
              <dt>版本</dt>
              <dd>
                v{game.version} · {game.contentVersion}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </Dialog>
  );
}
