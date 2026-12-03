import type { GameView } from "../../../features/games/useGameView";

/**
 * 「本人」：角色明细与装备；局信息退到末尾。
 *
 * 属性读数先不显示（后续另有计划）；伤害、格挡是动手那一刻的顺时输出，也不上面板。
 * 已装备的道具不在牌库/手牌里，只在这里按槽位列出；点名字开道具浮窗，穿脱仍走那一条路。
 * 空槽写一个破折号——三行固定，扫一眼就知道哪格是空的。三格排在最前，拖进来的结果立刻看得见。
 */
export default function MePanel({
  view,
  onOpenItem,
}: {
  view: GameView;
  onOpenItem: (name: string) => void;
}) {
  const { game, viewer, stage } = view;
  const self = stage.actors.find((actor) => actor.self);

  return (
    <dl className="rows">
      {/* 先列身上穿的三格：侧板打开就能看见拖进来的落点与结果。 */}
      {wornRows(viewer).map((row) => {
        const item = row.item;
        return (
          <div key={row.slot}>
            <dt>{row.label}</dt>
            <dd>
              {item === null ? (
                "—"
              ) : (
                <button
                  type="button"
                  className="me-worn__item"
                  onClick={() => onOpenItem(item.name)}
                >
                  {item.name}
                </button>
              )}
            </dd>
          </div>
        );
      })}
      <div>
        <dt>引用</dt>
        <dd>{self?.token ?? "—"}</dd>
      </div>
      <div>
        <dt>隐匿</dt>
        <dd>{viewer.concealed ? "对旁人不可见" : "未隐匿"}</dd>
      </div>
      <div>
        <dt>外观</dt>
        <dd>{viewer.appearance}</dd>
      </div>
      {/* 局信息留在最后：侧板首先是这个人的明细，不是这一局的调试面板。 */}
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
  );
}

type Item = GameView["viewer"]["items"][number];

/** 一个槽一行：顺序与槽位名都听引擎的（`equipmentSlots`），空槽给 null。 */
function wornRows(
  viewer: GameView["viewer"],
): { slot: string; label: string; item: Item | null }[] {
  const worn = new Map(
    viewer.items.flatMap((item) =>
      item.wornSlot === undefined ? [] : [[item.wornSlot.key, item] as const],
    ),
  );
  return viewer.equipmentSlots.map((slot) => ({
    slot: slot.key,
    label: slot.label,
    item: worn.get(slot.key) ?? null,
  }));
}
