import type { Database } from "../../../db/pool";
import { DEFAULT_APPEARANCE_MAX_ROUNDS } from "../../default-rounds";
import { describeError } from "../../errors";
import { assertWorldFaceText } from "../../kernel/addressing";
import { currentAppearance, findAppearanceByKey } from "../../persistence/appearances";
import { appearanceKey } from "./key";
import { writeAppearanceSnapshot } from "./record";
import { appearanceRendererOf } from "./render";
import { type AppearanceSubject, loadAppearanceSubject } from "./subject";
import type { AppearanceCall, AppearanceOptions, AppearanceOutcome } from "./types";

/**
 * 外观任务：读输入 → 判命中 → 渲染 → 守卫 → 落账。
 *
 * 命中当前行或历史行都不调渲染器；渲染失败不写记录，当前外观保持不变。
 */
export async function runAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  call: AppearanceCall,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  const renderer = appearanceRendererOf(options);
  const subject = await loadAppearanceSubject(db, gameRef, actorRef, call.visibleState);
  const key = appearanceKey({
    rendererId: renderer.id,
    styleHash: subject.input.styleHash,
    inputMessage: subject.input.task,
  });

  const current = await currentAppearance(db, subject.actor.signature.id);
  if (current?.key === key) {
    return { ok: true, appearance: current.text, reused: true };
  }

  const forbiddenNames = actorNamesOf(subject);
  const prior = await findAppearanceByKey(db, subject.actor.signature.id, key);
  let text = prior?.text ?? null;
  if (text === null) {
    const rendered = await renderer.render(subject.input, {
      forbiddenNames,
      label: call.label,
      actorName: subject.actor.name,
      maxRounds: options.maxRounds ?? DEFAULT_APPEARANCE_MAX_ROUNDS,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    });
    if (rendered.text === null) {
      return {
        ok: false,
        appearance: null,
        reused: false,
        ...(rendered.reason ? { reason: rendered.reason } : {}),
      };
    }
    text = rendered.text;
  }

  // 复用文本与插件产出不经过工具层，这里补一次守卫。
  try {
    assertWorldFaceText(text, forbiddenNames, call.label);
  } catch (error) {
    return {
      ok: false,
      appearance: null,
      reused: false,
      reason: describeError(error),
    };
  }

  const written = await writeAppearanceSnapshot(db, {
    subject,
    key,
    rendererId: renderer.id,
    text,
    notify: call.notify,
    reused: prior !== undefined,
    ...(options.trace ? { trace: options.trace } : {}),
  });
  return { ok: true, appearance: written.text, reused: prior !== undefined || !written.written };
}

/** 世界面守卫要的名字表：产出不能出现名字与编号。 */
function actorNamesOf(subject: AppearanceSubject): string[] {
  return subject.state.world.stages.flatMap((stage) => stage.actors.map((present) => present.name));
}
