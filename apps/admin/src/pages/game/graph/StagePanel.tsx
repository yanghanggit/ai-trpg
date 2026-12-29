import Hint from "../../../components/Hint";
import type { GameGraph } from "../../../features/games/useGameGraph";
import type { StageExit, StageView } from "./types";
import { actorIsAlive, censusOf, describeCensus, describePassage, stageCensus } from "./viewModel";

type Passage = "open" | "sealed" | null;

/**
 * 两个方向画成一条线的两半：左半边指向本舞台（从对面来），右半边指向对面（从这里去）。
 *
 * 一个方向一个状态，各自上色与线段样式：实线 accent = 能走，虚线灰 = 封着，
 * 整半边不画 = 那个方向根本没有通路。所以一支箭头的单向通路自己就长成单向的样子。
 */
function PassageGlyph({ exit }: { exit: StageExit }) {
  const half = (passage: Passage, side: "in" | "out") => {
    if (passage === null) {
      return null;
    }
    const sealed = passage === "sealed";
    return (
      <g className={sealed ? "passage__half passage__half--sealed" : "passage__half"}>
        {side === "in" ? (
          <>
            <line x1="3" y1="7" x2="24" y2="7" />
            <path d="M10 2.5 L3 7 L10 11.5" />
          </>
        ) : (
          <>
            <line x1="32" y1="7" x2="53" y2="7" />
            <path d="M46 2.5 L53 7 L46 11.5" />
          </>
        )}
      </g>
    );
  };

  return (
    <svg className="passage" viewBox="0 0 56 14" width="56" height="14" role="img">
      <title>{describePassage(exit)}</title>
      {half(exit.in, "in")}
      {half(exit.out, "out")}
    </svg>
  );
}

/**
 * 一条出口写成一条关系式：本舞台 ⇄ 对面那个。
 *
 * 两边的名字让箭头不必解释方向——左边那支指向本舞台，右边那支指向对面；
 * 只有右边名字是链接，左边是本舞台自己，点了没有意义。
 */
function ExitRow({
  exit,
  here,
  onSelect,
}: {
  exit: StageExit;
  here: string;
  onSelect: () => void;
}) {
  return (
    <li className="exit__row">
      <span className="exit__here">{here}</span>
      <PassageGlyph exit={exit} />
      <button type="button" className="linkish exit__other" onClick={onSelect}>
        {exit.stage.name}
      </button>
    </li>
  );
}

type Props = {
  graph: GameGraph;
  view: StageView;
  onItemClick: (item: Record<string, unknown>) => void;
  onSelectStage: (stageId: string) => void;
};

/**
 * 第二层没选人时的面板：这个舞台本身。
 *
 * 区域、可拾取道具与可选布景在这里，而不是画进图里；点道具仍然开弹窗看原文。
 */
