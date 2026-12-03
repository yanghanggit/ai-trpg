import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

/**
 * 角色明细：先列身上穿的三格，再是属性、引用、隐匿、外观。
 *
 * 属性一行给源属性与结算期读数（伤害、格挡），全部照服务端给的画；
 * 试穿时传 `baseline`，变更的项就在后面标一个增减。
 */
export default function MePanel({
  view,
  baseline,
  canUnequip,
  onUnequip,
}: {
  view: GameView;
  /** 试穿中的对照；没传就没有增减标记。 */
  baseline?: GameView["viewer"];
  canUnequip: boolean;
  onUnequip: (item: Item) => void;
}) {
  const { viewer, stage } = view;
  const self = stage.actors.find((actor) => actor.self);
  const reads = [...viewer.stats, ...viewer.finals];
  const before = new Map(
    baseline === undefined
      ? []
      : [...baseline.stats, ...baseline.finals].map((read) => [read.key, read.value] as const),
  );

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
        <dt>属性</dt>
        <dd className="me-stats">
          {reads.map((read) => {
            const previous = before.get(read.key);
            const delta = previous === undefined ? 0 : read.value - previous;
            return (
              <span key={read.key} className="me-stat">
                {read.label} {read.value}
                {delta === 0 ? null : (
                  <span className={`me-stat__delta me-stat__delta--${delta > 0 ? "up" : "down"}`}>
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                )}
              </span>
            );
          })}
        </dd>
      </div>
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
