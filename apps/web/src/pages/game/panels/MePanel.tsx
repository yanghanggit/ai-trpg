import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

type WornAction =
  | { kind: "unequip"; blockedReason: string | null; onPick: (item: Item) => void }
  | { kind: "inspect"; onPick: (item: Item) => void };

/**
 * 角色明细：先列身上穿的三格，再是属性、引用、隐匿、外观。
 *
 * 属性一行给源属性与结算期读数（伤害、格挡），全部照服务端给的画；
 * 试穿时传 `baseline`，变更的项就在后面标一个增减。
 *
 * 已装备件后面跟着什么，由 `worn` 决定：换装那层是「卸下」，只读层是「详情」，
 * 什么都不传就只是名字。
 */
export default function MePanel({
  view,
  baseline,
  worn,
}: {
  view: GameView;
  /** 试穿中的对照；没传就没有增减标记。 */
  baseline?: GameView["viewer"];
  /** 已装备件后面的那一手：换装层卸下（可挡）、只读层看详情。 */
  worn?: WornAction;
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
                  {worn === undefined ? (
                    <span className="me-worn__item me-worn__item--static">{item.name}</span>
                  ) : (
                    <button
                      type="button"
                      className="me-worn__item"
                      disabled={worn.kind === "unequip" && worn.blockedReason !== null}
                      title={
                        worn.kind === "inspect"
                          ? `看 ${item.name} 的详情`
                          : (worn.blockedReason ?? `卸下 ${item.name}`)
                      }
                      onClick={() => worn.onPick(item)}
                    >
                      {item.name}
                      <span className="me-worn__action">
                        {worn.kind === "inspect" ? "详情" : "卸下"}
                      </span>
                    </button>
                  )}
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
            // 生命是「当前 / 上限」一格：当前值在 `viewer.hp`，服务端给的 `maxHp` 只是上限。
            const text =
              read.key === "maxHp"
                ? `生命 ${viewer.hp} / ${read.value}`
                : `${read.label} ${read.value}`;
            return (
              <span key={read.key} className="me-stat">
                {text}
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
