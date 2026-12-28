import { effectTime, signed, sortedStatusEffects, type ViewerStatusEffect } from "./statusEffect";

export type { ViewerStatusEffect } from "./statusEffect";

/** 状态效果列表：按 `key` 排，与外观公式一致，不依赖服务端数组顺序。 */
export default function StatusEffects({ effects }: { effects: readonly ViewerStatusEffect[] }) {
  if (effects.length === 0) {
    return <>无</>;
  }

  const ordered = sortedStatusEffects(effects);

  return (
    <ul className="status">
      {ordered.map((effect) => (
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
          {effect.appearance === undefined ? null : (
            <span className="status__appearance">可见外观：{effect.appearance}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
