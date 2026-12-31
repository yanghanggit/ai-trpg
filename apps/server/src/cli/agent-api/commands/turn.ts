/**
 * 回合推进：与 `agent-game` 同名同参数；一次请求推进一层，不级联。
 *
 * `appearance` / `deaths` 是开发期维护/补跑入口，正式客户端不调用。
 */

import type { Command } from "commander";
import { z } from "zod";
import { gameOption, optionalOption, requiredOption } from "../../args";
import { addApiCommand } from "../command";
import { type Job, runEmptyTurn, runJob, waitJobs } from "../jobs";

const GROUP = "回合推进";

const agentInput = z.object({
  game: z.string(),
  actor: z.array(z.string().trim().min(1)).min(1, "需要至少一个 --actor <actorName>"),
  hint: z.string().trim().min(1).optional(),
  expectedVersion: z.coerce.number().int().min(0).optional(),
});

const emptyInput = z.object({
  game: z.string(),
  actor: z.array(z.string().trim().min(1)).min(1, "需要至少一个 --actor <actorName>"),
  expectedVersion: z.coerce.number().int().min(0).optional(),
});

const stageInput = z.object({
  game: z.string(),
  stage: z.array(z.string().trim().min(1)).min(1, "需要至少一个 --stage <stageId|stageName>"),
  expectedVersion: z.coerce.number().int().min(0).optional(),
});

const appearanceInput = z.object({
  game: z.string(),
  actor: z.array(z.string().trim().min(1)).min(1, "需要至少一个 --actor <actorName>"),
});

const gameOnly = z.object({ game: z.string() });

export function registerTurnCommands(program: Command): void {
  addApiCommand(program, {
    name: "agent",
    group: GROUP,
    summary: "逐个推进 agent 回合：一个 actor 一个作业，等完再推下一个",
    options: [
      gameOption(),
      requiredOption("--actor <names...>", "actor 名称，可重复用或一次给多个"),
      optionalOption(
        "--hint <text>",
        "本回合临时指示；只进这次任务提示词，名单里每个 actor 都带上",
      ),
      optionalOption(
        "--expected-version <n>",
        "你读到的那份视图的版本；执行开始时比对，不一致即失败",
      ),
    ],
    schema: agentInput,
    run: async (input, client) => {
      const jobs: Job[] = [];
      for (const actor of input.actor) {
        jobs.push(
          await runJob(client, input.game, `/actors/${encodeURIComponent(actor)}/turns`, {
            ...(input.hint === undefined ? {} : { hint: input.hint }),
            ...(input.expectedVersion === undefined
              ? {}
              : { expectedVersion: input.expectedVersion }),
          }),
        );
      }
      return { jobs };
    },
  });

  addApiCommand(program, {
    name: "empty",
    group: GROUP,
    summary: "记空回合：没有动作可落的格子（死者/回合被拒的兜底），回合时刻照走一格",
    options: [
      gameOption(),
      requiredOption("--actor <names...>", "actor 名称，可重复用或一次给多个"),
      optionalOption("--expected-version <n>", "执行开始时比对；不一致即失败"),
    ],
    schema: emptyInput,
    run: async (input, client) => ({
      jobs: await runEmptyTurn(client, input.game, input.actor, input.expectedVersion),
    }),
  });

  addApiCommand(program, {
    name: "stage",
    group: GROUP,
    summary: "逐个推进舞台回合：一个舞台一个作业，等完再推下一个",
    options: [
      gameOption(),
      requiredOption("--stage <refs...>", "stageId 或 stageName，可重复用或一次给多个"),
      optionalOption("--expected-version <n>", "执行开始时比对；不一致即失败"),
    ],
    schema: stageInput,
    run: async (input, client) => {
      const jobs: Job[] = [];
      for (const stage of input.stage) {
        jobs.push(
          await runJob(client, input.game, "/turns/stage", {
            stage,
            ...(input.expectedVersion === undefined
              ? {}
              : { expectedVersion: input.expectedVersion }),
          }),
        );
      }
      return { jobs };
    },
  });

  addApiCommand(program, {
    name: "appearance",
    group: GROUP,
    summary: "按给定名单逐个重推外观：一个 actor 一个作业（活人重算 / 尸体刷死亡外观）",
    options: [
      gameOption(),
      requiredOption("--actor <names...>", "actor 名称，可重复用或一次给多个"),
    ],
    schema: appearanceInput,
    run: async (input, client) => {
      const { jobs } = (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/turns/appearance/jobs`,
        body: { actors: input.actor },
      })) as { jobs: { jobId: string }[] };
      return { jobs: await waitJobs(client, input.game, jobs) };
    },
  });

  addApiCommand(program, {
    name: "deaths",
    group: GROUP,
    summary: "补跑死亡：宣布未宣布的死者，等每具尸体的收尾作业跑完",
    options: [gameOption()],
    schema: gameOnly,
    run: async (input, client) => {
      const { deaths, jobs } = (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/turns/deaths`,
        body: {},
      })) as { deaths: unknown[]; jobs: { jobId: string }[] };
      return { deaths, jobs: await waitJobs(client, input.game, jobs) };
    },
  });
}
