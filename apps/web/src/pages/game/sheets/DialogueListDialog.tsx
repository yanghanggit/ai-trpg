import { useDraggable } from "@dnd-kit/core";
import type { DraftDialogue } from "../../../features/turns/turnDraft";
import { dialogueLabel, dialogueText } from "../../../features/turns/turnWords";
import { useTapOrDrag } from "../deck/useTapOrDrag";
import { dialogueCardDragId } from "../stage/dropIntent";

/**
 * 一个人身上的对话草稿：一行最多四张卡，多了竖着滚。
 *
 * 点一张改那一句；拖一张只动那一条——落到别人身上换目标，拖回手牌撤回。
 * 版心只按卡算（`.dialogue-list`），拖一张时右边那些在场卡一直看得见。
 */
export default function DialogueListDialog({
  targetLabel,
  dialogues,
  blockedReason,
  onOpenOne,
  onClose,
}: {
  /** 对谁说：照投影写。 */
  targetLabel: string;
  dialogues: readonly DraftDialogue[];
  /** 此刻能不能动它们；不能动就只读，拖也拖不动。 */
  blockedReason: string | null;
  onOpenOne: (kind: DraftDialogue["kind"]) => void;
  onClose: () => void;
}) {
  return (
    <section
      className="action-detail dialogue-list"
      role="dialog"
      aria-label={`对 ${targetLabel} 说的话`}
    >
      <header className="sheet__header">
        <h2>{targetLabel}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body detail-body--single">
        <div className="detail-info">
          <div className="dialogue-drafts">
            {dialogues.map((dialogue) => (
              <DialogueCard
                key={dialogue.kind}
                dialogue={dialogue}
                blocked={blockedReason !== null}
                onOpen={() => onOpenOne(dialogue.kind)}
              />
            ))}
          </div>
          {blockedReason === null ? null : <p className="muted">{blockedReason}</p>}
        </div>
      </div>
    </section>
  );
}

/** 一张草稿卡：点开改这一句，拖走换目标或撤回。 */
function DialogueCard({
  dialogue,
  blocked,
  onOpen,
}: {
  dialogue: DraftDialogue;
  blocked: boolean;
  onOpen: () => void;
}) {
  const label = dialogueLabel(dialogue);
  const text = dialogueText(dialogue);
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: dialogueCardDragId(dialogue.kind),
    data: {
      dialogue: { from: dialogue.targetSignatureSeq, kind: dialogue.kind },
      face: { kind: label, text },
    },
    disabled: blocked,
  });
  const tap = useTapOrDrag();
  const classes = ["card", "dialogue-draft", isDragging ? "dialogue-draft--dragging" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={classes}
      aria-label={`${label} · ${text}`}
      data-dialogue-card=""
      onClick={() => {
        if (tap.tapped()) {
          onOpen();
        }
      }}
      {...attributes}
      {...listeners}
      onPointerDown={(event) => tap.press(event, listeners)}
      onPointerMove={tap.move}
    >
      <span className="card__kind">{label}</span>
      <span className="dialogue-draft__text">{text}</span>
    </button>
  );
}
