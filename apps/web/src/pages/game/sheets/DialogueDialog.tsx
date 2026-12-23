import { useEffect, useRef, useState } from "react";
import type { DialogueKind } from "../../../features/turns/turnDraft";

/**
 * 写那一句对话：写在这里先不算数，「确定」才进这一回合，「关闭」= 改动原样丢掉。
 *
 * 它不是读数，是一份草稿，所以与别的详情不同。
 */
export default function DialogueDialog({
  kind,
  message,
  targetLabel,
  blockedReason,
  onConfirm,
  onClose,
}: {
  kind: DialogueKind;
  /** 已经写进草稿的那一句。 */
  message: string;
  /** 对谁说：照投影写，认不出真名就是未命名者。 */
  targetLabel: string;
  /** 此刻写不了的理由；`null` 就是能写。 */
  blockedReason: string | null;
  onConfirm: (message: string) => void;
  onClose: () => void;
}) {
  const [written, setWritten] = useState(message);
  const field = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const title = kind === "say" ? "说话" : "耳语";

  return (
    <section className="action-detail" role="dialog" aria-label={title}>
      <header className="sheet__header">
        <h2>{title}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body detail-body--single">
        <div className="detail-info write-detail">
          <div className="field write-detail__field">
            <textarea
              ref={field}
              aria-label="要说的内容"
              rows={5}
              value={written}
              disabled={blockedReason !== null}
              onChange={(event) => setWritten(event.target.value)}
            />
          </div>
          <dl className="rows">
            <div>
              <dt>对谁</dt>
              <dd>{targetLabel}</dd>
            </div>
            <div>
              <dt>听见</dt>
              <dd>{kind === "say" ? "这一舞台上的人" : "只有他"}</dd>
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
