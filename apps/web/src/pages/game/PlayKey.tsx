import { useState } from "react";

/** 这一下是谁的回合：决定整颗键的颜色。 */
export type PlayTone = "idle" | "mine" | "next";

/**
 * 右下角那颗运行键。
 *
 * 字由页面给（它读顺位与草稿），按段渲染：每段不折行，只在段间换行，
 * 所以「记下 1 个称呼」不会被拆成两行。按钮的可读名也由同一份段拼出来。
 */
export default function PlayKey({
  tone,
  parts,
  title,
  pending,
  onPress,
}: {
  tone: PlayTone;
  /** 键上的字：主语 + 攒下的计划，一段一行。 */
  parts: readonly string[];
  /** 键上方那句悬停说明。 */
  title?: string;
  pending: boolean;
  onPress: () => void;
}) {
  const [pressTick, setPressTick] = useState(0);
  const label = parts.length <= 1 ? (parts[0] ?? "") : `${parts[0]} ${parts.slice(1).join(" · ")}`;
  // 字多的缩小，字少的放大：短标签（「等待」「#2 行动」）不该缩成一小撮。
  const size = label.replaceAll(" ", "").length > 12 ? "long" : label.length > 6 ? "mid" : "short";

  return (
    <button
      type="button"
      className={`play-fab play-fab--${tone}`}
      aria-label={label}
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
      <span className={`play-fab__label play-fab__label--${size}`}>
        {parts.map((part, index) => (
          // 分隔点粘在后一段上：换行只会发生在段与段之间，不会让一个「·」独占一行。
          <span key={part} className="play-fab__part">
            {index === 0 ? null : (
              <span className="play-fab__dot" aria-hidden="true">
                ·
              </span>
            )}
            {part}
          </span>
        ))}
      </span>
    </button>
  );
}
