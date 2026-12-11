import { useState } from "react";

/**
 * 写那一句宣告：写在这里先不算数，「确定」才进这一回合，「关闭」就是没写。
 * 听见的人照投影写：这一舞台上除自己以外的人，认不出真名就是编号。
 */
export default function AnnounceDialog({
  message,
  stageName,
  audience,
  blockedReason,
  onConfirm,
  onClose,
}: {
  /** 已经写进草稿的那一句。 */
  message: string;
  /** 公开说话就在这一舞台上说。 */
  stageName: string;
  /** 这一舞台上除自己以外的人，按我知道的称呼写。 */
  audience: readonly string[];
  /** 此刻写不了的理由；`null` 就是能写。 */
  blockedReason: string | null;
  onConfirm: (message: string) => void;
  onClose: () => void;
}) {
  const [written, setWritten] = useState(message);

  return (
    <section className="action-detail" role="dialog" aria-label="写这一句">
      <header className="sheet__header">
        <h2>宣告</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body detail-body--single">
        <div className="detail-info announce-detail">
          <div className="field announce-detail__field">
            <textarea
              aria-label="要说的内容"
              rows={5}
              value={written}
              disabled={blockedReason !== null}
              onChange={(event) => setWritten(event.target.value)}
            />
          </div>
          <dl className="rows">
            <div>
              <dt>舞台</dt>
              <dd>{stageName}</dd>
            </div>
            <div>
              <dt>听见</dt>
              <dd>{audience.length === 0 ? "这一舞台只有你" : audience.join(" · ")}</dd>
            </div>
          </dl>
          {blockedReason === null ? null : <p className="muted">{blockedReason}</p>}
          <div className="detail-actions">
            <button
              type="button"
              className="button"
              disabled={blockedReason !== null}
              onClick={() => onConfirm(written)}
            >
              确定
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
