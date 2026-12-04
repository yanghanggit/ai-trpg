import { Gem, type LucideIcon, Shield, Sword } from "lucide-react";

/** 三个槽各自的图标：武器 / 护甲 / 饰品。没有对应图标的槽不画。 */
const SLOT_ICONS: Record<string, LucideIcon> = {
  weapon: Sword,
  armor: Shield,
  accessory: Gem,
};

export type WornSlot = { key: string; label: string; equipped: boolean };

/**
 * 「我」的卡面：和道具卡同一套骨架，类别写「主角」。
 *
 * 身上那三格各压一个图标：穿着就亮，空着就暗。图标只是读数的形状，
 * 说给读屏听的是按钮自己的名字（见 `StageCanvas`），所以它们对辅助技术是背景。
 */
export function SelfCardFace({ name, worn }: { name: string; worn: readonly WornSlot[] }) {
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
