import {
  ORDER_STATE_LABELS,
  type OrderEntry,
  type OrderLanesProjection,
  type OrderLineProjection,
  type OrderSurface,
  projectOrder,
} from "../../../features/action-order/orderProjection";
import type { ActionOrder } from "../../../features/action-order/useActionOrder";
import { displayStageName } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf, TrueNames } from "../../../features/games/useStageRoster";
import Dialog from "./Dialog";

/**
 * 顺位投影的单独图示：`surface` 决定舞台/世界，`line` 画直线，`lanes` 画树。
 */
export default function OrderProjectionDialog({
  order,
  view,
  surface,
  trueNames,
  trueStageNameOf = null,
  onClose,
}: {
  order: ActionOrder | null;
  view: GameView;
  surface: OrderSurface;
  trueNames: TrueNames | null;
  trueStageNameOf?: StageTrueNameOf | null;
  onClose: () => void;
}) {
  const title = surface === "stage" ? "本舞台顺位" : "世界顺位";
  const projection =
    order === null ? null : projectOrder(order, view, surface, trueNames, trueStageNameOf);

  return (
    <Dialog
      title={title}
      aside={
        projection === null ? undefined : (
          <span className={`order-strategy order-strategy--${projection.strategy}`}>
            {strategyLabel(projection.strategy)}
          </span>
        )
      }
      variant="order"
      onClose={onClose}
    >
      {projection === null ? (
        <p className="order-projection__empty">这一局还没有进行中的顺位。</p>
      ) : (
        <div className="order-projection">
          {/* 车道自己带标题，直线没有：这一句只补直线缺的那个名字。 */}
          {projection.strategy === "line" ? (
            <span className="order-projection__surface">
              {surface === "stage"
                ? displayStageName(view.stage.name, view.stage.stageSeq)
                : view.game.name}
            </span>
          ) : null}

          <div
            className={
              projection.strategy === "lanes" && projection.surface === "stage"
                ? "order-projection__diagram order-projection__diagram--solo"
                : "order-projection__diagram"
            }
          >
            {projection.strategy === "line" ? (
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
function strategyLabel(strategy: "line" | "lanes"): string {
  return strategy === "line" ? "一条线" : "分车道";
}

function LineView({ projection }: { projection: OrderLineProjection }) {
  return (
    <ol className="order-line" aria-label="顺位直线">
      {projection.entries.map((entry) => (
        <li key={`${entry.position}-${entry.actorId}`} className={rowClass(entry)}>
          <span className="order-line__rank">{entry.position}</span>
          <span className="order-line__dot" aria-hidden="true">
            {dotOf(entry)}
          </span>
          <span className="order-line__name">{entry.placeholder ? "别处" : entry.name}</span>
          {entry.placeholder ? (
            entry.next ? (
              <span className="order-badge order-badge--next">轮到</span>
            ) : null
          ) : (
            <span className={`order-badge order-badge--${entry.state}`}>
              {ORDER_STATE_LABELS[entry.state]}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function rowClass(entry: OrderEntry): string {
  const classes = ["order-line__row"];
  if (entry.placeholder) {
    classes.push("order-line__row--ghost");
  }
  if (entry.here) {
    classes.push("order-line__row--here");
  }
  if (entry.next) {
    classes.push("order-line__row--next");
  }
  return classes.join(" ");
}

function dotOf(entry: OrderEntry): string {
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

function TreeView({ projection, view }: { projection: OrderLanesProjection; view: GameView }) {
  if (projection.branches.length === 0) {
    return <p className="order-projection__empty">本舞台不在这条顺位的计划里。</p>;
  }

  const branches = projection.branches.map((branch) => (
    <BranchView
      key={branch.laneId}
      branch={branch}
      showTag={projection.surface === "world" && branch.current}
    />
  ));

  if (projection.surface === "stage") {
    return <div className="order-lane">{branches}</div>;
  }

  return (
    <div className="order-tree">
      <div className="order-tree__root">
        <span className="order-tree__root-kind">世界</span>
        <strong>{view.game.name}</strong>
      </div>
      <div className="order-tree__branches">{branches}</div>
    </div>
  );
}

function BranchView({
  branch,
  showTag,
}: {
  branch: OrderLanesProjection["branches"][number];
  /** 世界视图才标出哪条是本舞台：舞台视图里只有这一条。 */
  showTag: boolean;
}) {
  return (
    <section
      className={branch.current ? "order-branch order-branch--current" : "order-branch"}
      aria-label={`车道 ${branch.name}`}
    >
      <header className="order-branch__head">
        <h3>{branch.name}</h3>
        {showTag ? <span className="order-branch__tag">本舞台</span> : null}
      </header>
      <ol className="order-branch__list">
        {branch.entries.map((entry) => (
          <li
            key={`${entry.position}-${entry.actorId}`}
            className={
              entry.next ? "order-branch__row order-branch__row--next" : "order-branch__row"
            }
          >
            <span className="order-branch__rank">{entry.position}</span>
            <span className="order-branch__name">{entry.name}</span>
            <span className={`order-badge order-badge--${entry.state}`}>
              {ORDER_STATE_LABELS[entry.state]}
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
    <ul className="order-legend" aria-label="图例">
      {items.map((item) => (
        <li key={item.key} className="order-legend__item">
          <span
            className={`order-legend__mark order-legend__mark--${item.key}`}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
