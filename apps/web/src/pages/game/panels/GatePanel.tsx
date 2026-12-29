import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";
import { passageState, passageTarget } from "../stage/passageWords";

type Gate = GameView["stage"]["gates"][number];

/** 通路浮窗：通路本身、可选布景与连通方向；不做立绘，具象外观归布景文本。 */
export default function GatePanel({
  gate,
  trueStageNameOf = null,
  onClose,
}: {
  gate: Gate;
  trueStageNameOf?: StageTrueNameOf | null;
  onClose: () => void;
}) {
  const targetOf = (passage: Gate["passages"][number]) =>
    passageTarget(passage, trueStageNameOf?.(passage.stageId)?.name ?? null);
  return (
    <section className="actor-detail gate-detail" role="dialog" aria-label={gate.name}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">通路</span>
        <h2 className="actor-detail__name">{gate.name}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          {gate.situation === undefined ? null : (
            <p className="prose">
              <strong>现状</strong>：<span>{gate.situation}</span>
            </p>
          )}
          {gate.scenery === undefined ? (
            <p className="prose muted">这条通路没有布景，只是抽象的连接面。</p>
          ) : (
            <>
              <p className="prose">
                <strong>布景</strong>：<span>{gate.scenery.name}</span>
                <span className="muted">（道具序号 {gate.scenery.itemSeq}）</span>
              </p>
              <p className="prose">
                <strong>外观</strong>：<span>{gate.scenery.look}</span>
              </p>
              {gate.scenery.description === undefined ? null : (
                <p className="prose">
                  <strong>描述</strong>：<span>{gate.scenery.description}</span>
                </p>
              )}
            </>
          )}
          {gate.passages.map((passage) => (
            <p
              key={passage.stageId}
              className={`anchor-passage${passage.passage === "open" ? "" : " anchor-passage--sealed"}`}
            >
              通往 {targetOf(passage)} · {passageState(passage)}
            </p>
          ))}
        </div>
      </div>
    </section>
  );
}
