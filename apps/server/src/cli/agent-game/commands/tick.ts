/**
 * `tick`：直连数据库自己编排的五步循环，与 `agent-api tick` 同一套规则、不同传输。
 *
 * 一轮就是一次完整行动轮：没有进行中的就开一轮；顺着回合顺位逐个槽位推（死者记空回合，
 * 轮到玩家控制的角色就停下不代交）；每个槽位都走过就推 world 占位回合并收轮；收轮之后删掉，下一轮重新开。
 * 每一步之间重读行动轮，拿旧视图会被 `expectedVersion` 拒。
 *
 * 服务器没有 tick 这个概念——手敲同样的命令也能走完，这里只是替你把那几下发出来。
 */

import type { Command } from "commander";
import { z } from "zod";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import { getGameStateSlice } from "../../../game/game-state";
import type { RoundState } from "../../../game/kernel/round";
import {
  advanceAgentTurns,
  advanceStage,
  advanceWorldPlaceholder,
  emptyTurn,
} from "../../../game-ops/play";
import { createRoundOp, readRoundOp, removeRoundOp } from "../../../game-ops/round";
import { gameOption, gameRef, optionalOption } from "../../args";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "编排";

const tickInput = z.object({
  game: gameRef,
  ticks: z.coerce.number().int().positive().optional(),
  interval: z.coerce.number().int().nonnegative().optional(),
  open: z.boolean().optional(),
  layout: z.enum(["line", "lanes"]).optional(),
  dryRun: z.boolean().optional(),
});

/** 行动轮概览：时刻、名次、执行方、这一轮走过没有，死者标 `†`；分车道时按车道分段。 */
function tally(round: RoundState): string {
  const describe = (slot: RoundState["slots"][number], index: number) => {
    const mark = slot.alive ? "" : "†";
    const who = slot.control === "player" ? "玩家" : "agent";
    const walked = slot.empty ? "空" : slot.acted ? "✓" : "·";
    return `#${index + 1}${mark}(${who})${walked}`;
  };
  const lanes = new Map<string, string[]>();
  round.slots.forEach((slot, index) => {
    const key = slot.laneId ?? "";
    const line = lanes.get(key) ?? [];
    line.push(describe(slot, index));
    lanes.set(key, line);
  });
  const body = [...lanes.entries()]
    .map(([laneId, marks]) =>
      laneId === ""
        ? marks.join(" ")
        : `${round.stageTurns.find((s) => s.stageId === laneId)?.name ?? laneId}: ${marks.join(" ")}`,
    )
    .join(" | ");
  return `第 ${round.roundClock} 行动轮 · 第 ${round.turnClock} 刻 | ${body}`;
}

export function registerTickCommand(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "tick",
    group: GROUP,
    summary: "自己编排：开一轮、按回合顺位逐个槽位推、world 占位回合、删除，逐轮走",
    options: [
      gameOption(),
      optionalOption("--ticks <n>", "跑几遍，默认 1"),
      optionalOption("--interval <ms>", "两遍之间停多久，默认 0"),
      optionalOption("--open", "没有进行中的行动轮时先开一轮"),
      optionalOption("--layout <line|lanes>", "开一条时用哪种布局，默认 line"),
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
        let emptyTurns = 0;
        let skipped = 0;

        const pushStageAfterEmpty = async (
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
            steps.push(`[tick ${index}] 游戏已关闭（${state.game.status}），停止`);
            break;
          }

          // 上一轮已收轮的行动轮先删掉：一局同时只允许一个进行中。
          let round = (await readRoundOp(db, input.game)).round;
          if (round === null && !dryRun) {
            if (input.open !== true) {
              throw new Error("没有进行中的行动轮：先开一轮，或加 --open");
            }
            round = (await createRoundOp(db, input.game, input.layout)).round;
            steps.push(`[tick] 开了一轮（${round.layout}）`);
          }

          if (dryRun) {
            steps.push(
              round === null
                ? "会先开一轮（回合顺位名次由服务端按敏捷排）"
                : `快照上 ${round.slots.length} 个槽位：${tally(round)}`,
            );
            continue;
          }
          if (round === null) {
            throw new Error("行动轮开了却读不回来");
          }
          steps.push(`[tick ${index}] 行动轮 ${round.id.slice(0, 8)}：${tally(round)}`);
          /** world 占位回合之后这一轮就完成了：五步循环的最后一步是把它删掉。 */
          let closedId: string | null = null;

          // 走完这一轮：每个槽位一次，最后 world 占位回合。上限防呆，正常一轮用不到。
          for (let step = 0; step <= round.slots.length + 1; step += 1) {
            const current = (await readRoundOp(db, input.game)).round;
            if (current === null) {
              steps.push("行动轮在 tick 中途被移除");
              break;
            }
            if (current.worldTurnPending) {
              await advanceWorldPlaceholder(db, input.game);
              closedId = current.id;
              steps.push("world 占位回合");
              break;
            }
            // 名单顺序推，推完一个重读：下一个人可能是同车道的下一个。
            const next = current.nextActors[0];
            if (next === undefined) {
              steps.push("名单上已经没人了，收轮");
              skipped += 1;
              break;
            }

            // 死者不编动作：替它记一个空回合，时间照走一格；轮到玩家控制的角色就停下不代交。
            if (!next.alive) {
              const emptied = await emptyTurn(
                db,
                input.game,
                { actors: [next.actorName], expectedVersion: current.gameVersion },
                {
                  inferenceService: DEEPSEEK_SERVICE,
                },
              );
              steps.push(`${next.actorName} 空回合（已死）`);
              emptyTurns += 1;
              await pushStageAfterEmpty(emptied.results[0]);
              continue;
            }
            if (next.control === "player") {
              steps.push(`${next.actorName} 由玩家控制，tick 不代交（活人跳过走 wait）`);
              break;
            }

            // 舞台名单在这一回合**之前**读：move 会当场换舞台，事后再读就是到达地了。
            // 每人读一次，而不是沿用这一轮开始时的快照——前一个人可能已经改过世界。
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
              const fresh = (await readRoundOp(db, input.game)).round;
              const emptied = await emptyTurn(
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
              steps.push(`${next.actorName} 回合被拒，记为空回合`);
              emptyTurns += 1;
              await pushStageAfterEmpty(emptied.results[0]);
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
            steps.push(`[tick ${index}] 这一轮没走完，停在当前槽位`);
            continue;
          }
          await removeRoundOp(db, input.game, closedId);
          steps.push(`[tick ${index}] 这一轮已收轮，删掉行动轮`);
        }

        return { game: input.game, ticks, advanced, emptyTurns, skipped, dryRun, steps };
      }),
  });
}

/** 这个 actor 此刻在哪个舞台：按 id 找，同名角色可能分处两个舞台。 */
function stageOfActor(state: Awaited<ReturnType<typeof getGameStateSlice>>, actorId: string) {
  return state.world.stages.find((stage) => stage.actors.some((actor) => actor.id === actorId));
}
