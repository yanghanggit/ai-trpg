/**
 * 玩家接管与单动作提交：`take-control` / `release-control` / `player-*`。
 *
 * 参数与帮助在这里，动作 → 服务层调用的映射在 `game-ops` 的动作分派里，
 * 与 HTTP 的动作端点共用同一份；本文件不重复挑选依赖。
 */

import type { Command } from "commander";
import { z } from "zod";
import { DEEPSEEK_SERVICE } from "../../../deepseek";
import { EQUIPMENT_SLOTS, type EquipmentSlot, type WearTarget } from "../../../game/kernel/types";
import type { PlayerActionRequest } from "../../../game-ops";
import {
  readVisitedStages,
  releaseControlOp,
  submitPlayerAction,
  takeControlOp,
} from "../../../game-ops";
import {
  actorOption,
  actorRef,
  gameOption,
  gameRef,
  itemName,
  nonEmptyText,
  optionalOption,
  requiredOption,
} from "../../args";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "玩家动作";

const gameAndActor = { game: gameRef, actor: actorRef };

/** 每句台词都可以带一个 `--reason`：写进自己的记忆，替代模型的 `mind`。 */
const reasonOption = () => optionalOption("--reason <text>", "记入记忆的理由");

const messageOption = () => requiredOption("--message <text>", "内容文本");

const targetOption = (flags = "--target <actorName>", description = "目标 actor 名称") =>
  requiredOption(flags, description);

const itemOption = () => requiredOption("--item <name>", "道具名");

/** 命令式：`--item` 可重复，一次说清穿什么或脱什么（模型那边用的是同两条）。 */
const itemsOption = () => requiredOption("--item <names...>", "道具名；可重复用或一次给多个");

const slotsOption = () =>
  optionalOption("--slot <slots...>", "可选：要脱下的槽位（weapon / armor / accessory），可重复");

/** 目标态：`--set armor=护甲名` 说穿哪件，`--clear armor` 说空哪格。 */
const setOption = () =>
  optionalOption("--set <slot=item...>", "要改成的一格，可重复：armor=护甲名");
const clearOption = () =>
  optionalOption("--clear <slots...>", "要脱空的槽位（weapon / armor / accessory），可重复");

const controlInput = z.object({ ...gameAndActor });

const talkInput = z.object({
  ...gameAndActor,
  target: actorRef,
  message: nonEmptyText("--message"),
  reason: z.string().trim().min(1).optional(),
});

const moveInput = z.object({
  ...gameAndActor,
  to: nonEmptyText("--to <stageId|stageName>"),
});

const targetInput = z.object({ ...gameAndActor, target: actorRef });

const pickupInput = z.object({
  ...gameAndActor,
  anchor: z.string().trim().min(1, "需要 --anchor <label>"),
  item: itemName,
});

const targetItemInput = z.object({ ...gameAndActor, target: actorRef, item: itemName });

/** 搜刮不传 `--item` 就是搬空尸体：列表可重复给，也可一次给多个名字。 */
const lootInput = z.object({
  ...gameAndActor,
  target: actorRef,
  item: z.array(z.string().trim().min(1)).optional(),
});

const useInput = z
  .object({
    ...gameAndActor,
    item: itemName,
    target: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    anchor: z.string().trim().min(1).optional(),
  })
  .refine((input) => (input.target === undefined) !== (input.stage === undefined), {
    message: "player-use 需要 --target 或 --stage 二选一",
  })
  .refine((input) => input.anchor === undefined || input.stage !== undefined, {
    message: "player-use 的 --anchor 只能与 --stage 一起使用",
  });

const fitInput = z.object({
  ...gameAndActor,
  item: itemName,
  anchor: z.string().trim().min(1),
});

const equipInput = z.object({
  ...gameAndActor,
  item: z.array(itemName).min(1),
});

/** 脱下：道具名与槽位至少给一个，可以混着给。 */
const unequipInput = z
  .object({
    ...gameAndActor,
    item: z.array(itemName).min(1).optional(),
    slot: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
  })
  .refine((input) => input.item !== undefined || input.slot !== undefined, {
    message: "需要 --item 或 --slot",
  });

/** `槽=道具名`：命令行把目标状态写成键值对，一条参数说清一格。 */
const setPairInput = z
  .string()
  .trim()
  .regex(
    new RegExp(`^(${EQUIPMENT_SLOTS.join("|")})=.+$`),
    `格式是 槽=道具名，例如 armor=护甲名；槽只能是 ${EQUIPMENT_SLOTS.join(" / ")}`,
  );
