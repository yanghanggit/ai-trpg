import type { GameView } from "../../../features/games/useGameView";
import { initialOf } from "../initialOf";
import { passageState, passageTarget } from "../passageWords";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 「锚点」浮窗：这东西是什么。
 *
 * 与人物、道具详情同一块面板、同一套尺寸——换着点也不跳。它是同层详情，不是原生
 * dialog：压在画布上，手牌照旧点得动，点面板外面就收起来。
 *
 * 上面放着什么**不写在这里**：画布上已经用一张卡或一摞卡画出来了，点那一摞自有它的清单。
 * 这里只剩两件事——这东西是什么样，门通向哪。
 */
export default function AnchorPanel({ anchor, onClose }: { anchor: Anchor; onClose: () => void }) {
  const door = anchor.passages.length > 0;
  return (
    <section className="actor-detail" role="dialog" aria-label={anchor.label}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">{door ? "联通点" : "陈设"}</span>
        <h2 className="actor-detail__name">{anchor.label}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          {anchor.description === undefined ? null : <p className="prose">{anchor.description}</p>}
          {anchor.passages.map((passage) => (
            <p
              key={passage.stageId}
              className={`anchor-passage${passage.passage === "open" ? "" : " anchor-passage--sealed"}`}
            >
              通往 {passageTarget(passage)} · {passageState(passage)}
            </p>
          ))}
        </div>
        <div className="detail-side">
          <div className="detail-art" role="img" aria-label="立绘预留">
            <span className="detail-art__initial">{initialOf(anchor.label)}</span>
            <span className="detail-art__kind">{door ? "联通点" : "陈设"}</span>
            <span className="detail-art__name">{anchor.label}</span>
            <span className="detail-art__note">立绘预留</span>
          </div>
        </div>
      </div>
    </section>
  );
}
