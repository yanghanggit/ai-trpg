import type { JobOverviewEntry } from "../../features/games/jobs";

/** 作业总览：跨局的活跃作业，只读 + 一个「取消」。 */
export type JobsData = {
  jobs?: JobOverviewEntry[];
  jobsError?: string;
  /** 正在撤哪一条：按钮先禁着，免得连点把同一条撤两遍。 */
  busyJobId?: string;
  /** 上一次撤销的结果：排队中当场撤、执行中只是「已请求」。 */
  actionNote?: string;
  actionError?: string;
};

export type JobsHandlers = {
  onRefresh: () => void;
  onCancel: (game: string, jobId: string) => void;
  /** 跳进这一局的作业历史（按局的 `status=all` 列表在 CLI 与 HTTP 上）。 */
  onOpenGame: (slug: string) => void;
};
