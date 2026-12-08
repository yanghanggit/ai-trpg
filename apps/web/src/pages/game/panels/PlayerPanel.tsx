import type { GameView } from "../../../features/games/useGameView";
import { SlotIcon } from "../deck/PlayerCard";
import WornCard from "../deck/WornCard";

type Item = GameView["viewer"]["items"][number];

/** 已装备件的两条出口：拖回手牌是主路，点开明细是第二条（键盘也走它）。 */
export type WornActions = {
  /** 拖不动、也放不回手牌的理由；`null` 就是能动。 */
  blockedReason: string | null;
  /** 点开这一件的明细。 */
  onOpen: (item: Item) => void;
};

/**
 * 玩家那张角色卡里的明细：先是一排已装备的三个槽，再是属性、引用、形态、隐匿、外观。
 *
 * 属性一行给源属性与结算期读数（伤害、格挡），全部照服务端给的画。
 *
 * 三个槽照投影画成三张小卡：换装编辑已经落账，客户端不需要在这里叠一份草稿。
 * 空槽留一张虚线空卡——槽位有几个是引擎说的，版面不能随穿戴数量跳。
 */
export default function PlayerPanel({ view, worn }: { view: GameView; worn: WornActions }) {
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

/** 一个槽一格：顺序与槽位名都听引擎的（`equipmentSlots`），空槽给 null。 */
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
