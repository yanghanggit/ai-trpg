import { displayStageName } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf, TrueNames } from "../../../features/games/useStageRoster";
import {
  projectTurnOrder,
  TURN_ORDER_STATE_LABELS,
  type TurnOrderEntry,
  type TurnOrderLanesProjection,
  type TurnOrderLineProjection,
  type TurnOrderSurface,
} from "../../../features/round/turnOrderProjection";
import type { Round } from "../../../features/round/useRound";
import Dialog from "./Dialog";

/**
 * 回合顺位投影的单独图示：`surface` 决定舞台/世界，`line` 画直线，`lanes` 画树。
 */
export default function TurnOrderProjectionDialog({
  round,
  view,
  surface,
  trueNames,
  trueStageNameOf = null,
  onClose,
}: {
  round: Round | null;
  view: GameView;
  surface: TurnOrderSurface;
  trueNames: TrueNames | null;
  trueStageNameOf?: StageTrueNameOf | null;
  onClose: () => void;
}) {
  const title = surface === "stage" ? "本舞台回合顺位" : "世界回合顺位";
  const projection =
    round === null ? null : projectTurnOrder(round, view, surface, trueNames, trueStageNameOf);

  return (
    <Dialog
      title={title}
      aside={
        projection === null ? undefined : (
          <span className={`turn-order-layout turn-order-layout--${projection.layout}`}>
            {layoutLabel(projection.layout)}
          </span>
        )
      }
      variant="turn-order"
      onClose={onClose}
    >
      {projection === null ? (
        <p className="turn-order-projection__empty">这一局还没有进行中的行动轮。</p>
      ) : (
        <div className="turn-order-projection">
          {/* 车道自己带标题，直线没有：这一句只补直线缺的那个名字。 */}
          {projection.layout === "line" ? (
            <span className="turn-order-projection__surface">
              {surface === "stage" ? displayStageName(view.stage.name) : view.game.name}
            </span>
          ) : null}

          <div
            className={
              projection.layout === "lanes" && projection.surface === "stage"
                ? "turn-order-projection__diagram turn-order-projection__diagram--solo"
                : "turn-order-projection__diagram"
            }
          >
            {projection.layout === "line" ? (
              <LineView projection={projection} />
            ) : (
              <TreeView projection={projection} view={view} />
            )}
          </div>

          <Legend />
        </div>
      )}
    </Dialog>
  );
}

/** 图示自己就说清了形状，标签只补一句名字。 */
function layoutLabel(layout: "line" | "lanes"): string {
  return layout === "line" ? "一条线" : "分车道";
}

function LineView({ projection }: { projection: TurnOrderLineProjection }) {
  return (
    <ol className="turn-order-line" aria-label="回合顺位直线">
      {projection.entries.map((entry) => (
        <li key={`${entry.position}-${entry.actorId}`} className={rowClass(entry)}>
          <span className="turn-order-line__rank">{entry.position}</span>
          <span className="turn-order-line__dot" aria-hidden="true">
            {dotOf(entry)}
          </span>
          <span className="turn-order-line__name">{entry.placeholder ? "别处" : entry.name}</span>
          {entry.placeholder ? (
            entry.next ? (
              <span className="turn-order-badge turn-order-badge--next">轮到</span>
            ) : null
          ) : (
            <span className={`turn-order-badge turn-order-badge--${entry.state}`}>
              {TURN_ORDER_STATE_LABELS[entry.state]}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function rowClass(entry: TurnOrderEntry): string {
  const classes = ["turn-order-line__row"];
  if (entry.placeholder) {
    classes.push("turn-order-line__row--ghost");
  }
  if (entry.here) {
    classes.push("turn-order-line__row--here");
  }
  if (entry.next) {
    classes.push("turn-order-line__row--next");
  }
  return classes.join(" ");
}

function dotOf(entry: TurnOrderEntry): string {
  if (entry.placeholder) {
    return "";
  }
  if (entry.state === "dead") {
    return "✕";
  }
  if (entry.next) {
    return "▶";
  }
  if (entry.state === "acted") {
    return "✓";
  }
  if (entry.state === "empty") {
    return "○";
  }
  return "";
}

function TreeView({ projection, view }: { projection: TurnOrderLanesProjection; view: GameView }) {
  if (projection.branches.length === 0) {
    return <p className="turn-order-projection__empty">本舞台不在这份回合顺位里。</p>;
  }

  const branches = projection.branches.map((branch) => (
    <BranchView
      key={branch.laneId}
      branch={branch}
      showTag={projection.surface === "world" && branch.current}
    />
  ));

  if (projection.surface === "stage") {
    return <div className="turn-order-lane">{branches}</div>;
  }

  return (
    <div className="turn-order-tree">
      <div className="turn-order-tree__root">
        <span className="turn-order-tree__root-kind">世界</span>
        <strong>{view.game.name}</strong>
      </div>
      <div className="turn-order-tree__branches">{branches}</div>
    </div>
  );
}

function BranchView({
  branch,
  showTag,
}: {
  branch: TurnOrderLanesProjection["branches"][number];
  /** 世界视图才标出哪条是本舞台：舞台视图里只有这一条。 */
  showTag: boolean;
}) {
  return (
    <section
      className={
        branch.current ? "turn-order-branch turn-order-branch--current" : "turn-order-branch"
      }
      aria-label={`车道 ${branch.name}`}
    >
      <header className="turn-order-branch__head">
        <h3>{branch.name}</h3>
        {showTag ? <span className="turn-order-branch__tag">本舞台</span> : null}
      </header>
      <ol className="turn-order-branch__list">
        {branch.entries.map((entry) => (
          <li
            key={`${entry.position}-${entry.actorId}`}
            className={
              entry.next
                ? "turn-order-branch__row turn-order-branch__row--next"
                : "turn-order-branch__row"
            }
          >
            <span className="turn-order-branch__rank">{entry.position}</span>
            <span className="turn-order-branch__name">{entry.name}</span>
            <span className={`turn-order-badge turn-order-badge--${entry.state}`}>
              {TURN_ORDER_STATE_LABELS[entry.state]}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Legend() {
  const items: { key: string; label: string }[] = [
    { key: "acted", label: "已走" },
    { key: "next", label: "轮到" },
    { key: "waiting", label: "待走" },
    { key: "empty", label: "空过" },
    { key: "dead", label: "已死" },
    { key: "ghost", label: "别处" },
  ];
  return (
    <ul className="turn-order-legend" aria-label="图例">
      {items.map((item) => (
        <li key={item.key} className="turn-order-legend__item">
          <span
            className={`turn-order-legend__mark turn-order-legend__mark--${item.key}`}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
