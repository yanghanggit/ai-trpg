import type { ToolDefinition } from "../../../llm/types";
import { normalizeEntityName } from "../../entity-identity/normalize";
import { GameError } from "../../errors";
import { assertWorldFaceText } from "../../kernel/addressing/guard";
import { definitionKeyError } from "../../kernel/definition-key";
import { entityTextError } from "../../kernel/entity-text";
import type { ItemDraft } from "../../persistence/items";

/** 掉落推理的工具名：只有一个终止工具。 */
export const DROP_TOOL_NAMES = {
  dropMaterials: "drop_materials",
} as const;

/**
 * 掉落材料的工具契约与校验。
 *
 * 两个上限只属于掉落，不是全局配额；与工具描述同址，描述里的数字必须与校验一致。
 */

/** 一具尸体一轮最多掉落的材料条数。 */
const MAX_DROP_MATERIALS = 2;

/** 单条掉落材料的数量上限。 */
const MAX_MATERIAL_COUNT = 10;

/** 掉落推理只有这一个终止工具。 */
export function buildDropMaterialsTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: DROP_TOOL_NAMES.dropMaterials,
      description: `提交尸体留下的材料；材料留在尸体上，key 用小写 slug，名称、外观与描述不得含角色名。`,
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: `材料清单，最多 ${MAX_DROP_MATERIALS} 条；没有就提交空数组`,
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
 * 掉落物只能是非空、不超长的材料；任一条不合法整批拒绝，不静默截断。
 *
 * 材料会成为道具状态，任何在场者都能观察到；道具名与描述因此不得含角色名。
 */
export function parseDrops(
  args: Record<string, unknown>,
  actorNames: readonly string[] = [],
): ItemDraft[] {
  const items = args.items;
  if (!Array.isArray(items)) {
    throw new GameError("invalid_action", `${DROP_TOOL_NAMES.dropMaterials} 需要 items 数组`);
  }
  if (items.length > MAX_DROP_MATERIALS) {
    throw new GameError("invalid_action", `一次最多掉落 ${MAX_DROP_MATERIALS} 条材料`);
  }

  const keyNames = new Map<string, string>();
  const nameKeys = new Map<string, string>();
  return items.map((raw) => {
    if (typeof raw !== "object" || raw === null) {
      throw new GameError("invalid_action", "每条掉落都需要 key、name 与 look");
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
      throw new GameError("invalid_action", `同一次掉落里材料 key 冲突: ${key}`);
    }
    const existingNameKey = nameKeys.get(normalizedName);
    if (existingNameKey !== undefined && existingNameKey !== key) {
      throw new GameError("invalid_action", `同一次掉落里材料名重复: ${name}`);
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
      kind: "material",
      count,
    };
  });
}
