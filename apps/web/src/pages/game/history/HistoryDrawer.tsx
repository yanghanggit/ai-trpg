import type { EventContext } from "../../../features/events/eventContext";
import Dialog from "../sheets/Dialog";
import HistoryPanel, { type HistoryState } from "./HistoryPanel";

/** 「记录」侧板外壳：只吃 props 不取数；取数在 `HistoryDialog`，mock 注入 fixture。 */
export default function HistoryDrawer({
  history,
  context,
  revealNames,
  revealStageNames,
  onClose,
}: {
  history: HistoryState;
  context?: EventContext;
  revealNames?: boolean;
  revealStageNames?: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="记录"
      // 标题旁显示载入进度。
      aside={
        history.items.length === 0
          ? undefined
          : `已载入 ${history.items.length} / ${history.total} 条`
      }
      onClose={onClose}
      variant="drawer"
    >
      <HistoryPanel
        history={history}
        context={context}
        revealNames={revealNames}
        revealStageNames={revealStageNames}
      />
    </Dialog>
  );
}
