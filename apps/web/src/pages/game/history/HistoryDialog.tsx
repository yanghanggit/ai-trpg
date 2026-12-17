import { useMemo } from "react";
import { buildEventContext } from "../../../features/events/eventContext";
import { useGameMessages } from "../../../features/games/useGameMessages";
import type { GameView } from "../../../features/games/useGameView";
import type { StageRoster } from "../../../features/games/useStageRoster";
import HistoryDrawer from "./HistoryDrawer";

/** 「记录」右侧板：打开才取数；按观看者认知显示正文，两个真名开关各自放宽。 */
export default function HistoryDialog({
  slug,
  view,
  roster,
  revealNames,
  revealStageNames,
  onClose,
}: {
  slug: string;
  view: GameView;
  roster?: readonly StageRoster[];
  revealNames?: boolean;
  revealStageNames?: boolean;
  onClose: () => void;
}) {
  const history = useGameMessages(slug, true);
  const context = useMemo(
    () => (roster === undefined ? undefined : buildEventContext(view, roster)),
    [view, roster],
  );
  // 名单未到时等待，避免照抄原文。
  const shown =
    roster === undefined
      ? { ...history, items: [], loading: !history.loading, hasMore: false, loadingMore: false }
      : history;

  return (
    <HistoryDrawer
      history={shown}
      context={context}
      revealNames={revealNames}
      revealStageNames={revealStageNames}
      onClose={onClose}
    />
  );
}
