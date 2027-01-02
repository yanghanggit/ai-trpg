import type { ViewerStatusEffect } from "../actors/statusEffect";

/** 状态效果的正面：类别 / 名字。读数与说明在点开的详情里。 */
export function StatusEffectCardFace({ statusEffect }: { statusEffect: ViewerStatusEffect }) {
  return (
    <>
      <span className="card__kind">状态效果</span>
      <span className="card__title">{statusEffect.name}</span>
    </>
  );
}
