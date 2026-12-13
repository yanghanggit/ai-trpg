import type { Database } from "../../../db/pool";
import { type AppearanceOptions, type AppearanceOutcome, runAppearance } from "../appearance";

/** 尸体外观：把调用方给的那段可见状态交给外观渲染；不写变化事件。 */
export async function renderCorpseAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  condition: string | null,
  options: AppearanceOptions,
): Promise<AppearanceOutcome> {
  return runAppearance(
    db,
    gameRef,
    actorRef,
    { visibleState: { kind: "given", text: condition ?? "" }, notify: false, label: "尸体外观" },
    options,
  );
}
