import type { ReactNode } from "react";
import { contentSegmentsOf } from "../../../features/events/contentSegments";
import EventContent from "../../../features/events/EventContent";
import type { PresentedEvent } from "../../../features/events/presentation";
import Dialog from "../sheets/Dialog";

/** 事件弹窗外壳：人物事件左立绘右信息，底部统一放队列操作。 */
export default function EventDialogFrame({
  presented,
  remaining,
  onNext,
  onSkipAll,
  eyebrow,
  headline,
  details,
}: {
  presented: PresentedEvent;
  remaining: number;
  onNext: () => void;
  onSkipAll: () => void;
  eyebrow?: string;
  headline?: string;
  details?: ReactNode;
}) {
  const { event } = presented;
  const character = presented.layout === "character" && presented.portraitActorId !== null;
  return (
    <Dialog title={`事件：${presented.kindLabel}`} onClose={onNext} variant="event" bare>
      <article
        className={`event-dialog event-dialog--${character ? "character" : "scene"}`}
        data-event-kind={event.kind}
        data-event-category={presented.category}
        data-event-sequence={event.sequence}
      >
        <aside className="event-dialog__media">
          {character ? (
            <EventPortrait presented={presented} />
          ) : (
            <div className="event-scene" aria-hidden="true">
              <div className="event-scene__frame">
                <span className="event-scene__mark">◈</span>
                <span className="event-scene__name">{presented.stageLabel ?? "这一局"}</span>
              </div>
            </div>
          )}
        </aside>

        <section className="event-dialog__info">
          <header className="event-dialog__header">
            <span className="event-dialog__eyebrow">{eyebrow ?? presented.kindLabel}</span>
            <span className="event-dialog__meta">
              {presented.stageLabel === null ? null : `${presented.stageLabel} · `}第{" "}
              {event.turnClock} 刻 · #{event.sequence}
            </span>
          </header>
          <h2 className="event-dialog__headline">{headline ?? presented.kindLabel}</h2>
          <p className="event-dialog__content">
            <EventContent segments={contentSegmentsOf(presented)} />
          </p>
          {details}
        </section>

        <footer className="event-dialog__footer">
          <span className="event-dialog__count">
            {remaining > 1 ? `还有 ${remaining - 1} 条` : "最后一条"}
          </span>
          {remaining > 1 ? (
            <button type="button" className="button button--ghost" onClick={onSkipAll}>
              跳过全部
            </button>
          ) : null}
          <button type="button" className="action" onClick={onNext}>
            {remaining > 1 ? "下一个" : "知道了"}
          </button>
        </footer>
      </article>
    </Dialog>
  );
}

/** 立绘占位：与角色面板同比例，只有首字与称呼。 */
function EventPortrait({ presented }: { presented: PresentedEvent }) {
  const label = presented.portraitLabel ?? "??";
  const initial = [...label][0] ?? "?";
  return (
    <div
      className="event-portrait"
      data-portrait-actor={presented.portraitActorId ?? ""}
      role="img"
      aria-label={`${label}的立绘位`}
    >
      <div className="event-portrait__frame">
        <span className="event-portrait__initial" aria-hidden="true">
          {initial}
        </span>
        <strong className="event-portrait__name">{label}</strong>
      </div>
    </div>
  );
}

export function EventFacts({
  rows,
}: {
  rows: readonly (readonly [string, string | null | undefined])[];
}) {
  const visible = rows.filter(
    (row): row is readonly [string, string] =>
      row[1] !== null && row[1] !== undefined && row[1] !== "",
  );
  if (visible.length === 0) {
    return null;
  }
  return (
    <dl className="event-dialog__facts">
      {visible.map(([label, value]) => (
        <div key={label} className="event-dialog__fact">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
