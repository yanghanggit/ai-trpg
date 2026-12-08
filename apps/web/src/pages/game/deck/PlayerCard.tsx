import { Gem, type LucideIcon, Shield, Sword } from "lucide-react";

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

/**
 * 玩家那张卡的卡面：和道具卡同一套骨架，类别写「主角」。
 *
 * 三个槽各压一个图标，穿着就亮：图标只是读数的形状，名字由按钮自己说（见 `StageCanvas`）。
 */
export function PlayerCardFace({ name, worn }: { name: string; worn: readonly WornSlot[] }) {
  return (
    <>
      <span className="card__kind">主角</span>
      <span className="card__title">{name}</span>
      <span className="card__wear">
        {worn.map((slot) => {
          const Icon = SLOT_ICONS[slot.key];
          if (Icon === undefined) {
            return null;
          }
          return (
            <Icon
              key={slot.key}
              className={`card__wear-mark${slot.equipped ? " card__wear-mark--on" : ""}`}
              aria-hidden="true"
              strokeWidth={1.75}
            />
          );
        })}
      </span>
    </>
  );
}

/** 这张卡此刻穿戴着哪些槽：给按钮的无障碍名字用（图标本身读不出来）。 */
export function wornSummary(worn: readonly WornSlot[]): string {
  const on = worn.filter((slot) => slot.equipped).map((slot) => slot.label);
  return on.length === 0 ? "身上空着" : `穿戴 ${on.join("、")}`;
}