const wearInput = z
  .object({
    ...gameAndActor,
    set: z.array(setPairInput).min(1).optional(),
    clear: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
  })
  .refine((input) => input.set !== undefined || input.clear !== undefined, {
    message: "换装需要 --set 或 --clear 至少一个",
  });

/** `槽=道具名` 的一组写法 → 目标状态；`--set` 与 `--clear` 撞在同一格时 `--clear` 算数。 */
function wearSlotsOf(input: { set?: readonly string[]; clear?: readonly string[] }): WearTarget {
  const slots: WearTarget = {};
  for (const pair of input.set ?? []) {
    // 只按第一个 `=` 切：道具名里带等号也还认得出来。
    const at = pair.indexOf("=");
    slots[pair.slice(0, at) as EquipmentSlot] = pair.slice(at + 1);
  }
  for (const slot of (input.clear ?? []) as readonly EquipmentSlot[]) {
    slots[slot] = null;
  }
  return slots;
}

const recognizeInput = z.object({
  ...gameAndActor,
  target: actorRef,
  as: nonEmptyText("--as <name>"),
});

const routeInput = z.object({
  ...gameAndActor,
  from: z.string().optional(),
  to: nonEmptyText("--to"),
});

/** 玩家动作共用同一组服务：计划用 `service`，结算后的增量用 `inferenceService`。 */
const services = { service: DEEPSEEK_SERVICE, inferenceService: DEEPSEEK_SERVICE };

