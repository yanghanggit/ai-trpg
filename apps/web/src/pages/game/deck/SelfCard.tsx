import { CardFoot, type WornSlot } from "./CardFoot";

/**
 * 自己那张卡的卡面：和道具卡同一套骨架，类别写「主角」。
 */
export function SelfCardFace({
  name,
  worn,
  statusEffects,
}: {
  name: string;
  worn: readonly WornSlot[];
  /** 挂在自己身上的状态效果个数。 */
  statusEffects: number;
}) {
  return (
    <>
      <span className="card__kind">主角</span>
      <span className="card__title">{name}</span>
      <CardFoot worn={worn} statusEffects={statusEffects} />
    </>
  );
}
