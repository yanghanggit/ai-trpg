import type { GameView } from "../../../features/games/useGameView";

/** 面板里的一条状态效果；主角与 NPC 的完整信息共用这一份形状。 */
export type ViewerStatusEffect = GameView["viewer"]["statusEffects"][number];

/** 状态效果列表：按 `key` 排，与外观公式一致，不依赖服务端数组顺序。 */
export default function StatusEffects({ effects }: { effects: readonly ViewerStatusEffect[] }) {
  if (effects.length === 0) {
    return <>无</>;
  }

  const ordered = [...effects].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );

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
