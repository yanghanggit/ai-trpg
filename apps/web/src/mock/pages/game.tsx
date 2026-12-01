import Dialog from "../../pages/game/Dialog";
import HistoryDrawer from "../../pages/game/HistoryDrawer";
import StagePage from "../../pages/game/StagePage";
import { defineMockPage } from "../defineMockPage";
import { gameHistories, gameVariants } from "../fixtures/game";

export const gameMock = defineMockPage<string, string>({
  key: "game",
  title: "局内",
  packs: gameVariants,
  render: ({ pack, state }) => {
    const view = gameVariants[pack]?.[state];
    const history = gameHistories[pack]?.[state] ?? [];
    // 目录与深链接都已经校验过这一对，取不到只可能是有人手改了 URL。
    if (view === undefined) {
      throw new Error(`mock 里没有 ${pack} 的 ${state}`);
    }

    return (
      <StagePage
        view={view}
        renderTurn={({ slug, onClose }) => (
          <Dialog title="动作" onClose={onClose}>
            <p className="muted">
              这里在正式端是「接管 + 提交一个动作」。mock 只演示形状：
              {slug} 的这一回合会入队，结果由作业终态给出。
            </p>
            <button type="button" className="button" onClick={onClose}>
              提交这一回合
            </button>
          </Dialog>
        )}
        renderHistory={({ onClose }) => (
          <HistoryDrawer
            onClose={onClose}
            history={{
              items: history,
              total: history.length,
              hasMore: false,
              loadMore: () => undefined,
              loading: false,
              loadingMore: false,
            }}
          />
        )}
      />
    );
  },
});
