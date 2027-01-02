import { CardFoot, type WornSlot } from "./CardFoot";

/**
 * NPC 卡面：类别与称呼。
 *
 * 底下那一条只在「NPC 角色详情显示完整信息」打开时画，与主角同一套、只读：开关管的是
 * 「能不能看全」，不是「看得见哪几条」。
 */
export function NpcCardFace({
  name,
  worn,
  statusEffects,
}: {
  name: string;
  worn: readonly WornSlot[];
  /** 身上的状态效果个数。 */
  statusEffects: number;
}) {
  return (
    <>
      <span className="card__kind">NPC</span>
      <span className="card__title">{name}</span>
      <CardFoot worn={worn} statusEffects={statusEffects} />
    </>
  );
}