export function registerPlayerCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "take-control",
    group: GROUP,
    summary: "把 actor 标记为玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, ctx) => ctx.db((db) => takeControlOp(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "release-control",
    group: GROUP,
    summary: "解除玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, ctx) => ctx.db((db) => releaseControlOp(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "player-say",
    group: GROUP,
    summary: "对同舞台目标说一句（占一个行动）",
    options: [gameOption(), actorOption(), targetOption(), messageOption(), reasonOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, actionOf(input, { kind: "say" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-whisper",
    group: GROUP,
    summary: "私语：只有目标听见",
    options: [gameOption(), actorOption(), targetOption(), messageOption(), reasonOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          actionOf(input, { kind: "whisper" }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-announce",
    group: GROUP,
    summary: "对全场宣告",
    options: [gameOption(), actorOption(), messageOption(), reasonOption()],
    schema: talkInput.omit({ target: true }),
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          {
            kind: "announce",
            message: input.message,
            ...(input.reason === undefined ? {} : { reason: input.reason }),
          },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-call",
    group: GROUP,
    summary: "跨舞台传音：双方需会 call，目标必须用真名",
    options: [
      gameOption(),
      actorOption(),
      targetOption("--target <trueName>", "目标的真名"),
      messageOption(),
      reasonOption(),
    ],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          actionOf(input, { kind: "call" }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-move",
    group: GROUP,
    summary: "移动到相邻舞台",
    options: [gameOption(), actorOption(), requiredOption("--to <ref>", "stageId 或 stageName")],
    schema: moveInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, { kind: "move", to: input.to }, services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-teleport",
    group: GROUP,
    summary: "瞬移到任意舞台（不校验相邻）",
    options: [gameOption(), actorOption(), requiredOption("--to <ref>", "stageId 或 stageName")],
    schema: moveInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "teleport", to: input.to },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-wait",
    group: GROUP,
    summary: "原地等待一个行动",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) =>
      ctx.db((db) => submitPlayerAction(db, input.game, input.actor, { kind: "wait" }, services)),
  });

  addCommand(program, ctx, {
    name: "player-hide",
    group: GROUP,
    summary: "隐入暗处：旁人不再被动看见你",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) =>
      ctx.db((db) => submitPlayerAction(db, input.game, input.actor, { kind: "hide" }, services)),
  });

  addCommand(program, ctx, {
    name: "player-reveal",
    group: GROUP,
    summary: "从暗处现身，让同舞台旁人看见",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) =>
      ctx.db((db) => submitPlayerAction(db, input.game, input.actor, { kind: "reveal" }, services)),
  });

  addCommand(program, ctx, {
    name: "player-strike",
    group: GROUP,
    summary: "用 weapon 槽的武器攻击目标",
    options: [gameOption(), actorOption(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "strike", target: input.target },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-brawl",
    group: GROUP,
    summary: "空手攻击目标（不读道具）",
    options: [gameOption(), actorOption(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "brawl", target: input.target },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-steal",
    group: GROUP,
    summary: "从目标身上偷一件道具",
    options: [gameOption(), actorOption(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "steal", target: input.target, item: input.item },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-inspect",
    group: GROUP,
    summary: "查看目标随身携带的全部道具（占一次行动；会惊动对方）",
    options: [gameOption(), actorOption(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "inspect", target: input.target },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-loot",
    group: GROUP,
    summary: "搜刮同舞台的尸体；不给 --item 就搜刮全部",
    options: [
      gameOption(),
      actorOption(),
      targetOption(),
      optionalOption("--item <names...>", "要搜刮的道具名；省略表示搜刮全部"),
    ],
    schema: lootInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          {
            kind: "loot",
            target: input.target,
            ...(input.item === undefined ? {} : { items: input.item }),
          },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-give",
    group: GROUP,
    summary: "把自己的道具给目标",
    options: [gameOption(), actorOption(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "give", target: input.target, item: input.item },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-pickup",
    group: GROUP,
    summary: "从当前舞台的锚点上拾取道具",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--anchor <label>", "道具所在的锚点标签"),
      itemOption(),
    ],
    schema: pickupInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "pickup", anchor: input.anchor, item: input.item },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-use",
    group: GROUP,
    summary: "使用道具：对目标 actor、对舞台，或落在舞台锚点上",
    options: [
      gameOption(),
      actorOption(),
      itemOption(),
      optionalOption("--target <actorName>", "作用目标 actor"),
      optionalOption("--stage <ref>", "作用目标舞台（stageId 或 stageName）"),
      optionalOption("--anchor <label>", "舞台内的锚点，只能与 --stage 一起用"),
    ],
    schema: useInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          {
            kind: "use",
            item: input.item,
            ...(input.target === undefined ? {} : { target: input.target }),
            ...(input.stage === undefined ? {} : { stage: input.stage }),
            ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
          },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-fit",
    group: GROUP,
    summary: "对上：把一件自己带着的道具对上当前舞台的一个锚点",
    options: [
      gameOption(),
      actorOption(),
      itemOption(),
      optionalOption("--anchor <label>", "要对上的锚点标签"),
    ],
    schema: fitInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "fit", item: input.item, anchor: input.anchor },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-equip",
    group: GROUP,
    summary: "穿上一件或多件道具（同槽原有的会被换下）",
    options: [gameOption(), actorOption(), itemsOption()],
    schema: equipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "equip", item: input.item },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-unequip",
    group: GROUP,
    summary: "脱下一件或多件道具（给道具名或槽位）",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--item <names...>", "要脱下的道具名，可重复"),
      slotsOption(),
    ],
    schema: unequipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          {
            kind: "unequip",
            ...(input.item === undefined ? {} : { item: input.item }),
            ...(input.slot === undefined ? {} : { slot: input.slot }),
          },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-wear",
    group: GROUP,
    summary: "换装：把要改的那几格写成目标状态（穿与脱同一个动作，一次落账）",
    options: [gameOption(), actorOption(), setOption(), clearOption()],
    schema: wearInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "wear", slots: wearSlotsOf(input) },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-recognize-identity",
    group: GROUP,
    summary: "把目标记成某个名字（只改自己的记忆，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      targetOption(),
      requiredOption("--as <name>", "自己记下的名字"),
    ],
    schema: recognizeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          { kind: "recognize-identity", target: input.target, name: input.as },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "ask-route",
    group: GROUP,
    summary: "回忆从 A 到 B 怎么走（只写自己的认知，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--from <name>", "起点舞台名，省略则用当前舞台"),
      requiredOption("--to <name>", "终点舞台名（不接受 #序号）"),
    ],
    schema: routeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          {
            kind: "ask-route",
            to: input.to,
            ...(input.from === undefined ? {} : { from: input.from }),
          },
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "visited-stages",
    group: GROUP,
    summary: "列出 actor 去过的舞台",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) => ctx.db((db) => readVisitedStages(db, input.game, input.actor)),
  });
}

/** 台词类动作只差一个 `kind`：`say` / `whisper` / `call` 的参数形状相同。 */
function actionOf(
  input: { target: string; message: string; reason?: string },
  base: { kind: "say" | "whisper" | "call" },
): PlayerActionRequest {
  return {
    ...base,
    target: input.target,
    message: input.message,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  };
}
