import type { ViewerAction } from "../../../features/games/useAvailableActions";
import { type ActionSource, actionSourceWithCapLabel } from "./card";

/** 动作的正面：类别 / 短名 / 来源与上限。说明在点开的详情里。 */
export function ActionCardFace({ action, source }: { action: ViewerAction; source: ActionSource }) {
  return (
    <>
      <span className="card__kind">动作</span>
      <span className="card__title">{action.name}</span>
      <span className="card__source">{actionSourceWithCapLabel(source)}</span>
    </>
  );
}
