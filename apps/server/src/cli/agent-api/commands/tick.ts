/**
 * `tick`：客户端自己编排的推进。服务器没有 tick 这个概念——手点同样的顺序也能走完。
 *
 * 一轮就是五步循环的一遍：开一条 → 顺着快照逐个槽位推（死者记空回合，轮到玩家控制的角色就停下不代交）
 * → world 收尾 → 删掉 → 下一遍重新开。每一步之间都重读顺位，拿旧视图会被服务端拒。
 */

import { z } from "zod";
import { gameOption, optionalOption } from "../../args";
import { note } from "../../io";
import { ApiFailure } from "../client";
import { addApiCommand } from "../command";
import { type Job, runEmptyTurn, runJob } from "../jobs";

type Slot = {
  actorId: string;
  actorName: string;
  control: "agent" | "player";
  alive: boolean;
  acted: boolean;
  empty: boolean;
};

type Order = {
  id: string;
  status: "active" | "completed";
  gameClock: number;
  gameVersion: number;
  slots: Slot[];
  /** 名单：每条车道第一个还没走过账的槽位；`line` 只有一条车道。 */
  nextActors: {
    actorId: string;
    actorName: string;
    control: "agent" | "player";
    alive: boolean;
    laneId: string | null;
  }[];
  worldTurnPending: boolean;
};

/** `/state` 是控制面投影，只取 tick 需要的事实，不整份建模。 */
type Snapshot = {
  status: string;
  version: number;
  stageOf: Map<string, { id: string; name: string }>;
};

const tickInput = z.object({
  game: z.string(),
  ticks: z.coerce.number().int().positive().optional(),
  interval: z.coerce.number().int().nonnegative().optional(),
  open: z.boolean().optional(),
  layout: z.enum(["line", "lanes"]).optional(),
  dryRun: z.boolean().optional(),
});

function unwrap<T>(payload: unknown, key: string): T {
  const record = typeof payload === "object" && payload !== null ? payload : {};
  const value = (record as Record<string, unknown>)[key];
  if (value === undefined) {
    throw new Error(`响应里没有 ${key}：${JSON.stringify(payload).slice(0, 200)}`);
  }
  return value as T;
}

