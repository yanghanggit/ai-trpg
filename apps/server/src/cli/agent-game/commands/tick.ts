/**
 * `tick`：直连数据库自己编排的五步循环，与 `agent-api tick` 同一套规则、不同传输。
 *
 * 一遍就是一条顺位：没有进行中的就开一条；顺着快照逐个槽位推（死者记空回合，
 * 轮到玩家控制的角色就停下不代交）；每个槽位都走过就推 world 收尾；收尾之后删掉，下一遍重新开。
 * 每一步之间重读顺位，拿旧视图会被 `expectedVersion` 拒。
 *
 * 服务器没有 tick 这个概念——手敲同样的命令也能走完，这里只是替你把那几下发出来。
 */

import type { Command } from "commander";
import { z } from "zod";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import { getGameStateSlice } from "../../../game/game-state";
import type { ActionOrderState } from "../../../game/kernel/action-order";
import {
  createActionOrderOp,
  readActionOrderOp,
  removeActionOrderOp,
} from "../../../game-ops/action-order";
import {
  advanceAgentTurns,
  advanceStage,
  advanceWorldPlaceholder,
  passTurn,
} from "../../../game-ops/play";
import { gameOption, gameRef, optionalOption } from "../../args";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "编排";

const tickInput = z.object({
  game: gameRef,
  ticks: z.coerce.number().int().positive().optional(),
  interval: z.coerce.number().int().nonnegative().optional(),
  open: z.boolean().optional(),
  strategy: z.enum(["line", "lanes"]).optional(),
  dryRun: z.boolean().optional(),
});

/** 顺位概览：时刻、名次、执行方、这一遍走过没有，死者标 `†`；分车道时按车道分段。 */
function tally(order: ActionOrderState): string {
  const describe = (slot: ActionOrderState["slots"][number], index: number) => {
    const mark = slot.alive ? "" : "†";
    const who = slot.control === "player" ? "玩家" : "agent";
    const walked = slot.empty ? "空" : slot.acted ? "✓" : "·";
    return `#${index + 1}${mark}(${who})${walked}`;
  };
  const lanes = new Map<string, string[]>();
  order.slots.forEach((slot, index) => {
    const key = slot.laneId ?? "";
    const line = lanes.get(key) ?? [];
    line.push(describe(slot, index));
    lanes.set(key, line);
  });
  const body = [...lanes.entries()]
    .map(([laneId, marks]) =>
      laneId === ""
        ? marks.join(" ")
        : `${order.stages.find((s) => s.stageId === laneId)?.name ?? laneId}: ${marks.join(" ")}`,
    )
    .join(" | ");
  return `第 ${order.clock} 刻 | ${body}`;
}

