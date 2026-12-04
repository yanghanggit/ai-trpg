import { useState } from "react";

/** 这一下是谁的回合：决定整颗键的颜色。 */
export type PlayTone = "idle" | "mine" | "next";

/**
 * 右下角那颗运行键：按一下走一步。
 *
 * 字与提示由页面给（它读顺位）；涟漪的计数在这里，连点也看得见。
 */
export default function PlayKey({
  tone,
  label,
  note,
  title,
  pending,
  onPress,
}: {
  tone: PlayTone;
  label: string;
  /** 键上方那句悬停说明。 */
  title?: string;
  /** 键下方那行小字（例如欠一次外观）；不进按钮名字。 */
  note: string | null;
  pending: boolean;
  onPress: () => void;
}) {
  const [pressTick, setPressTick] = useState(0);

  return (
    <button
      type="button"
      className={`play-fab play-fab--${tone}`}
      disabled={pending}
      onClick={() => {
        setPressTick((tick) => tick + 1);
        onPress();
      }}
      title={title}
    >
      {pressTick === 0 ? null : (
        <span key={pressTick} className="play-fab__ripple" aria-hidden="true" />
      )}
      <span className="play-fab__mark" aria-hidden="true">
        ▶
      </span>
      <span className="play-fab__label">{label}</span>
      {note === null ? null : (
        <span className="play-fab__hint" aria-hidden="true">
          {note}
        </span>
      )}
    </button>
  );
}