/** 顺位概览：时刻、名次、执行方、这一遍走过没有，死者标 `†`。 */
function tally(order: Order): string {
  return `第 ${order.gameClock} 刻 | ${order.slots
    .map((slot, index) => {
      const mark = slot.alive ? "" : "†";
      const who = slot.control === "player" ? "玩家" : "agent";
      const walked = slot.empty ? "空" : slot.acted ? "✓" : "·";
      return `#${index + 1}${mark}(${who})${walked}`;
    })
    .join(" ")}`;
}

/** 视图过期是 tick 自己的簿记错，不是这个 actor 的失败：按错误码认，不解析文本。 */
function isStaleView(error: unknown): boolean {
  return error instanceof ApiFailure && error.code === "stale_view";
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerTickCommand(program: Parameters<typeof addApiCommand>[0]): void {
  addApiCommand(program, {
    name: "tick",
    group: "编排",
    summary: "客户端自己编排：开一条顺位、顺着快照逐个槽位推、world 收尾、删除，一遍一遍走",
    options: [
      gameOption(),
      optionalOption("--ticks <n>", "跑几遍，默认 1"),
      optionalOption("--interval <ms>", "两遍之间停多久，默认 0"),
      optionalOption("--open", "没有进行中的顺位时先开一条"),
      optionalOption("--layout <line|lanes>", "开一条时用哪种布局，默认 line"),
      optionalOption("--dry-run", "只打印会怎么走，不发推进请求"),
    ],
    schema: tickInput,
    run: async (input, client) => {
      const ticks = input.ticks ?? 1;
      const intervalMs = input.interval ?? 0;
      const dryRun = input.dryRun ?? false;
      const gamePath = `/games/${encodeURIComponent(input.game)}`;

      const snapshot = async (): Promise<Snapshot> => {
        const state = unwrap<{
          game: { status: string; version: number };
          world: { stages: { id: string; name: string; actors: { id: string }[] }[] };
        }>(await client.call({ method: "GET", path: `${gamePath}/state` }), "state");
        const stageOf = new Map<string, { id: string; name: string }>(
          state.world.stages.flatMap((stage) =>
            stage.actors.map((actor) => [actor.id, { id: stage.id, name: stage.name }] as const),
          ),
        );
        return { status: state.game.status, version: state.game.version, stageOf };
      };

      const readOrder = async (): Promise<Order | null> =>
        unwrap<Order | null>(
          await client.call({ method: "GET", path: `${gamePath}/action-orders/current` }),
          "order",
        );

      const openOrder = async (): Promise<void> => {
        await client.call({
          method: "POST",
          path: `${gamePath}/action-orders`,
          body: { layout: input.layout },
        });
      };

      const removeOrder = async (orderId: string): Promise<void> => {
        await client.call({
          method: "DELETE",
          path: `${gamePath}/action-orders/${encodeURIComponent(orderId)}`,
        });
      };

      /** 推一个回合；`stale_view` 时重读一次再试，其余失败原样回一句。 */
      const runTurn = async (
        path: string,
        body: Record<string, unknown>,
      ): Promise<{
        failure: string | null;
        needsStage: boolean;
        stage?: { id: string; name: string };
      }> => {
        try {
          const job = await runJob(client, input.game, path, body);
          return {
            failure: null,
            needsStage: job.result?.needsStage ?? true,
            ...(job.result?.stage === undefined ? {} : { stage: job.result.stage }),
          };
        } catch (error) {
          if (!isStaleView(error)) {
            return { failure: reason(error), needsStage: true };
          }
          const fresh = await readOrder();
          if (fresh === null) {
            return { failure: reason(error), needsStage: true };
          }
          try {
            const job = await runJob(client, input.game, path, {
              ...body,
              expectedVersion: fresh.gameVersion,
            });
            return {
              failure: null,
              needsStage: job.result?.needsStage ?? true,
              ...(job.result?.stage === undefined ? {} : { stage: job.result.stage }),
            };
          } catch (retry) {
            return { failure: reason(retry), needsStage: true };
          }
        }
      };

      /** 空回合之后若外观变化通知到舞台，补一次舞台回合。 */
      const pushStageAfterEmpty = async (jobs: readonly Job[]) => {
        const hit = jobs.find((job) => job.result?.needsStage === true);
        const stageRef = hit?.result?.stage;
        if (stageRef === undefined) {
          return;
        }
        const staged = await runTurn("/turns/stage", { stage: stageRef.id });
        if (staged.failure !== null) {
          note(`  ${stageRef.name}: stage 回合失败（${staged.failure}），继续`);
        }
      };

      /** 一个槽位：死者记空回合，轮到玩家控制的角色就停下不代交，其余跑 agent 循环；回合失败后补空回合是开发期兜底。 */
      const stepOne = async (
        order: Order,
      ): Promise<{ advanced: boolean; emptyTurn: boolean; halted?: boolean }> => {
        // 名单顺序推，推完一个重读：下一个人可能是同车道的下一个。
        const next = order.nextActors[0];
        if (next === undefined) {
          return { advanced: false, emptyTurn: false };
        }
        const stage = (await snapshot()).stageOf.get(next.actorId);
        const where = stage?.name ?? "（认不出舞台）";
        if (dryRun) {
          note(`  ${where}: 会轮到 ${next.actorName}${next.alive ? "" : "（已死，空回合）"}`);
          return { advanced: false, emptyTurn: false };
        }
        if (!next.alive) {
          const emptyJobs = await runEmptyTurn(
            client,
            input.game,
            [next.actorName],
            order.gameVersion,
          );
          note(`  ${where}: ${next.actorName} 空回合（已死）`);
          await pushStageAfterEmpty(emptyJobs);
          return { advanced: false, emptyTurn: true };
        }
        if (next.control === "player") {
          note(`  ${where}: ${next.actorName} 由玩家控制，tick 不代交（活人跳过走 wait）`);
          return { advanced: false, emptyTurn: false, halted: true };
        }

        note(`  ${where}: 推进 ${next.actorName}`);
        const outcome = await runTurn(`/actors/${encodeURIComponent(next.actorName)}/turns`, {
          expectedVersion: order.gameVersion,
        });
        if (outcome.failure !== null) {
          note(`  ${where}: 回合失败（${outcome.failure}），记为这一位空回合`);
          const fresh = await readOrder();
          const emptyJobs = await runEmptyTurn(
            client,
            input.game,
            [next.actorName],
            fresh?.gameVersion,
          );
          await pushStageAfterEmpty(emptyJobs);
          return { advanced: false, emptyTurn: true };
        }
        // 结果没指定表达舞台时推他动手时所在的那一处，所以名单在回合之前读。
        const express = outcome.stage ?? stage;
        if (outcome.needsStage && express !== undefined) {
          const staged = await runTurn("/turns/stage", { stage: express.id });
          if (staged.failure !== null) {
            note(`  ${where}: stage 回合失败（${staged.failure}），继续`);
          }
        }
        return { advanced: true, emptyTurn: false };
      };

      const open = input.open === true;
      let advanced = 0;
      let emptyTurns = 0;
      let skipped = 0;
      for (let index = 1; index <= ticks; index += 1) {
        if (index > 1 && intervalMs > 0) {
          await new Promise((done) => setTimeout(done, intervalMs));
        }
        const state = await snapshot();
        if (state.status !== "active") {
          note(`[tick ${index}] 游戏已关闭（${state.status}），收工`);
          break;
        }

        let order = await readOrder();
        // 上一遍已经收尾的那一条先删掉：一局同时只允许一条进行中。
        if (order !== null && order.status === "completed" && !dryRun) {
          await removeOrder(order.id);
          note("[tick] 删掉上一遍已收尾的顺位");
          order = null;
        }
        if (order === null) {
          if (!open && !dryRun) {
            throw new Error("没有进行中的行动顺位：先开一条，或加 --open");
          }
          if (!dryRun) {
            await openOrder();
            note("[tick] 开了一条行动顺位");
            order = await readOrder();
          }
        }

        note(
          `[tick ${index}] v${order?.gameVersion ?? state.version} 顺位 ${order?.id.slice(0, 8) ?? "（dry-run）"}`,
        );
        if (dryRun) {
          // 没有进行中的顺位时快照还不存在：名次由服务端按敏捷排，dry-run 不替你开。
          note(
            order === null
              ? "  会先开一条新顺位（名次由服务端按敏捷排）"
              : `  快照上 ${order.slots.length} 个槽位：${tally(order)}`,
          );
          continue;
        }

        // 顺着快照走完这一遍：每个槽位一次，最后 world 收尾。
        /** 收尾之后这一条就完成了：五步循环的最后一步是把它删掉。 */
        let closedId: string | null = null;
        for (;;) {
          const current = await readOrder();
          if (current === null) {
            throw new Error("行动顺位在 tick 中途被移除");
          }
          if (current.worldTurnPending) {
            note("  world 收尾回合");
            const world = await runTurn("/turns/world", {});
            if (world.failure !== null) {
              note(`  world 收尾失败（${world.failure}）`);
              skipped += 1;
              break;
            }
            closedId = current.id;
            break;
          }
          if (current.nextActors.length === 0) {
            note("  名单上已经没人了，收工");
            skipped += 1;
            break;
          }
          const outcome = await stepOne(current);
          advanced += outcome.advanced ? 1 : 0;
          emptyTurns += outcome.emptyTurn ? 1 : 0;
          if (outcome.halted === true) {
            skipped += 1;
            break;
          }
        }

        if (closedId !== null) {
          // 收尾之后删掉：下一遍重新开一条，快照与账都从零开始。
          await removeOrder(closedId);
          note(`[tick ${index}] 这一遍已收尾，删掉顺位`);
        } else {
          const done = await readOrder();
          if (done !== null) {
            note(`[tick ${index}] 顺位：${tally(done)}`);
          }
        }
      }

      return { game: input.game, ticks, advanced, emptyTurns, skipped, dryRun };
    },
  });
}
