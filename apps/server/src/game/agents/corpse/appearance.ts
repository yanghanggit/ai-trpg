import type { Database } from "../../../db/pool";
import { DEATH_SENTENCE } from "../../kernel/observation-text";
import { type AppearanceOptions, type AppearanceOutcome, runAppearance } from "../appearance";
import { writeAppearanceSnapshot } from "../appearance/record";
import { loadAppearanceSubject } from "../appearance/subject";

/** 兜底外观不带渲染输入哈希：维护重推仍会重新渲染，不当命中复用。 */
const FALLBACK_KEY = "corpse-fallback";

/**
 * 尸体外观：把调用方给的那段可见状态交给外观渲染；不写变化事件。
 *
 * 条件没写成时用引擎的死亡陈述兜底。渲染失败也不停在生前的样子：把那段文字
 * 直接落成外观，失败原因照旧交回调用方。
 */
export async function renderCorpseAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  condition: string | null,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  const visibleState = { kind: "given" as const, text: condition?.trim() || DEATH_SENTENCE };
  const outcome = await runAppearance(
    db,
    gameRef,
    actorRef,
    { visibleState, notify: false, label: "尸体外观" },
    options,
  );
  if (outcome.ok) {
    return outcome;
  }
  try {
    const subject = await loadAppearanceSubject(db, gameRef, actorRef, visibleState);
    await writeAppearanceSnapshot(db, {
      subject,
      key: FALLBACK_KEY,
      rendererId: "fallback",
      text: visibleState.text,
      notify: false,
      reused: false,
      ...(options.trace === undefined ? {} : { trace: options.trace }),
    });
  } catch (error) {
    options.logger?.warn(`尸体外观兜底写入失败: ${actorRef}`, error);
  }
  return outcome;
}
