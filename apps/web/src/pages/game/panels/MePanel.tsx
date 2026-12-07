import type { GameView } from "../../../features/games/useGameView";

type Item = GameView["viewer"]["items"][number];

type WornAction = { blockedReason: string | null; onPick: (item: Item) => void };

/**
 * 角色明细：先列身上穿的三格，再是属性、引用、形态、隐匿、外观。
 *
 * 属性一行给源属性与结算期读数（伤害、格挡），全部照服务端给的画。
 *
 * 三行穿戴照投影画：换装编辑已经落账，客户端不需要在这里叠一份草稿。
 * 已装备件后面的一手由调用方决定，给了就摆「卸下」，不给就只显示名字。
 */
export default function MePanel({
  view,
  worn,
}: {
  view: GameView;
  /** 已装备件后面的那一手：卸下；不给就只显示名字。 */
  worn?: WornAction;
}) {
  const { viewer, stage } = view;
  const self = stage.actors.find((actor) => actor.self);
  const reads = [...viewer.stats, ...viewer.finals];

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
                      disabled={worn.blockedReason !== null}
                      title={worn.blockedReason ?? `卸下 ${item.name}`}
                      onClick={() => worn.onPick(item)}
                    >
                      {item.name}
                      <span className="me-worn__action">卸下</span>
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
            // 生命是「当前 / 上限」一格：当前值在 `viewer.hp`，服务端给的 `maxHp` 只是上限。
            const text =
              read.key === "maxHp"
                ? `生命 ${viewer.hp} / ${read.value}`
                : `${read.label} ${read.value}`;
            return (
              <span key={read.key} className="me-stat">
                {text}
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
        <dt>形态</dt>
        <dd>{self?.form ?? "—"}</dd>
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
