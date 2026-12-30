import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { api } from "../../api/client";
import { waitForJob } from "./jobs";
import type { MemoryOwner } from "./useGameData";
import { useRefreshGame } from "./useRefreshGame";

/**
 * 控制面写操作集合。
 *
 * 后台不推进回合：开场、推谁、什么时候收尾都是客户端编排者的事。
 * 这里只剩运维自己的动作：关一局、压缩记忆、探针与导出。
 */
export function useGameActions(slug: string) {
  const refresh = useRefreshGame(slug);

  async function closeGame(input: { reason: string }): Promise<void> {
    unwrap(
      await api.POST("/api/v1/games/{game}/close", {
        params: { path: { game: slug } },
        body: { reason: input.reason },
      }),
    );
    await refresh();
  }

  /** 压缩记忆：入队、等到终态，回逐条读数（摘要正文留在记忆里）。 */
  async function compact(input: { owner: MemoryOwner | "all"; name?: string }): Promise<unknown> {
    const { job } = unwrap(
      await api.POST("/api/v1/games/{game}/compact", {
        params: { path: { game: slug } },
        body: {
          owner: input.owner,
          ...(input.name === undefined || input.name.length === 0 ? {} : { name: input.name }),
        },
      }),
    );
    const done = await waitForJob(slug, job.jobId);
    await refresh();
    return { results: done.result?.compacted ?? [] };
  }

  /** 探针：入队、等到终态，回它的回答。 */
  async function probe(input: {
    message: string;
    /** 与记忆读取同一套门牌：问谁就是读谁。 */
    owner: MemoryOwner;
    name?: string;
  }): Promise<components["schemas"]["GameProbe"]> {
    const { job } = unwrap(
      await api.POST("/api/v1/games/{game}/probe", {
        params: { path: { game: slug } },
        body: {
          owner: input.owner,
          ...(input.name === undefined || input.name.length === 0 ? {} : { name: input.name }),
          message: input.message,
        },
      }),
    );
    const done = await waitForJob(slug, job.jobId);
    const answer = done.result?.probe;
    if (answer === undefined || answer === null) {
      throw new Error("探针没有回答案");
    }
    return answer;
  }

  async function snapshot(): Promise<unknown> {
    return unwrap(
      await api.POST("/api/v1/games/{game}/snapshot", {
        params: { path: { game: slug } },
        body: {},
      }),
    );
  }

  /**
   * 跑一次故事总结：入队、等到终态，回作业结果（含落盘路径）。
   *
   * 多次迭代 LLM 在作业里跑，所以这里等的是库里那一行，不是请求的回执。
   */
  async function story(): Promise<{ path?: string }> {
    const { job } = unwrap(
      await api.POST("/api/v1/games/{game}/story", { params: { path: { game: slug } } }),
    );
    const done = await waitForJob(slug, job.jobId);
    return done.result === null
      ? {}
      : { ...(done.result.path === undefined ? {} : { path: done.result.path }) };
  }

  return {
    closeGame,
    compact,
    probe,
    snapshot,
    story,
    refresh,
  };
}
