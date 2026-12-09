import type { ViewerAction } from "../../../features/games/useAvailableActions";

/** 动作的正面：类别 / 短名。说明在点开的详情里。 */
export function ActionCardFace({ action }: { action: ViewerAction }) {
  return (
    <>
      <span className="card__kind">动作</span>
      <span className="card__title">{action.name}</span>
    </>
  );
}
