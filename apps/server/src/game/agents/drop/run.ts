import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { ItemDraft } from "../../persistence/items";
import { renderWithMemory } from "../bypass/render";
import { loadMemoryTarget } from "../bypass/target";
import type { MemoryRenderOptions } from "../bypass/types";
import { DEFAULT_DROP_MAX_ITERATIONS } from "../loop-defaults";
import { buildDropInput } from "./input";
import { buildDropMaterialsTool, parseDrops } from "./tool";

/** 掉落的实现签名：可替换、可置空。 */
export type DropBehavior = (
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options?: MemoryRenderOptions,
) => Promise<DropOutcome>;

export type DropOutcome = {
  ok: boolean;
  /** 这次判定的材料；模型返回空数组时也是 `ok`。 */
  items: ItemDraft[];
  /** 没生成时的原因：loop 失败，或模型没调用提交工具。 */
  reason?: string;
};

/**
 * 尸体掉落：借死者的记忆跑一次推理，交出该留下的材料。
 *
 * 只吃 `actorRef`，输入从状态自读：与尸体收尾的契约是「条件行已写下」，不是某个类型。
 * 不写状态：写掉落道具与 `dropped_at` 归编排，两件事在同一个事务里。
 */
export async function inferCorpseDrops(
  db: Database,
  gameRef: string,
  actorRef: string,
  service: ChatCompletionService,
  options: MemoryRenderOptions = {},
): Promise<DropOutcome> {
  const target = await loadMemoryTarget(db, gameRef, actorRef);
  const { actor } = target;

  const rendered = await renderWithMemory<ItemDraft[]>(
    target,
    {
      inputMessage: buildDropInput(actor),
      maxIterations: options.maxIterations ?? DEFAULT_DROP_MAX_ITERATIONS,
      tool: buildDropMaterialsTool(),
      parse: (args) => parseDrops(args, target.actorNames),
      label: "掉落",
    },
    service,
    options,
  );
  if (rendered.value === null) {
    return { ok: false, items: [], ...(rendered.reason ? { reason: rendered.reason } : {}) };
  }
  return { ok: true, items: rendered.value };
}
