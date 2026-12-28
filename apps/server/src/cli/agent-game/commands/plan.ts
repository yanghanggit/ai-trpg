/** 计划：`plan-create` / `plan-get` / `plan-execute` / `plan-delete`。 */

import type { Command } from "commander";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import {
  createTurnPlanOp,
  deleteTurnPlanOp,
  executeTurnPlanOp,
  readTurnPlanOp,
} from "../../../game-ops/plans";
import {
  planCreateInputOf,
  planCreateOptions,
  planCreateSchema,
  planExecuteOptions,
  planExecuteSchema,
  planGetOptions,
  planGetSchema,
} from "../../plan";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "计划";

function services(ctx: CommandContext) {
  return {
    service: DEEPSEEK_SERVICE,
    inferenceService: DEEPSEEK_SERVICE,
    logger: ctx.log(),
  };
}

export function registerPlanCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "plan-create",
    group: GROUP,
    summary: "建一份计划：规划、定型与当期校验，返回就绪计划",
    options: planCreateOptions(),
    schema: planCreateSchema,
    run: async (input, ctx) =>
      ctx.db((db) =>
        createTurnPlanOp(
          db,
          input.game,
          planCreateInputOf(input),
          services(ctx),
          input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion },
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "plan-get",
    group: GROUP,
    summary: "读一份计划：规划中或就绪",
    options: planGetOptions(),
    schema: planGetSchema,
    run: async (input, ctx) => ctx.db((db) => readTurnPlanOp(db, input.game, input.plan)),
  });

  addCommand(program, ctx, {
    name: "plan-execute",
    group: GROUP,
    summary: "执行一份就绪计划：落账并消费，成功或被拒都删掉计划",
    options: planExecuteOptions(),
    schema: planExecuteSchema,
    run: async (input, ctx) =>
      ctx.db(async (db) => {
        const outcome = await executeTurnPlanOp(
          db,
          input.game,
          input.plan,
          services(ctx),
          input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion },
        );
        return { kind: outcome.kind, result: outcome.result };
      }),
  });

  addCommand(program, ctx, {
    name: "plan-delete",
    group: GROUP,
    summary: "放弃一份计划：不再可执行",
    options: planGetOptions(),
    schema: planGetSchema,
    run: async (input, ctx) => ctx.db((db) => deleteTurnPlanOp(db, input.game, input.plan)),
  });
}