export function registerTickCommand(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "tick",
    group: GROUP,
    summary: "自己编排：开一条顺位、顺着快照逐个槽位推、world 收尾、删除，一遍一遍走",
    options: [
      gameOption(),
      optionalOption("--ticks <n>", "跑几遍，默认 1"),
      optionalOption("--interval <ms>", "两遍之间停多久，默认 0"),
      optionalOption("--open", "没有进行中的顺位时先开一条"),
      optionalOption("--strategy <line|lanes>", "开一条时用哪种布局，默认 line"),
      optionalOption("--dry-run", "只打印会怎么走，不推进"),
    ],
    schema: tickInput,
    run: async (input, ctx) =>
      ctx.db(async (db) => {
        const services = () => ({
          service: DEEPSEEK_SERVICE,
          inferenceService: DEEPSEEK_SERVICE,
          logger: ctx.log(),
        });
        const ticks = input.ticks ?? 1;
        const intervalMs = input.interval ?? 0;
        const dryRun = input.dryRun ?? false;

        const steps: string[] = [];
        let advanced = 0;
        let passed = 0;
        let skipped = 0;

        const pushStageAfterPass = async (
          result: { needsStage?: boolean; stage?: { id: string; name: string } } | undefined,
        ) => {
          if (result?.needsStage !== true || result.stage === undefined) {
            return;
          }
          const staged = await advanceStage(
            db,
            input.game,
            { stages: [result.stage.id] },
            services(),
          );
          const output = staged.results[0];
          steps.push(`舞台 ${result.stage.name} ${output?.ok === true ? "推过" : "没落账"}`);
        };

        for (let index = 1; index <= ticks; index += 1) {
          if (index > 1 && intervalMs > 0) {
            await new Promise((done) => setTimeout(done, intervalMs));
          }

          const state = await getGameStateSlice(db, input.game);
          if (state.game.status !== "active") {
            steps.push(`[tick ${index}] 游戏已关闭（${state.game.status}），收工`);
            break;
          }

          // 上一遍收尾过的那一条先删掉：一局同时只允许一条进行中。
          let order = (await readActionOrderOp(db, input.game)).order;
          if (order === null && !dryRun) {
            if (input.open !== true) {
              throw new Error("没有进行中的行动顺位：先开一条，或加 --open");
            }
            order = (await createActionOrderOp(db, input.game, input.strategy)).order;
            steps.push(`[tick] 开了一条行动顺位（${order.strategy}）`);
          }

          if (dryRun) {
            steps.push(
              order === null
                ? "会先开一条新顺位（名次由服务端按敏捷排）"
                : `快照上 ${order.slots.length} 个槽位：${tally(order)}`,
            );
            continue;
          }
          if (order === null) {
            throw new Error("行动顺位开了却读不回来");
          }
          steps.push(`[tick ${index}] 顺位 ${order.id.slice(0, 8)}：${tally(order)}`);
          /** world 收尾之后这一条就完成了：五步循环的最后一步是把它删掉。 */
          let closedId: string | null = null;

          // 走完这一遍：每个槽位一次，最后 world 收尾。上限防呆，正常一条顺位用不到。
          for (let step = 0; step <= order.slots.length + 1; step += 1) {
            const current = (await readActionOrderOp(db, input.game)).order;
            if (current === null) {
              steps.push("顺位在 tick 中途被移除");
              break;
            }
            if (current.worldPending) {
              await advanceWorldPlaceholder(db, input.game);
              closedId = current.id;
              steps.push("world 收尾回合");
              break;
            }
            // 名单顺序推，推完一个重读：下一个人可能是同车道的下一个。
            const next = current.nextActors[0];
            if (next === undefined) {
              steps.push("名单上已经没人了，收工");
              skipped += 1;
              break;
            }

            // 死者不编动作：替它记一个空回合，时间照走一格；轮到玩家控制的角色就停下不代交。
            if (!next.alive) {
              const passedTurn = await passTurn(
                db,
                input.game,
                { actors: [next.actorName], expectedVersion: current.gameVersion },
                {
                  inferenceService: DEEPSEEK_SERVICE,
                },
              );
              steps.push(`${next.actorName} 空回合（已死）`);
              passed += 1;
              await pushStageAfterPass(passedTurn.results[0]);
              continue;
            }
            if (next.control === "player") {
              steps.push(`${next.actorName} 由玩家控制，tick 不代交（活人跳过走 wait）`);
              break;
            }

            // 舞台名单在这一回合**之前**读：move 会当场换舞台，事后再读就是到达地了。
            // 每人读一次，而不是沿用这一遍开始时的快照——前一个人可能已经改过世界。
            const stage = stageOfActor(await getGameStateSlice(db, input.game), next.actorId);
            const { results } = await advanceAgentTurns(
              db,
              input.game,
              { actors: [next.actorName], expectedVersion: current.gameVersion },
              services(),
            );
            const result = results[0];
            if (result === undefined || !result.ok) {
              // 计划被拒：这一回合没有落账，格子也不会勾——记一个空回合把它挪开。
              const fresh = (await readActionOrderOp(db, input.game)).order;
              const passedTurn = await passTurn(
                db,
                input.game,
                {
                  actors: [next.actorName],
                  ...(fresh === null ? {} : { expectedVersion: fresh.gameVersion }),
                },
                {
                  inferenceService: DEEPSEEK_SERVICE,
                },
              );
              steps.push(
                `${next.actorName} 回合被拒（${result?.plan === null ? "没有有效计划" : "落账失败"}），记为空回合`,
              );
              passed += 1;
              await pushStageAfterPass(passedTurn.results[0]);
              continue;
            }
            advanced += 1;
            steps.push(`推进 ${next.actorName}`);
            const express = result.stage ?? stage;
            if (result.needsStage && express !== undefined) {
              const staged = await advanceStage(
                db,
                input.game,
                { stages: [express.id] },
                services(),
              );
              const output = staged.results[0];
              steps.push(`舞台 ${express.name} ${output?.ok === true ? "推过" : "没落账"}`);
            }
          }

          if (closedId === null) {
            steps.push(`[tick ${index}] 这一遍没走完，停在当前槽位`);
            continue;
          }
          await removeActionOrderOp(db, input.game, closedId);
          steps.push(`[tick ${index}] 这一遍已收尾，删掉顺位`);
        }

        return { game: input.game, ticks, advanced, passed, skipped, dryRun, steps };
      }),
  });
}

/** 这个 actor 此刻在哪个舞台：按 id 找，同名角色可能分处两个舞台。 */
function stageOfActor(state: Awaited<ReturnType<typeof getGameStateSlice>>, actorId: string) {
  return state.world.stages.find((stage) => stage.actors.some((actor) => actor.id === actorId));
}
