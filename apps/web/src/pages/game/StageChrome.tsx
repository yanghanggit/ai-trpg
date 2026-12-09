import type { ReactNode } from "react";
import type { StageEquipment } from "./stagePageProps";

/**
 * 顶上的提示：提交失败的那一句，或者外层给的事实提示。
 *
 * 角色详情开着时它已经在面板里说了，这里不再重复。
 */
export function StageNotice({
  notice,
  equipment,
  playerSheetOpen,
}: {
  notice?: ReactNode;
  equipment?: StageEquipment;
  playerSheetOpen: boolean;
}) {
  const failure = equipment?.error ?? null;
  const showFailure = failure !== null && !playerSheetOpen;

  if (notice === undefined && !showFailure) {
    return null;
  }

  return (
    <div className="game__notice">
      {showFailure && failure !== null ? (
        <p
          className={`game__notice-error${
            failure.kind === "rejected" ? " game__notice-error--note" : ""
          }`}
          role="alert"
        >
          {failure.message}
          {/* 规则拒绝可以收掉；设施故障不给收，重试才是出路。 */}
          {failure.kind === "rejected" && equipment !== undefined ? (
            <button
              type="button"
              className="game__notice-dismiss"
              aria-label="收掉这条提示"
              title="收掉"
              onClick={equipment.onDismissError}
            >
              ×
            </button>
          ) : null}
        </p>
      ) : null}
      {notice}
    </div>
  );
}

/**
 * 左右两条边缘键：菜单与记录都只占屏幕边上一条窄键，点开才是侧板。
 */
export function StageEdgeTabs({
  unread,
  onOpenMenu,
  onOpenHistory,
}: {
  unread: number;
  onOpenMenu: () => void;
  onOpenHistory: () => void;
}) {
  return (
    <>
      <button
        type="button"
        className="edge-tab edge-tab--left"
        aria-label="菜单"
        onClick={onOpenMenu}
      >
        <span className="edge-tab__mark" aria-hidden="true">
          ☰
        </span>
        <span className="edge-tab__label" aria-hidden="true">
          菜单
        </span>
      </button>

      <button
        type="button"
        className="edge-tab edge-tab--right"
        aria-label={unread === 0 ? "记录" : `记录（${unread} 条未读）`}
        onClick={onOpenHistory}
      >
        <span className="edge-tab__mark" aria-hidden="true">
          «
        </span>
        <span className="edge-tab__label" aria-hidden="true">
          记录
        </span>
        {unread === 0 ? null : (
          <span className="action__badge" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
    </>
  );
}
