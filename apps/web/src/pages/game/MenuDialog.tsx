import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";
import { initialOf } from "./initialOf";

/** 菜单里的入口；每个都对应一叠已有的浮窗。 */
export type MenuChoice = "act" | "people" | "places";

const CHOICES: { kind: MenuChoice; label: string }[] = [
  { kind: "act", label: "动作" },
  { kind: "people", label: "相识" },
  { kind: "places", label: "行迹" },
];

/**
 * 左下角小骷髅打开的临时菜单。
 *
 * 顶部不再常驻任何读数与按钮：身份与生命在这里，动作 / 相识 / 行迹是三个入口。
 * 本人明细不在这张菜单里——点手牌上的主角卡直接打开；菜单只留另外三项。
 * 选一项就把这一层换成那一项（菜单是选择器，不是栈里的一层）；关掉选择的那一层
 * 回到棋盘。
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
  const { game, viewer } = view;
  const maxHp = viewer.stats.find((stat) => stat.key === "maxHp")?.value ?? 0;

  return (
    <Dialog title="菜单" variant="menu" onClose={onClose}>
      <div className="menu">
        <div className="menu__main">
          <div className="menu__self">
            <span className="avatar" aria-hidden="true">
              {initialOf(viewer.name)}
            </span>
            <div className="menu__who">
              <p className="menu__name">{viewer.name}</p>
              <p className="menu__hp">
                生命 {viewer.hp} / {maxHp}
              </p>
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
