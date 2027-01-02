import {
  signed,
  sortedStatusEffects,
  statusEffectTime,
  type ViewerStatusEffect,
} from "./statusEffect";

/** 状态效果列表：按 `key` 排，与外观公式一致，不依赖服务端数组顺序。 */
export default function StatusEffects({
  statusEffects,
}: {
  statusEffects: readonly ViewerStatusEffect[];
}) {
  if (statusEffects.length === 0) {
    return <>无</>;
  }

  const ordered = sortedStatusEffects(statusEffects);

  return (
    <ul className="status">
      {ordered.map((statusEffect) => (
        <li key={statusEffect.key} className="status__item">
          <span className="status__head">
            <span className="status__name">{statusEffect.name}</span>
            <span className="status__time">{statusEffectTime(statusEffect.duration)}</span>
            {statusEffect.stats.map((read) => (
              <span key={read.label} className="status__read">
                {read.label} {signed(read.value)}
              </span>
            ))}
            {statusEffect.turnReads.map((read) => (
              <span key={read.label} className="status__read">
                {read.label} {read.value}
              </span>
            ))}
          </span>
          <span className="status__text">{statusEffect.content}</span>
          {statusEffect.appearance === undefined ? null : (
            <span className="status__appearance">可见外观：{statusEffect.appearance}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
