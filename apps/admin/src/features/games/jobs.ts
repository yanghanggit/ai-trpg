import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAutoRefreshInterval } from "../autoRefresh";

/** 线上契约里的作业行与总览行；这里只读生成类型，不另抄一份字段。 */
export type JobView = components["schemas"]["Job"];
export type JobOverviewEntry = components["schemas"]["JobOverviewEntry"];

/**
 * 跨局的活跃作业：排队中的与执行中的。
 *
 * 后台不推进，所以这是唯一能看见「现在有什么在跑」的地方——按全局自动刷新开关重读。
 */
export function useActiveJobs() {
  return useQuery({
    queryKey: ["jobs", "active"],
    queryFn: async () => unwrap(await api.GET("/api/v1/jobs", { params: { query: {} } })).jobs,
    refetchInterval: useAutoRefreshInterval(),
  });
}

/** 读一条作业：等待终态与排查单条失败都用它。 */
export async function fetchJob(game: string, jobId: string): Promise<JobView> {
  return unwrap(
    await api.GET("/api/v1/games/{game}/jobs/{job}", {
      params: { path: { game, job: jobId } },
    }),
  ).job;
}

const POLL_INTERVAL_MS = 400;
const WAIT_TIMEOUT_MS = 600_000;

/**
 * 等到作业走到终态。
 *
 * 只认库里那一行：入队回执不算数。失败与取消都抛成 Error，带上服务端留的错误码，
 * 调用方据此说人话，不必解析文本。
 */
export async function waitForJob(
  game: string,
  jobId: string,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<JobView> {
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  const deadline = Date.now() + (options.timeoutMs ?? WAIT_TIMEOUT_MS);
  for (;;) {
    const job = await fetchJob(game, jobId);
    if (job.status === "succeeded") {
      return job;
    }
    if (job.status === "failed" || job.status === "canceled") {
      throw new Error(
        `${job.errorCode ?? job.status}：${job.error ?? (job.status === "canceled" ? "作业被取消" : "作业失败")}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(`等待作业超时：${jobId}（当前 ${job.status}）`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
}

/** 撤一个作业：排队中的当场撤，执行中的在落账前的检查点停下。 */
export async function cancelJob(
  game: string,
  jobId: string,
): Promise<{ outcome: "canceled" | "requested"; job: JobView }> {
  const payload = unwrap(
    await api.POST("/api/v1/games/{game}/jobs/{job}/cancel", {
      params: { path: { game, job: jobId } },
    }),
  );
  return { outcome: payload.outcome, job: payload.job };
}
