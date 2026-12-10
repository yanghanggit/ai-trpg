import { Fragment, useState } from "react";
import GamePageLinks from "../../components/GamePageLinks";
import Hint from "../../components/Hint";
import PageHeader from "../../components/PageHeader";
import CloseGameDialog from "./CloseGameDialog";
import { actorStageId } from "./graph/flow";
import StageExplorer, { type ExplorerTarget } from "./graph/StageExplorer";
import WorldCard from "./graph/WorldCard";
import LeaksDialog from "./LeaksDialog";
import { orderReadings } from "./orderReadings";
import type { GamePageActions, GamePageData } from "./types";

type Props = {
  data: GamePageData;
  actions: GamePageActions;
};

/**
 * 局控制台的展示层：只读 `data`、只调 `actions`。
 *
 * 运维关闭在这里要一次确认——确认是交互，不是判定；写成没写成仍然由服务端说了算。
 */
export default function GamePanels({ data, actions }: Props) {
  const [closeOpen, setCloseOpen] = useState(false);
  // 图谱钻取是这一页的临时视图，不当成路由：关掉就回到控制台原样。
  const [explorer, setExplorer] = useState<ExplorerTarget>();

  return (
    <main className="admin admin--console">
      <PageHeader
        crumbs={[
          { label: "总览", to: "/" },
          { label: "局", to: "/games" },
          { label: data.slug, to: `/g/${encodeURIComponent(data.slug)}` },
        ]}
        nav={<GamePageLinks slug={data.slug} current="console" />}
        title={<code>{data.slug}</code>}
        onRefresh={() => void actions.refresh()}
        danger={
          <button
            type="button"
            className="button button--danger"
            onClick={() => setCloseOpen(true)}
          >
            运维强制关闭
          </button>
        }
      >
        {data.busy === undefined ? null : <span className="badge badge--pending">{data.busy}</span>}
        <button type="button" className="button button--ghost" onClick={() => actions.openLeaks()}>
          真名扫描
        </button>
      </PageHeader>

      {data.actionError === undefined ? null : <p className="form-error">{data.actionError}</p>}

      {/* 图谱在左、顺位在右：图谱要的是面积，顺位要的是一直在视野里。 */}
      <div className="console-grid">
        <WorldCard
          {...(data.graph === undefined ? {} : { graph: data.graph })}
          {...(data.graphError === undefined ? {} : { error: data.graphError })}
          onOpen={(stageId, actorId) =>
            setExplorer(actorId === undefined ? { stageId } : { stageId, actorId })
          }
        />
        <OrderSection
          graph={data.graph}
          onOpenActor={(actorId) => {
            const stageId =
              data.graph === undefined ? undefined : actorStageId(data.graph, actorId);
            if (stageId !== undefined) {
              setExplorer({ stageId, actorId });
            }
          }}
        />
      </div>
      <LeaksDialog
        open={data.leaksOpen}
        result={data.leaks}
        scanning={data.leaksOpen && data.leaks === undefined && data.leaksError === undefined}
        onRescan={() => actions.rescanLeaks()}
        onClose={() => actions.closeLeaks()}
        {...(data.leaksError === undefined ? {} : { error: data.leaksError })}
      />
      <StageExplorer
        {...(data.graph === undefined ? {} : { graph: data.graph })}
        {...(explorer === undefined ? {} : { target: explorer })}
        onNavigate={setExplorer}
      />
      <CloseGameDialog
        open={closeOpen}
        slug={data.slug}
        onClose={() => setCloseOpen(false)}
        actions={actions}
      />
    </main>
  );
}

type OrderSectionProps = {
  graph?: GamePageData["graph"];
  /** 点表里的角色：落到他的舞台页，看这个人现在的样子。 */
  onOpenActor: (actorId: string) => void;
};

/** 在跑的那条顺位用的是哪种布局：显示用，不提供切换。 */
const STRATEGY_LABEL = {
  line: "直线",
  lanes: "分车道",
} as const;

/** 死亡任务状态在编排表里的短标签。 */
function deathStatusLabel(status: "pending" | "declared" | "running" | "done" | "failed"): string {
  switch (status) {
    case "pending":
      return "待宣布";
    case "declared":
      return "已宣布";
    case "running":
      return "收尾中";
    case "done":
      return "✓";
    case "failed":
      return "失败";
  }
}

