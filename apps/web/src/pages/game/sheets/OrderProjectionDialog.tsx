import {
  ORDER_STATE_LABELS,
  type OrderEntry,
  type OrderLanesProjection,
  type OrderLineProjection,
  type OrderSurface,
  projectOrder,
} from "../../../features/action-order/orderProjection";
import type { ActionOrder } from "../../../features/action-order/useActionOrder";
import type { GameView } from "../../../features/games/useGameView";
import type { TrueNames } from "../../../features/games/useStageRoster";
import Dialog from "./Dialog";

/**
 * 顺位投影的单独图示：`surface` 决定舞台/世界，`line` 画直线，`lanes` 画树。
 */
export default function OrderProjectionDialog({
  order,
  view,
  surface,
  trueNames,
  onClose,
}: {
  order: ActionOrder | null;
  view: GameView;
  surface: OrderSurface;
  trueNames: TrueNames | null;
  onClose: () => void;
}) {
  const title = surface === "stage" ? "本舞台顺位" : "世界顺位";
  const projection = order === null ? null : projectOrder(order, view, surface, trueNames);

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
          <header className="order-projection__intro">
            <div className="order-projection__context">
              <span className="order-projection__surface">
                {surface === "stage" ? `本舞台 · ${view.stage.name}` : `世界 · ${view.game.name}`}
              </span>
              <span className="order-projection__count">{countOf(projection)}</span>
            </div>
            <p className="order-projection__note">{noteOf(projection.strategy, surface)}</p>
          </header>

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

function strategyLabel(strategy: "line" | "lanes"): string {
  return strategy === "line" ? "line · 一条线" : "lanes · 分车道";
}

function noteOf(strategy: "line" | "lanes", surface: OrderSurface): string {
  if (strategy === "line") {
    return surface === "stage"
      ? "全场一条线；本舞台以外只留占位，名次仍是全场名次。"
      : "全场一条线；所有节点都在这里，名次是全场名次。";
  }
  return surface === "stage"
    ? "每个舞台一条车道；这里只画当前车道，车道内按开顺位时的次序。"
    : "每个舞台一条车道；车道之间没有先后，这边是整棵树。";
}

function countOf(projection: OrderLineProjection | OrderLanesProjection): string {
  if (projection.strategy === "line") {
    return `本舞台 ${projection.hereCount} / 全场 ${projection.total}`;
  }
  return projection.surface === "stage" ? "当前车道" : `${projection.branches.length} 条车道`;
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
      showHead={projection.surface === "world"}
      showTag={projection.surface === "world"}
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
  showHead,
  showTag,
}: {
  branch: OrderLanesProjection["branches"][number];
  showHead: boolean;
  showTag: boolean;
}) {
  return (
    <section
      className={branch.current ? "order-branch order-branch--current" : "order-branch"}
      aria-label={`车道 ${branch.name}`}
    >
      {showHead ? (
        <header className="order-branch__head">
          <h3>{branch.name}</h3>
          {showTag && branch.current ? <span className="order-branch__tag">本舞台</span> : null}
        </header>
      ) : null}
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
