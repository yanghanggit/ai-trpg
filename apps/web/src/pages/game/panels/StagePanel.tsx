import type { GameView } from "../../../features/games/useGameView";
import SlotGrid from "./SlotGrid";

type Stage = GameView["stage"];
type Exit = { stageId: string; name: string; ref: string | null; sealed: boolean };

/**
 * 「舞台」浮窗：环境全文与这里能去哪。
 *
 * 地图节点只放环境摘要（多出几行就裁掉），全文放回这里；出口仍是同一套卡片，
 * 与道具、舞台一样。走过去是一次动作提交，入口还没接上，所以点下去暂时只打日志。
 */
export default function StagePanel({ view }: { view: GameView }) {
  const { stage } = view;
  const exits = exitsOf(stage);

  return (
    <>
      <p className="prose">{stage.environment}</p>
      {exits.length === 0 ? (
        <p className="muted">这里没有出去的路。</p>
      ) : (
        <SlotGrid>
          {exits.map((exit) => (
            <li key={exit.stageId}>
              <button
                type="button"
                className={exit.sealed ? "slot slot--action slot--faded" : "slot slot--action"}
                onClick={() => console.log("出口", stage.name, exit.name)}
              >
                <span className="slot__kind">出口</span>
                <span className="slot__name">{exit.name}</span>
                <span className="slot__note">
                  {exit.sealed ? "封着——认得出，但过不去" : "通着"}
                  {exit.ref === null ? "" : ` · ${exit.ref}`}
                </span>
              </button>
            </li>
          ))}
        </SlotGrid>
      )}
    </>
  );
}

/** 通着的与封着的合成一张表：对观看者来说都是「这里有这么一扇门」。 */
function exitsOf(stage: Stage): Exit[] {
  return [
    ...stage.exits.map((exit) => ({ ...exit, sealed: false })),
    ...stage.sealedExits.map((exit) => ({ ...exit, ref: null, sealed: true })),
  ];
}
