import type { Database } from "../../../db/pool";
import { currentAppearance, findAppearanceByKey } from "../../persistence/appearances";
import { writeAppearanceSnapshot } from "./record";
import { renderAppearance } from "./render";
import { loadAppearanceSubject } from "./subject";
import type { AppearanceOptions, AppearanceOutcome, AppearanceTask } from "./types";

/**
 * 外观任务的骨架：读公式输入 → 判命中 → 渲染 → 落账（可选广播）。
 *
 * 命中分两级：
 * 1. 当前行的 key 与这次相同：输入没变，直接返回，不写库也不广播；
 * 2. 历史行有同 key：输入曾经出现过，复用那段文本，不调模型。
 *
 * 只有都没有才真的推理。失败不写记录，当前外观保持不变。
 */
export async function runAppearanceTask(
  db: Database,
  gameRef: string,
  actorRef: string,
  task: AppearanceTask,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  const subject = await loadAppearanceSubject(db, gameRef, actorRef);
  const current = await currentAppearance(db, subject.actor.signature.id);

  if (current?.key === subject.key) {
    return { ok: true, appearance: current.text, reused: true };
  }

  const prior = await findAppearanceByKey(db, subject.actor.signature.id, subject.key);
  let text = prior?.text ?? null;
  if (text === null) {
    const rendered = await renderAppearance(subject, options, task.label);
    if (rendered.appearance === null) {
      return {
        ok: false,
        appearance: null,
        reused: false,
        ...(rendered.reason ? { reason: rendered.reason } : {}),
      };
    }
    text = rendered.appearance;
  }

  const written = await writeAppearanceSnapshot(db, {
    subject,
    text,
    notify: task.notify,
    reused: prior !== undefined,
    ...(options.trace ? { trace: options.trace } : {}),
  });
  return { ok: true, appearance: written.text, reused: prior !== undefined || !written.written };
}