function deathBadgeClass(status: "pending" | "declared" | "running" | "done" | "failed"): string {
  if (status === "failed") {
    return "badge badge--error";
  }
  if (status === "done") {
    return "badge badge--ok";
  }
  return "badge badge--pending";
}

/**
 * 顺位：只读的编排表。
 *
 * 次序与「这一遍走到哪」都在顺位与回合账里，这里只把它们摆成一张表：
 * 名次、角色、他所在的舞台、这一遍过了没有；布局跟着在跑的那条顺位走——
 * 直线是一列，分车道按车道分段。这一页不提供推进。
 */
function OrderSection({ graph, onOpenActor }: OrderSectionProps) {
  const readings = orderReadings(graph);
  const { hasOrder, strategy, rows, worldPushed, allActed, blocked, state, worldName } = readings;
  const deaths = graph?.deaths ?? [];
  const lanes = strategy === "lanes";

  return (
    <section className="panel panel--order">
      <h2>
        顺位
        {strategy === undefined ? null : <span className="badge">{STRATEGY_LABEL[strategy]}</span>}
        <Hint text="只读：这里摆的是在跑的那条顺位，以及回合账上折出来的「这一遍谁走过了、world 收没收尾」。布局跟着顺位走——直线是一列，分车道按车道分段。轮到死者不跳过：记一个空回合，时间照走一格。world 收尾回合只记一笔、不跑世界模型。玩家席位不替人决定，等他自己动手。推进由玩家端或 CLI 发起，后台不替谁按下去。" />
      </h2>

      {hasOrder ? null : (
        <p className="muted">
          这一局没有进行中的顺位。推进由玩家端或 CLI
          发起，这里只观察；开起来的顺位会出现在这张表里。
        </p>
      )}

      {hasOrder ? (
        <table className="orchestration">
          <thead>
            <tr>
              <th>#</th>
              <th>角色</th>
              <th>舞台</th>
              <th>本遍</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              // 分车道按车道分段读：一个舞台一条线，线上的人挨着排；直线只有一列。
              const newLane =
                lanes && row.laneId !== null && rows[index - 1]?.laneId !== row.laneId;
              const rowDeaths = deaths.filter(
                (death) =>
                  death.triggerActorId === row.actorId &&
                  (death.triggerOrderId === graph?.order?.id || death.status !== "done"),
              );
              return (
                <Fragment key={row.actorId}>
                  {newLane ? (
                    <tr className="orchestration__lane">
                      <td className="orchestration__pos">车道</td>
                      <td colSpan={3}>{row.laneName ?? row.stageName ?? row.laneId}</td>
                    </tr>
                  ) : null}
                  <tr className={row.isNext ? "orchestration__row--next" : undefined}>
                    <td className="orchestration__pos">{row.position}</td>
                    <td>
                      <button
                        type="button"
                        className={row.alive ? "linkish" : "linkish muted"}
                        onClick={() => onOpenActor(row.actorId)}
                      >
                        {row.actorName}
                      </button>
                      <span className="orchestration__control">
                        {row.control === "player" ? "玩家" : "NPC"}
                      </span>
                    </td>
                    <td className="muted">{row.stageName ?? "—"}</td>
                    <td>
                      {row.acted ? (
                        <span className={row.empty ? "badge" : "badge badge--ok"}>
                          {row.empty ? "空过" : "✓"}
                        </span>
                      ) : row.isNext ? (
                        <span className="badge badge--pending">下一个</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                  {rowDeaths.map((death) => (
                    <tr key={death.id} className="orchestration__death">
                      <td className="orchestration__pos">↳</td>
                      <td colSpan={2}>
                        <span className="muted">死亡收尾 · </span>
                        {death.actorName}
                      </td>
                      <td>
                        <span className={deathBadgeClass(death.status)}>
                          {deathStatusLabel(death.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            <tr className={allActed && !worldPushed ? "orchestration__row--next" : undefined}>
              <td className="orchestration__pos">—</td>
              <td colSpan={2}>
                world 收尾回合
                {worldName === undefined ? null : <span className="muted"> · {worldName}</span>}
              </td>
              <td>
                {worldPushed ? (
                  <span className="badge badge--ok">✓</span>
                ) : allActed ? (
                  <span className="badge badge--pending">该推</span>
                ) : (
                  <span className="muted">走完后</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      ) : null}

      <div className="row">
        <span className="muted">{blocked ?? state}</span>
      </div>
    </section>
  );
}
