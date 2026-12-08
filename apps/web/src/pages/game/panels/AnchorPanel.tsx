import type { GameView } from "../../../features/games/useGameView";
import { passageState, passageTarget } from "../passageWords";
import SlotGrid from "./SlotGrid";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 「锚点」浮窗：这东西是什么，上面放着什么。
 *
 * 地图钉只留标签与道具数，所以描写全文放回这里；道具与背包同一种卡片，
 * 同一件东西在哪个浮窗里都是卡片。点下去只打日志——捡起、查看都要过动作提交，
 * 等动作入口接上再连。
 */
export default function AnchorPanel({ anchor }: { anchor: Anchor }) {
  return (
    <>
      {anchor.description === undefined ? null : <p className="prose">{anchor.description}</p>}
      {anchor.passages.map((passage) => (
        <p
          key={passage.stageId}
          className={`anchor-passage${passage.passage === "open" ? "" : " anchor-passage--sealed"}`}
        >
          通往 {passageTarget(passage)} · {passageState(passage)}
        </p>
      ))}
      {/* 门不承载道具（内容校验保证），所以对通道口连这句话都不说；空着的陈设才说。 */}
      {anchor.items.length === 0 ? (
        anchor.passages.length === 0 ? (
          <p className="muted">上面没东西。</p>
        ) : null
      ) : (
        <SlotGrid>
          {anchor.items.map((item) => (
            <li key={item.name}>
              <button
                type="button"
                className="slot slot--action"
                onClick={() => console.log("道具", anchor.label, item.name)}
              >
                <span className="slot__kind">{item.kindLabel}</span>
                <span className="slot__name">{item.name}</span>
                <span className="slot__note">{item.description}</span>
              </button>
            </li>
          ))}
        </SlotGrid>
      )}
    </>
  );
}
