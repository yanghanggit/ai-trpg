import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { traceEvent } from "../../../var-files/trace";
import { normalizeEntityName } from "../../entity-identity/normalize";
import { GameError } from "../../errors";
import { assertWorldFaceText } from "../../kernel/addressing/guard";
import type { DropMaterial, DropMaterialsAction } from "../../kernel/death-action";
import { definitionKeyError } from "../../kernel/definition-key";
import { entityTextError } from "../../kernel/entity-text";
import { writeDroppedItems } from "../../persistence/items";
import type { Executor } from "../../persistence/rows";
import { DEATH_ACTION_TOOL_NAMES } from "../tool-names";

/** 单次死亡动作留下的材料条数上限。 */
const MAX_DROP_MATERIALS = 2;

/** 单条材料的数量上限。 */
const MAX_MATERIAL_COUNT = 10;

/** 构造 `drop_materials` 的工具契约；上限与解析校验共用本文件常量。 */
export function buildDropMaterialsTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: DEATH_ACTION_TOOL_NAMES.drop_materials,
      description:
        "把尸体新产生的材料留在这具尸体上，成为别人可以搜走的实体残留。不写原本随身或穿戴的道具，只写实体残留，不写心理、规则与推理过程；材料名、外观与描述是公开标签，不写秘密、身份与来历，也不含角色名。",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            minItems: 1,
            maxItems: MAX_DROP_MATERIALS,
            description: `材料清单，1 到 ${MAX_DROP_MATERIALS} 条；没有材料时不要调用此工具`,
            items: {
              type: "object",
              properties: {
                key: {
                  type: "string",
                  description: "材料 key：小写字母、数字与连字符，同一材料复用同一个 key",
                },
                name: {
                  type: "string",
                  description: "材料名",
                },
                look: {
                  type: "string",
                  description: "第三人称可见的外观",
                },
                description: {
                  type: "string",
                  description: "表面之外的稳定信息；不复述外观，不需要就省略",
                },
                count: {
                  type: "integer",
                  minimum: 1,
                  maximum: MAX_MATERIAL_COUNT,
                  description: `数量，1 到 ${MAX_MATERIAL_COUNT}，省略按 1`,
                },
              },
              required: ["key", "name", "look"],
            },
          },
        },
        required: ["items"],
      },
    },
  };
}

/**
 * 解析 `drop_materials`：1 到 2 条材料，任一条不合法整批拒绝。
 *
 * 材料会成为公开道具，名字、外观与描述不得含角色名。
 */
export function parseDropMaterials(
  args: Record<string, unknown>,
  actorNames: readonly string[] = [],
): DropMaterialsAction {
  const tool = DEATH_ACTION_TOOL_NAMES.drop_materials;
  const items = args.items;
  if (!Array.isArray(items)) {
    throw new GameError("invalid_action", `${tool} 需要 items 数组`);
  }
  if (items.length === 0) {
    throw new GameError("invalid_action", `${tool} 至少需要 1 条材料`);
  }
  if (items.length > MAX_DROP_MATERIALS) {
    throw new GameError("invalid_action", `一次最多留下 ${MAX_DROP_MATERIALS} 条材料`);
  }

  const keyNames = new Map<string, string>();
  const nameKeys = new Map<string, string>();
  const parsed = items.map((raw): DropMaterial => {
    if (typeof raw !== "object" || raw === null) {
      throw new GameError("invalid_action", "每条材料都需要 key、name 与 look");
    }
    const value = raw as Record<string, unknown>;
    const key = typeof value.key === "string" ? value.key.trim() : "";
    const name = typeof value.name === "string" ? value.name.trim() : "";
    const look = typeof value.look === "string" ? value.look.trim() : "";
    const count = value.count === undefined ? 1 : value.count;

    const keyError = definitionKeyError(key, "材料 key");
    if (keyError !== undefined) {
      throw new GameError("invalid_action", keyError);
    }
    if (name.length === 0) {
      throw new GameError("invalid_action", `材料名不能为空: ${name}`);
    }
    const normalizedName = normalizeEntityName(name);
    const existingKeyName = keyNames.get(key);
    if (existingKeyName !== undefined && existingKeyName !== normalizedName) {
      throw new GameError("invalid_action", `同一次死亡计划里材料 key 冲突: ${key}`);
    }
    const existingNameKey = nameKeys.get(normalizedName);
    if (existingNameKey !== undefined && existingNameKey !== key) {
      throw new GameError("invalid_action", `同一次死亡计划里材料名重复: ${name}`);
    }
    keyNames.set(key, normalizedName);
    nameKeys.set(normalizedName, key);
    const lookError = entityTextError(look, "材料 look");
    if (lookError !== undefined) {
      throw new GameError("invalid_action", lookError);
    }
    let description: string | undefined;
    if (value.description !== undefined) {
      if (typeof value.description !== "string") {
        throw new GameError("invalid_action", `材料描述必须是字符串: ${name}`);
      }
      const trimmed = value.description.trim();
      const descriptionError = entityTextError(trimmed, "材料 description");
      if (descriptionError !== undefined) {
        throw new GameError("invalid_action", descriptionError);
      }
      description = trimmed;
    }
    assertWorldFaceText(name, actorNames, "材料名");
    assertWorldFaceText(look, actorNames, "材料外观");
    if (description !== undefined) {
      assertWorldFaceText(description, actorNames, "材料描述");
    }
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_MATERIAL_COUNT
    ) {
      throw new GameError("invalid_action", `材料数量必须是 1 到 ${MAX_MATERIAL_COUNT} 的整数`);
    }
    return {
      key,
      name,
      look,
      ...(description === undefined ? {} : { description }),
      count,
    };
  });
  return { kind: "drop_materials", items: parsed };
}

/** 落账一条死亡动作：材料进尸体掉落道具。 */
export async function applyDropMaterials(
  tx: Executor,
  input: {
    gameId: string;
    actorId: string;
    action: DropMaterialsAction;
    trace: TraceContext | undefined;
  },
): Promise<string[]> {
  const { gameId, actorId, action, trace } = input;
  const written = await writeDroppedItems(
    tx,
    gameId,
    actorId,
    action.items.map((item) => ({ ...item, kind: "material" as const })),
  );
  await traceEvent(trace, {
    event: "applied",
    actionKind: action.kind,
    detail: { items: written },
  });
  return written;
}
