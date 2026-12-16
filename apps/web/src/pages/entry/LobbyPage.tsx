import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import EntryHeader from "./EntryHeader";
import type { LobbyHandlers, LobbyPageData } from "./types";

type Props = LobbyPageData & LobbyHandlers;

/** 玩家大厅：四个入口只发回调。 */
export default function LobbyPage({ identity, onNewGame, onContinue, onLoad, onExit }: Props) {
  const [exiting, setExiting] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function handleExit() {
    setExiting(true);
    setError(undefined);
    try {
      await onExit();
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setExiting(false);
    }
  }

  return (
    <main className="entry-page">
      <div className="entry-shell">
        <EntryHeader
          eyebrow="AI TRPG · 玩家大厅"
          title="玩家大厅"
          subtitle={
            <>
              当前玩家：
              <strong>
                {identity.username}（{identity.displayName}）
              </strong>
            </>
          }
        />

        <div className="entry-body entry-body--lobby">
          <div className="entry-actions entry-lobby-actions">
            <button type="button" className="entry-action" onClick={onNewGame}>
              <span className="entry-action__title">开始新游戏</span>
              <span className="entry-action__note">选一个内容包，开一条新时间线</span>
            </button>
            <button type="button" className="entry-action" onClick={onContinue}>
              <span className="entry-action__title">继续游戏</span>
              <span className="entry-action__note">从我名下的进行中局里选一局</span>
            </button>
            <button type="button" className="entry-action" onClick={onLoad}>
              <span className="entry-action__title">读取旧存档</span>
              <span className="entry-action__note">选旧快照，自动放弃源局并开新时间线</span>
            </button>
            <button
              type="button"
              className="entry-action entry-action--quiet"
              onClick={handleExit}
              disabled={exiting}
            >
              <span className="entry-action__title">{exiting ? "退出中…" : "退出登录"}</span>
              <span className="entry-action__note">结束当前会话，回到身份确认</span>
            </button>
          </div>

          {error === undefined ? null : (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
