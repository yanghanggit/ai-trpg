import { Activity, Gem, type LucideIcon, Shield, Sword } from "lucide-react";

/** 三个槽各自的图标：武器 / 护甲 / 饰品。没有对应图标的槽不画。 */
const SLOT_ICONS: Record<string, LucideIcon> = {
  weapon: Sword,
  armor: Shield,
  accessory: Gem,
};

export type WornSlot = { key: string; label: string; equipped: boolean };

/** 一个槽的形状：卡面上的小图标与角色详情里的空槽读同一份，槽位不认识就不画。 */
export function SlotIcon({ slot, className }: { slot: string; className?: string }) {
  const Icon = SLOT_ICONS[slot];
  if (Icon === undefined) {
    return null;
  }
  return <Icon className={className} aria-hidden="true" strokeWidth={1.75} />;
}

/** 按 `equipmentSlots` 的槽位与顺序排读数：`items` 里带 `wornSlot` 的那一格就是穿着的。 */
export function wornSlotsOf(sheet: {
  equipmentSlots: readonly { key: string; label: string }[];
  items: readonly { wornSlot?: { key: string } }[];
}): WornSlot[] {
  const worn = new Set(
    sheet.items.flatMap((item) => (item.wornSlot === undefined ? [] : [item.wornSlot.key])),
  );
  return sheet.equipmentSlots.map((slot) => ({
    key: slot.key,
    label: slot.label,
    equipped: worn.has(slot.key),
  }));
}

/** 这张卡此刻穿戴着哪些槽：给按钮的无障碍名字用（图标本身读不出来）。 */
export function wornSummary(worn: readonly WornSlot[]): string {
  const on = worn.filter((slot) => slot.equipped).map((slot) => slot.label);
  return on.length === 0 ? "身上空着" : `穿戴 ${on.join("、")}`;
}

/** 状态效果有几个：同样只是给无障碍名字用。 */
export function statusEffectSummary(count: number): string {
  return `${count} 个状态效果`;
}

/**
 * 卡面底下那一条：左边三个槽，右边状态效果的个数。两种角色卡都画它，位置才对得上。
 *
 * 两个读数都没有就整条不画：空元素照样占走一道 `gap`，标题会被顶高。
 */
export function CardFoot({
  worn,
  statusEffects,
}: {
  worn: readonly WornSlot[];
  statusEffects: number;
}) {
  if (worn.length === 0 && statusEffects === 0) {
    return null;
  }
  return (
    <span className="card__foot">
      {worn.length === 0 ? null : (
        <span className="card__wear">
          {worn.map((slot) => (
            <SlotIcon
              key={slot.key}
              slot={slot.key}
              className={`card__wear-mark${slot.equipped ? " card__wear-mark--on" : ""}`}
            />
          ))}
        </span>
      )}
      {statusEffects === 0 ? null : (
        <span className="card__status" aria-hidden="true">
          <Activity className="card__status-mark" strokeWidth={2} />
          <span className="card__status-count">{statusEffects}</span>
        </span>
      )}
    </span>
  );
}
