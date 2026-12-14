import type { Database } from "../../../db/pool";
import { DEFAULT_APPEARANCE_MAX_ROUNDS } from "../../default-rounds";
import { describeError } from "../../errors";
import { assertWorldFaceText } from "../../kernel/addressing";
import { currentAppearance, findAppearanceByKey } from "../../persistence/appearances";
import { appearanceKey } from "./key";
import { appearanceRendererOf } from "./render";
import { type AppearanceSubject, loadAppearanceSubject } from "./subject";
import type { AppearanceCall, AppearanceOptions } from "./types";

/** 一次渲染的产出；写不写、怎么广播归调用方。 */
export type RenderedAppearance =
  | {
      ok: true;
      subject: AppearanceSubject;
      /** 输入哈希，落账与复用判定的锚。 */
      key: string;
      rendererId: string;
      text: string;
      /** 命中已有快照，这次没有调用渲染器。 */
      reused: boolean;
    }
  | { ok: false; reason?: string };

/**
 * 外观任务：读输入 → 判命中 → 渲染 → 守卫。
 *
 * 命中当前行或历史行都不调渲染器；失败时当前外观保持不变。
 */
export async function renderAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  call: AppearanceCall,
  options: AppearanceOptions,
): Promise<RenderedAppearance> {
  const renderer = appearanceRendererOf(options);
  const subject = await loadAppearanceSubject(db, gameRef, actorRef, call.visibleState);
  const key = appearanceKey({
    rendererId: renderer.id,
    styleHash: subject.input.styleHash,
    inputMessage: subject.input.task,
  });
  const rendered = { ok: true as const, subject, key, rendererId: renderer.id };

  const current = await currentAppearance(db, subject.actor.signature.id);
  if (current?.key === key) {
    return { ...rendered, text: current.text, reused: true };
  }

  const forbiddenNames = actorNamesOf(subject);
  const prior = await findAppearanceByKey(db, subject.actor.signature.id, key);
  let text = prior?.text ?? null;
  if (text === null) {
    const drawn = await renderer.render(subject.input, {
      forbiddenNames,
      label: call.label,
      actorName: subject.actor.name,
      maxRounds: options.maxRounds ?? DEFAULT_APPEARANCE_MAX_ROUNDS,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.trace ? { trace: options.trace } : {}),
    });
    if (drawn.text === null) {
      return {
        ok: false,
        ...(drawn.reason ? { reason: drawn.reason } : {}),
      };
    }
    text = drawn.text;
  }

  // 复用文本与插件产出不经过工具层，这里补一次守卫。
  try {
    assertWorldFaceText(text, forbiddenNames, call.label);
  } catch (error) {
    return { ok: false, reason: describeError(error) };
  }

  return { ...rendered, text, reused: prior !== undefined };
}

/** 世界面守卫要的名字表：产出不能出现名字与编号。 */
function actorNamesOf(subject: AppearanceSubject): string[] {
  return subject.state.world.stages.flatMap((stage) => stage.actors.map((present) => present.name));
}
