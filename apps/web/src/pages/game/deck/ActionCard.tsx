import type { ViewerAction } from "../../../features/games/useAvailableActions";
import { actionSourceLabel } from "./card";

/** 动作的正面：类别 / `summary` / 来源。长说明由 CSS 裁，全文在详情里。 */
export function ActionCardFace({ action }: { action: ViewerAction }) {
  return (
    <>
      <span className="card__kind">动作</span>
      <span className="card__title">{action.summary}</span>
      <span className="card__source">{actionSourceLabel(action.source)}</span>
    </>
  );
}