export default function StagePanel({ graph, view, onItemClick, onSelectStage }: Props) {
  const { stage, neighbours } = view;
  const people = graph.actors.filter((actor) => actor.stageId === stage.id);
  const order = graph.order;
  const stageActors = (order?.slots ?? [])
    .filter((slot) => slot.acted && people.some((actor) => actor.id === slot.actorId))
    .map((slot) => ({ name: slot.actorName, empty: slot.empty }));
  const stageTurns = (order?.stages ?? []).find((row) => row.stageId === stage.id)?.turns ?? 0;

  return (
    <aside className="inspector">
      <header className="inspector__head">
        <h3>{stage.name}</h3>
        <p className="muted">
          <code>#{stage.seq}</code> · <code>{stage.key}</code> · ordinal {stage.ordinal}
          {stage.teleportBlocked ? " · 禁传送" : ""}
        </p>
      </header>

      <h4>
        本遍 · 这一条顺位
        <Hint text="这一段来自回合账：本舞台的演员在这一遍落过账没有、本舞台自己推过几次、world 收尾回合推过没有。world 收尾只记一笔、不跑世界模型。账只记事实，不挡任何推进；没有账时说明这一遍还没开始。" />
      </h4>
      <ul className="inspector__list">
        <li>
          <strong>本舞台的演员</strong>
          <span className="muted">
            {stageActors.length === 0
              ? "没有活着的演员"
              : stageActors.map((row) => `${row.name}${row.empty ? "（空过）" : " ✓"}`).join(" · ")}
          </span>
        </li>
        <li>
          <strong>本舞台</strong>
          <span className="muted">
            {stageTurns === 0 ? "这一遍还没推过" : `这一遍推过 ${stageTurns} 次`}
          </span>
        </li>
        <li>
          <strong>world 收尾回合</strong>
          <span className="muted">
            {order?.status === "completed" ? "这一遍已收尾" : "这一遍还没收尾"}
          </span>
        </li>
      </ul>

      <h4>环境</h4>
      <p className="inspector__text">{stage.environment || "—"}</p>

      <h4>
        在场
        <span className="inspector__census">
          {describeCensus(censusOf(stageCensus(graph), stage.id))}
        </span>
      </h4>
      {people.length === 0 ? (
        <p className="muted">这里没有人。</p>
      ) : (
        <p className="inspector__chips">
          {people.map((actor) => (
            // 尸体也是一个 actor：名单里分得开，尸体的名牌就淡下去。
            <span
              key={actor.id}
              className={actorIsAlive(graph, actor) ? "badge" : "badge badge--dead"}
            >
              {actor.name}
            </span>
          ))}
        </p>
      )}

      <h4>
        出口
        <Hint text="一行一条通路：左边是本舞台，右边是对面那个。两个方向各占半条线，左边那支指向这里、右边那支指向对面；实线=能走，虚线灰=封着，缺一半=那个方向没有通路。点右边名字跳过去。" />
      </h4>
      {neighbours.length === 0 ? (
        <p className="muted">没有连通的舞台。</p>
      ) : (
        <ul className="inspector__list exit">
          {neighbours.map((exit) => (
            <ExitRow
              key={exit.stage.id}
              exit={exit}
              here={stage.name}
              onSelect={() => onSelectStage(exit.stage.id)}
            />
          ))}
        </ul>
      )}

      <h4>通路</h4>
      {stage.gates.length === 0 ? (
        <p className="muted">这个舞台没有通路实体。</p>
      ) : (
        <ul className="inspector__list">
          {stage.gates.map((gate) => {
            const passages = graph.passages.filter(
              (passage) =>
                (passage.fromStageId === stage.id && passage.fromGateKey === gate.key) ||
                (passage.toStageId === stage.id && passage.toGateKey === gate.key),
            );
            return (
              <li key={gate.key}>
                <strong>{gate.name}</strong> <code>{gate.key}</code>
                {gate.situation === undefined ? null : (
                  <div className="muted">现状：{gate.situation}</div>
                )}
                {gate.scenery === undefined ? (
                  <div className="muted">没有布景（抽象通路）</div>
                ) : (
                  <div className="muted">
                    布景：
                    {typeof gate.scenery.name === "string" ? gate.scenery.name : "(无名)"}
                    {typeof gate.scenery.look === "string" ? ` · ${gate.scenery.look}` : ""}
                  </div>
                )}
                {passages.length === 0 ? null : (
                  <ul className="inspector__sublist">
                    {passages.flatMap((passage) => {
                      const direction =
                        passage.fromStageId === stage.id
                          ? { targetId: passage.toStageId, state: passage.forward }
                          : { targetId: passage.fromStageId, state: passage.backward };
                      const target = graph.stages.find((item) => item.id === direction.targetId);
                      return direction.state === "none"
                        ? []
                        : [
                            <li key={`${passage.id}:${direction.targetId}`}>
                              {target?.name ?? direction.targetId} ·{" "}
                              {direction.state === "open" ? "通着" : "封着"}
                            </li>,
                          ];
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <h4>区域</h4>
      {stage.zones.length === 0 ? (
        <p className="muted">这个舞台没有区域。</p>
      ) : (
        <ul className="inspector__list">
          {stage.zones.map((zone) => {
            const scenery = zone.scenery;
            return (
              <li key={zone.key}>
                <strong>{zone.name}</strong>
                {zone.situation === undefined ? null : (
                  <div className="muted">现状：{zone.situation}</div>
                )}
                {scenery === undefined ? null : (
                  <div className="muted">
                    布景：
                    <button type="button" className="linkish" onClick={() => onItemClick(scenery)}>
                      {typeof scenery.name === "string" ? scenery.name : "(无名)"}
                    </button>
                  </div>
                )}
                {zone.items.length === 0 ? null : (
                  <ul className="inspector__sublist">
                    {zone.items.map((item) => (
                      <li
                        key={`${zone.key}:${typeof item.id === "string" ? item.id : String(item.name)}`}
                      >
                        <button type="button" className="linkish" onClick={() => onItemClick(item)}>
                          {typeof item.name === "string" ? item.name : "(无名)"}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <h4>可用动作</h4>
      <p className="inspector__chips">
        {stage.actions.map((action) => (
          <span key={action} className="badge">
            {action}
          </span>
        ))}
      </p>
    </aside>
  );
}
