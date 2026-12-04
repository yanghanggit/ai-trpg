import type { PlacedBubble } from "./usePlacedBubbles";

/**
 * 泡泡层：盖住整片牌桌，点哪儿都只是收掉它。
 *
 * 出现时它就是最高层——下面那些卡与播放键都点不动。
 */
export default function StageBubbles({
  placed,
  onClear,
}: {
  placed: readonly PlacedBubble[];
  onClear: () => void;
}) {
  if (placed.length === 0) {
    return null;
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 这一层是遮罩不是控件：键盘走里面那颗泡泡按钮，鼠标点哪儿都关。
    // biome-ignore lint/a11y/useKeyWithClickEvents: 同理，键盘的关闭由遮罩里的按钮承担。
    <div className="board__bubbles" aria-live="polite" onClick={onClear}>
      {placed.map((bubble) => (
        <button
          key={bubble.actorId}
          type="button"
          className="bubble"
          data-actor-id={bubble.actorId}
          onClick={onClear}
          style={{
            left: bubble.left,
            bottom: bubble.bottom,
            width: bubble.width,
            ["--bubble-tail" as string]: `${bubble.tail}px`,
          }}
        >
          <span className="bubble__text">
            <span className="bubble__kind">[{bubble.kind}]</span>:{bubble.text}
          </span>
        </button>
      ))}
    </div>
  );
}
