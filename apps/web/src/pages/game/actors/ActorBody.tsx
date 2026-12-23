import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../../features/games/useGameView";
import { SlotIcon } from "../deck/CardFoot";
import WornCard, { WornCardReadonly } from "../deck/WornCard";
import { actorEquipSlotDropId, type EquipSlotDropData } from "../stage/dropIntent";

type Item = GameView["viewer"]["items"][number];
type Sheet = GameView["stage"]["actors"][number]["sheet"];
type Effect = Sheet["statusEffects"][number];

/** 已装备件那一栏的动作：点开明细；自己那一栏还能拖回手牌、拖手牌进来换装。 */
export type WornActions = {
  /** 点开这一件的明细。 */
  onOpen: (item: Item) => void;
  /** 拖回手牌能不能做；不传就是这一栏不拖。 */
  drag?: { blockedReason: string | null };
  /** 手牌落进装备槽；`activeSlot` 是当前可接的槽位 key，不传则不接。 */
  drop?: { activeSlot: string | null };
};

/**
 * `ActorSheet` 的正文栏：装备槽与读数组。
 *
 * `worn.drag` 不传时这一栏只读：卡点得开，但不拖、不换。
 * 空槽也要占一格：槽位个数由 `equipmentSlots` 定，不随穿戴数量变。
 */
export default function ActorBody({
  sheet,
  effects,
  signatureSeq,
  form,
  appearance,
  worn,
}: {
  sheet: Sheet;
  /** 要画出来的状态效果；别人的那一栏只传参与外观的那几条。 */
  effects: Effect[];
  /** 目标序号；找不到主体时写「—」。 */
  signatureSeq: number | null;
  form: string | null;
  appearance: string;
  /** 这一栏的出口；没有 `drag` 就只读。 */
  worn: WornActions;
}) {
  const reads = [...sheet.stats, ...sheet.finals];

  return (
    <>
      <section className="equip" aria-label="已装备">
        {wornSlots(sheet).map((slot) => (
          <EquipSlotCell key={slot.slot} slot={slot} worn={worn} />
        ))}
      </section>

      <dl className="rows">
        <div>
          <dt>属性</dt>
          <dd className="me-stats">
            {reads.map((read) => {
              // `maxHp` 只是上限，当前值在 `sheet.hp`。
              const text =
                read.key === "maxHp"
                  ? `生命 ${sheet.hp} / ${read.value}`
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
          <dt>状态</dt>
          <dd>
            {effects.length === 0 ? (
              "无"
            ) : (
              <ul className="status">
                {effects.map((effect) => (
                  <li key={effect.key} className="status__item">
                    <span className="status__head">
                      <span className="status__name">{effect.name}</span>
                      <span className="status__time">{effectTime(effect.duration)}</span>
                      {effect.stats.map((read) => (
                        <span key={read.label} className="status__read">
                          {read.label} {signed(read.value)}
                        </span>
                      ))}
                      {effect.turnReads.map((read) => (
                        <span key={read.label} className="status__read">
                          {read.label} {read.value}
                        </span>
                      ))}
                    </span>
                    <span className="status__text">{effect.content}</span>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt>目标序号</dt>
          <dd>{signatureSeq ?? "—"}</dd>
        </div>
        <div>
          <dt>形态</dt>
          <dd>{form ?? "—"}</dd>
        </div>
        <div>
          <dt>隐匿</dt>
          <dd>{sheet.concealed ? "对旁人不可见" : "未隐匿"}</dd>
        </div>
        <div>
          <dt>外观</dt>
          <dd>{appearance}</dd>
        </div>
      </dl>
    </>
  );
}

/** 一格装备槽；`drop` 缺省时不注册落点。 */
function EquipSlotCell({
  slot,
  worn,
}: {
  slot: { slot: string; label: string; item: Item | null };
  worn: WornActions;
}) {
  const drop = worn.drop;
  const { setNodeRef, isOver } = useDroppable({
    id: actorEquipSlotDropId(slot.slot),
    data: { equipSlot: slot.slot } satisfies EquipSlotDropData,
    disabled: drop === undefined,
  });
  const item = slot.item;
  const hot = drop !== undefined && drop.activeSlot === slot.slot && isOver;

  return (
    <div
      ref={setNodeRef}
      className={`equip__slot${hot ? " equip__slot--over" : ""}`}
      data-worn-slot={slot.slot}
    >
      <span className="equip__label">{slot.label}</span>
      {item === null ? (
        <span className="card card--worn card--worn-empty" aria-hidden="true">
          <SlotIcon slot={slot.slot} className="card__mark" />
        </span>
      ) : worn.drag === undefined ? (
        <WornCardReadonly item={item} onOpen={() => worn.onOpen(item)} />
      ) : (
        <WornCard
          item={item}
          blockedReason={worn.drag.blockedReason}
          onOpen={() => worn.onOpen(item)}
        />
      )}
    </div>
  );
}

/** 属性调整带正负：正数也写「+」，才看得出这是在往上加。 */
function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

/** 还剩几个自己的回合；`-1` 是永久，`0` 是这一回合过完就散。 */
function effectTime(duration: number): string {
  if (duration < 0) {
    return "永久";
  }
  return duration === 0 ? "即将消散" : `还剩 ${duration} 回合`;
}

/** 按 `equipmentSlots` 的槽位与顺序出格子；没穿上的是 null。 */
function wornSlots(sheet: Sheet): { slot: string; label: string; item: Item | null }[] {
  const worn = new Map(
    sheet.items.flatMap((item) =>
      item.wornSlot === undefined ? [] : [[item.wornSlot.key, item] as const],
    ),
  );
  return sheet.equipmentSlots.map((slot) => ({
    slot: slot.key,
    label: slot.label,
    item: worn.get(slot.key) ?? null,
  }));
}
