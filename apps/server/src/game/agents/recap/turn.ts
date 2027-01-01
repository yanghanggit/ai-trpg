import type { ChatCompletionService } from "../../../llm/protocol";
import { createTurnTrace, traceEvent } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { getGameState } from "../../game-state";
import { getGameMemories } from "../../memory/store";
import { DEFAULT_RECAP_MAX_ITERATIONS } from "../loop-defaults";
import { runTurnLoop } from "../turn-loop/turn";
import { buildRecapInput, buildRecapSystemPrompt } from "./prompt";
import { RECAP_TOOL_NAMES } from "./tool-names";
import {
  buildListMemoriesTool,
  buildReadEventsTool,
  buildReadMemoryTool,
  buildSubmitRecapTool,
} from "./tools";
import type { RecapOptions, RecapResult } from "./types";
import { renderEventStream, renderMemoryList, renderMemoryRead, resolveMemory } from "./view";

/**
 * 本局回顾回合：一次 agent loop，读全局后交一段正文。
 *
 * 提交前强制「每个实体记忆都读过 + 事件流读过」——回顾要能解释关键因果，
 * 而因果分散在不同实体的记忆里。失败不写任何东西：它只产出文本，不参与游戏状态。
 */

/** 记忆键：`ownerType:name`，用来记录哪些实体已经读过。 */
function memoryKey(ownerType: string, name: string): string {
  return `${ownerType}:${name}`;
}

export async function runRecap(
  db: Parameters<typeof getGameMemories>[0],
  gameRef: string,
  service: ChatCompletionService,
  options: RecapOptions = {},
): Promise<RecapResult> {
  const state = await getGameState(db, gameRef);
  const memories = await getGameMemories(db, state.game.id);
  const readKeys = new Set<string>();
  let eventsRead = false;
  let recap: string | null = null;

  const trace = createTurnTrace({
    game: state.game,
    user: state.game.ownerUsername,
    turnKind: "recap",
  });
  await traceEvent(trace, {
    event: "turn_start",
    label: "recap",
    contentVersion: state.game.contentVersion,
  });

  const listMemoriesTool = buildListMemoriesTool();
  const readMemoryTool = buildReadMemoryTool();
  const readEventsTool = buildReadEventsTool();
  const submitRecapTool = buildSubmitRecapTool();

  const loop = await runTurnLoop(
    {
      site: "recap",
      name: "recap",
      inputMessage: buildRecapInput({
        game: {
          name: state.game.name,
          slug: state.game.slug,
          status: state.game.status,
          contentVersion: state.game.contentVersion,
          version: state.game.version,
        },
        memoryCount: memories.length,
      }),
      messages: [{ type: "system", content: buildRecapSystemPrompt(state.world) }],
      tools: [listMemoriesTool, readMemoryTool, readEventsTool, submitRecapTool],
      service,
      handlers: {
        [listMemoriesTool.function.name]: () => renderMemoryList(memories),
        [readMemoryTool.function.name]: (args) => {
          const ownerType = typeof args.ownerType === "string" ? args.ownerType : "";
          const name = typeof args.name === "string" ? args.name : "";
          const memory = resolveMemory(memories, ownerType, name);
          readKeys.add(memoryKey(memory.ownerType, memory.name));
          return renderMemoryRead(state, memory, args.includeArchived === true);
        },
        [readEventsTool.function.name]: () => {
          eventsRead = true;
          return renderEventStream(state);
        },
        [submitRecapTool.function.name]: (args) => {
          const text = typeof args.recap === "string" ? args.recap.trim() : "";
          if (text.length === 0) {
            throw new GameError("invalid_action", `${RECAP_TOOL_NAMES.submit} 需要非空 recap`);
          }
          const missing = memories
            .map((memory) => memoryKey(memory.ownerType, memory.name))
            .filter((key) => !readKeys.has(key));
          if (missing.length > 0) {
            throw new GameError("invalid_action", `还有未读取的实体记忆: ${missing.join(", ")}`);
          }
          if (!eventsRead) {
            throw new GameError(
              "invalid_action",
              `提交前必须先调用 ${RECAP_TOOL_NAMES.readEvents}`,
            );
          }
          recap = text;
          return "recap 已提交";
        },
      },
    },
    [submitRecapTool],
    {
      maxIterations: options.maxIterations ?? DEFAULT_RECAP_MAX_ITERATIONS,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(trace ? { trace } : {}),
    },
  );

  if (!loop.success || !recap) {
    throw new GameError("invalid_state", "recap agent 未能提交回顾");
  }

  await traceEvent(trace, { event: "turn_end", ok: recap !== null, loopSuccess: loop.success });

  return {
    gameId: state.game.id,
    gameName: state.game.name,
    gameSlug: state.game.slug,
    gameStatus: state.game.status,
    contentVersion: state.game.contentVersion,
    version: state.game.version,
    recap,
    iterations: loop.iterations.length,
    memoriesRead: [...readKeys],
    eventsRead,
  };
}
