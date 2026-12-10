import PageHeader from "../../components/PageHeader";
import { formatAt, formatNumber } from "../../lib/format";
import type { JobsData, JobsHandlers } from "./types";

type Props = { data: JobsData } & JobsHandlers;

/**
 * 作业：跨局看此刻在跑的回合。
 *
 * 后台不推进，所以这张表是「现在有什么在跑」的唯一窗口：排队中的、执行中的，
 * 各自停在哪一步，失败留了什么错误码；卡住的可以就地撤掉。
 *
 * 终态历史不在这里：它是排查单局的事，按局看（`GET /games/{game}/jobs?status=all`）。
 */
export default function JobsPage({ data, onRefresh, onCancel, onOpenGame }: Props) {
  return (
    <main className="admin">
      <PageHeader
        crumbs={[{ label: "总览", to: "/" }, { label: "作业" }]}
        title="作业"
        hint="跨局的活跃作业（排队中 / 执行中），跟着自动刷新重读。取消只覆盖到落账开始之前：排队中的当场撤，执行中的在检查点停下；已经进写事务的那一回合会跑完。孤儿作业（局已删）的「局」一列是空的，用 jobs:prune 清。"
        onRefresh={onRefresh}
      />

      {data.actionError === undefined ? null : <p className="form-error">{data.actionError}</p>}
      {data.actionNote === undefined ? null : <p className="muted">{data.actionNote}</p>}

      <section className="panel">
        {data.jobs === undefined ? (
          <p className="muted">{data.jobsError ?? "读取中…"}</p>
        ) : data.jobs.length === 0 ? (
          <p className="muted">此刻没有作业在跑。</p>
        ) : (
          <>
            <p className="muted">共 {formatNumber(data.jobs.length)} 条在跑</p>
            <table className="table">
              <thead>
                <tr>
                  <th>局</th>
                  <th>作业</th>
                  <th>状态</th>
                  <th>进度</th>
                  <th>开始</th>
                  <th>更新</th>
                  <th>错误</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((entry) => {
                  const job = entry.job;
                  const busy = data.busyJobId === job.jobId;
                  return (
                    <tr key={job.jobId}>
                      <td>
                        {entry.game === null ? (
                          <span className="muted">（局已删）</span>
                        ) : (
                          <button
                            type="button"
                            className="link-button"
                            aria-label={`打开 ${entry.game.slug} 的控制台`}
                            onClick={() => onOpenGame(entry.game?.slug ?? "")}
                          >
                            <code>{entry.game.slug}</code>
                          </button>
                        )}
                      </td>
                      <td>
                        <code>{job.kind}</code>
                      </td>
                      <td>
                        <StatusBadge status={job.status} cancelRequested={job.cancelRequested} />
                      </td>
                      <td className="muted">
                        {job.progress === null
                          ? "—"
                          : `${job.progress.step}${job.progress.detail === undefined ? "" : ` · ${job.progress.detail}`}`}
                      </td>
                      <td className="muted">{formatAt(job.startedAt)}</td>
                      <td className="muted">{formatAt(job.updatedAt)}</td>
                      <td>
                        {job.errorCode === null ? (
                          <span className="muted">—</span>
                        ) : (
                          <span className="muted">
                            <code>{job.errorCode}</code>
                            {job.error === null ? null : ` · ${job.error}`}
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="button button--ghost"
                          disabled={busy || entry.game === null}
                          onClick={() => onCancel(entry.game?.slug ?? "", job.jobId)}
                        >
                          {busy ? "撤销中…" : "撤销"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </section>
    </main>
  );
}

/** 作业状态：执行中被请求取消时，说「正在停」而不是「已取消」。 */
function StatusBadge({ status, cancelRequested }: { status: string; cancelRequested: boolean }) {
  if (status === "running") {
    return cancelRequested ? (
      <span className="badge badge--pending">正在停</span>
    ) : (
      <span className="badge badge--pending">执行中</span>
    );
  }
  if (status === "pending") {
    return <span className="badge badge--pending">排队中</span>;
  }
  return <span className="badge">{status}</span>;
}
