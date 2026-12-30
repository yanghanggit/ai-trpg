import { useState } from "react";

/** 非台词：写可见可闻的表现；确定才进草稿，关闭即放弃。 */
export default function EmanateDialog({
  message,
  stageName,
  audience,
  blockedReason,
  onConfirm,
  onClose,
}: {
  /** 草稿里已有的表示。 */
  message: string;
  /** 发出所在舞台的展示名。 */
  stageName: string;
  /** 这一舞台上除自己以外会察觉的人，按已知称呼列出。 */
  audience: readonly string[];
  /** 写不了的理由；`null` 表示可以写。 */
  blockedReason: string | null;
  onConfirm: (message: string) => void;
  onClose: () => void;
}) {
  const [written, setWritten] = useState(message);

  return (
    <section className="action-detail" role="dialog" aria-label="写这一次发出">
      <header className="sheet__header">
        <h2>发出</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body detail-body--single">
        <div className="detail-info write-detail">
          <div className="field write-detail__field">
            <textarea
              aria-label="要发出的表示"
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
              <dt>察觉</dt>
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
