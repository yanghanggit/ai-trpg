import type { Database } from "../../../db/pool";
import { describeError } from "../../errors";
import type { AppearanceOptions } from "../appearance";
import { renderCorpseAppearance } from "./appearance";
import { writeCondition } from "./condition";
import type { CorpseOptions, CorpseOutcome } from "./types";

/**
 * 尸体收尾：先写下情景条件，再按它渲染尸体外观。
 * 只对已经宣布的死者调用；条件没写成，外观照跑。
 */
export async function settleCorpse(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: CorpseOptions,
): Promise<CorpseOutcome> {
  const appearanceOptions: AppearanceOptions = {
    service: options.service,
    ...(options.renderer ? { renderer: options.renderer } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  };
  const result: CorpseOutcome = {};
  let condition: string | null = null;

  try {
    const written = await writeCondition(db, gameRef, actorRef, options.cause, options);
    condition = written.text;
    if (!written.ok) {
      result.conditionFailure = written.reason ?? "未生成情景条件";
    }
  } catch (error) {
    result.conditionFailure = describeError(error);
  }

  try {
    const appearance = await renderCorpseAppearance(
      db,
      gameRef,
      actorRef,
      condition,
      appearanceOptions,
    );
    if (!appearance.ok) {
      result.corpseAppearanceFailure = appearance.reason ?? "未生成尸体外观";
    }
  } catch (error) {
    result.corpseAppearanceFailure = describeError(error);
  }

  return result;
}
