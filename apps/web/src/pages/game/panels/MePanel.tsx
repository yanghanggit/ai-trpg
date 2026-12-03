import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

/**
 * 角色明细：先列身上穿的三格，再是引用、隐匿、外观；局信息退到末尾。
 *
 * 属性读数先不显示（后续另有计划）；伤害、格挡是动手那一刻的顺时输出，也不上面板。
 * 已装备的道具不在牌库/手牌里，只在这里按槽位列出；名字后面的读数照常给，
 * 点这一行就是卸下——不再绕进道具浮窗。
 */
export default function MePanel({
  view,
  canUnequip,
  onUnequip,
}: {
  view: GameView;
  canUnequip: boolean;
  onUnequip: (item: Item) => void;
}) {
  const { game, viewer, stage } = view;
  const self = stage.actors.find((actor) => actor.self);

  return (
    <dl className="rows">
      {wornRows(viewer).map((row) => {
        const item = row.item;
        return (
          <div key={row.slot}>
            <dt>{row.label}</dt>
            <dd>
              {item === null ? (
                "—"
              ) : (
                <div className="me-worn">
                  <button
                    type="button"
                    className="me-worn__item"
                    disabled={!canUnequip}
                    title={canUnequip ? `卸下 ${item.name}` : "还没轮到你"}
                    onClick={() => onUnequip(item)}
                  >
                    {item.name}
                    <span className="me-worn__action">卸下</span>
                  </button>
                  {item.reads.length === 0 ? null : (
                    <span className="me-worn__reads">
                      {item.reads.map((read) => `${read.label} ${read.value}`).join(" · ")}
                    </span>
                  )}
                </div>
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
      {/* 局信息留在最后：角色详情首先是这个人的明细。 */}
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
