import { Fragment, useState } from "react";
import GamePageLinks from "../../components/GamePageLinks";
import Hint from "../../components/Hint";
import PageHeader from "../../components/PageHeader";
import { advanceReadings } from "./advanceReadings";
import CloseGameDialog from "./CloseGameDialog";
import { actorStageId } from "./graph/flow";
import StageExplorer, { type ExplorerTarget } from "./graph/StageExplorer";
import WorldCard from "./graph/WorldCard";
import LeaksDialog from "./LeaksDialog";
import NewMessagesDialog from "./NewMessagesDialog";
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
      {data.advanceNote === undefined ? null : <p className="muted">{data.advanceNote}</p>}

      {/* 图谱在左、推进在右：图谱要的是面积，推进要的是顺手。 */}
      <div className="console-grid">
        <WorldCard
          {...(data.graph === undefined ? {} : { graph: data.graph })}
          {...(data.graphError === undefined ? {} : { error: data.graphError })}
          onOpen={(stageId, actorId) =>
            setExplorer(actorId === undefined ? { stageId } : { stageId, actorId })
          }
        />
        <AdvanceSection
          busy={data.busy !== undefined}
          graph={data.graph}
          steps={data.advanceSteps}
          unseen={data.unseen}
          orderStrategy={data.orderStrategy}
          actions={actions}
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
      {data.feedOpen ? (
        <NewMessagesDialog
          slug={data.slug}
          latestCursor={data.latestCursor}
          order="asc"
          onClose={() => actions.closeFeed()}
        />
      ) : null}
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

type AdvanceSectionProps = {
  busy: boolean;
  graph?: GamePageData["graph"];
  steps: GamePageData["advanceSteps"];
  unseen: number;
  /** 下一条顺位用哪种布局：只影响「开一条」。 */
  orderStrategy: GamePageData["orderStrategy"];
  actions: GamePageActions;
  /** 点表里的角色：落到他的舞台页，看这个人现在的样子。 */
  onOpenActor: (actorId: string) => void;
};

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
 * 推进：一次点击走一步，步与步之间的判断全在按钮背后。
 *
 * 服务器只拥有单层入口与顺位/回合账的两份读数，次序在客户端。这里把次序摆成一张
 * 编排表——名次、角色、他所在的舞台、这一轮过了没有——按钮只有一个：按游戏设计往下走。
 */
function AdvanceSection({
  busy,
  graph,
  steps,
  unseen,
  orderStrategy,
  actions,
  onOpenActor,
}: AdvanceSectionProps) {
  const readings = advanceReadings(graph);
  const { hasOrder, rows, worldPushed, allActed, closed, blocked, nextStep, worldName } = readings;
  const deaths = graph?.deaths ?? [];

  return (
    <section className="panel panel--advance">
      <h2>
        推进
        <Hint text="一次点击推一步：没有顺位就先开一条；每条车道的槽位都走过而 world 还没收，就先补 world 收尾回合；否则推名单上的每个人——直线只有一条车道，那就是下一个槽位，分车道则每个车道各出一个——再推他动手时所在的那个舞台（走开之后推的是他出发的地方，不是到达的地方）。轮到死者不跳过：记一个空回合，时间照走一格。world 收尾回合只记一笔、不跑世界模型。每一步都重新读顺位，不拿面板上那份旧图做决定。玩家席位不替人决定，跳过它、继续推别的车道。「新事件」只读上次看过之后新增的那几条——水位记在这个浏览器里，所以它数的是「你错过的」，不是「这一局有多少」。" />
      </h2>

      {hasOrder ? null : (
        <>
          <p className="muted">
            没有进行中的顺位。点「推一步」会开一条（名次按敏捷现值排），布局按这里选的来。
          </p>
          <label className="row">
            布局
            <select
              value={orderStrategy}
              onChange={(event) =>
                actions.setOrderStrategy(event.target.value === "lanes" ? "lanes" : "line")
              }
            >
              <option value="line">直线（一条线，逐个走）</option>
              <option value="lanes">分车道（每个舞台一条线，各走各的）</option>
            </select>
            <span className="muted">只影响下一条顺位：已经开着的那条改不了。</span>
          </label>
        </>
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
              // 分车道时按车道分段读：一个舞台一条线，线上的人挨着排。
              const newLane = row.laneId !== null && rows[index - 1]?.laneId !== row.laneId;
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
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void actions.next()}
        >
          推一步
        </button>
        <button
          type="button"
          className="button button--ghost"
          disabled={busy}
          onClick={() => actions.openFeed()}
        >
          新事件{unseen > 0 ? ` · ${unseen}` : ""}
        </button>
        <span className="muted">
          下一步：{nextStep}
          {closed ? "（这一遍已走完，下一步开新的一条）" : ""}
          {blocked === undefined ? "" : ` · ${blocked}`}
        </span>
      </div>

      {steps.length === 0 ? null : (
        <ol className="steps">
          {steps.map((step) => (
            <li key={step.jobId} className="steps__row">
              <span className="steps__label">{step.label}</span>
              <code className="steps__id">{step.jobId.slice(0, 8)}</code>
              <span className={step.status === "failed" ? "badge badge--error" : "badge"}>
                {step.status}
              </span>
              {step.warning === undefined ? null : (
                <>
                  <span className="badge badge--pending">模型未收尾</span>
                  <span className="muted steps__detail">{step.warning}</span>
                </>
              )}
              {step.detail === undefined ? null : (
                <span className="muted steps__detail">{step.detail}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
