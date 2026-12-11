import type { GameView } from "../../../features/games/useGameView";
import { SlotIcon } from "../deck/PlayerCard";
import WornCard from "../deck/WornCard";

type Item = GameView["viewer"]["items"][number];

/** 已装备件的两条出口：拖回手牌，或点开明细（键盘只走后一条）。 */
export type WornActions = {
  /** 拖不动、也放不回手牌的理由；`null` 就是能动。 */
  blockedReason: string | null;
  /** 点开这一件的明细。 */
  onOpen: (item: Item) => void;
};

/**
 * `ActorSheet` 的正文栏：立绘、拖放与关闭都在 `PlayerActorDetail` 上。
 *
 * 空槽也要占一格：槽位个数由 `equipmentSlots` 定，不随穿戴数量变。
 */
export default function PlayerBody({ view, worn }: { view: GameView; worn: WornActions }) {
  const { viewer, stage } = view;
  const playerActor = stage.actors.find((actor) => actor.self);
  const reads = [...viewer.stats, ...viewer.finals];

  return (
    <>
      <section className="equip" aria-label="已装备">
        {wornSlots(viewer).map((slot) => {
          const item = slot.item;
          return (
            <div key={slot.slot} className="equip__slot" data-worn-slot={slot.slot}>
              <span className="equip__label">{slot.label}</span>
              {item === null ? (
                <span className="card card--worn card--worn-empty" aria-hidden="true">
                  <SlotIcon slot={slot.slot} className="card__mark" />
                </span>
              ) : (
                <WornCard
                  item={item}
                  blockedReason={worn.blockedReason}
                  onOpen={() => worn.onOpen(item)}
                />
              )}
            </div>
          );
        })}
      </section>

      <dl className="rows">
        <div>
          <dt>属性</dt>
          <dd className="me-stats">
            {reads.map((read) => {
              // `maxHp` 只是上限，当前值在 `viewer.hp`。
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
          <dd>{playerActor?.token ?? "—"}</dd>
        </div>
        <div>
          <dt>形态</dt>
          <dd>{playerActor?.form ?? "—"}</dd>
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
    </>
  );
}

/** 按 `equipmentSlots` 的槽位与顺序出格子；没穿上的是 null。 */
function wornSlots(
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
