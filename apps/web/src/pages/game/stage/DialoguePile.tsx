import { useDraggable } from "@dnd-kit/core";
import type { CSSProperties } from "react";
import type { DraftDialogue } from "../../../features/turns/turnDraft";
import { dialogueLabel, dialogueText } from "../../../features/turns/turnWords";
import CardStack from "../CardStack";
import type { DialogueFace } from "../deck/useDialogueDrag";
import { useTapOrDrag } from "../deck/useTapOrDrag";
import { dialoguePileDragId } from "./dropIntent";

/**
 * 挂在目标身上那一摞对话草稿：一条是一张卡，两条叠成一摞。
 *
 * 点开是那一摞（只有一条时直接是写它的那一层）。整摞一起拖走（换目标 / 撤回）；
 * 要单条动手，在面板里拖那一张。
 */
export default function DialoguePile({
  target,
  targetLabel,
  dialogues,
  style,
  onOpen,
}: {
  /** 它挂在谁身上：可提交的地址，也是拖动的身份。 */
  target: string;
  /** 那个人的称呼：牌面的可读名要用。 */
  targetLabel: string;
  dialogues: readonly DraftDialogue[];
  style: CSSProperties;
  onOpen: () => void;
}) {
  const face = pileFace(dialogues);
  const blank = dialogues.length === 1 && (dialogues[0]?.message.trim() ?? "") === "";
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: dialoguePileDragId(target),
    data: { dialogue: { from: target }, face },
  });
  const tap = useTapOrDrag();
  const classes = ["dialogue-pile", isDragging ? "dialogue-pile--dragging" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <CardStack
      ref={setNodeRef}
      count={dialogues.length}
      className={classes}
      style={style}
      label={`${face.kind} · 对 ${targetLabel}`}
      data-dialogue-pile=""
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
      <span className="card__kind">{face.kind}</span>
      <span className={blank ? "draft-card__text draft-card__text--blank" : "draft-card__text"}>
        {face.text}
      </span>
    </CardStack>
  );
}

/** 一条写它自己的种类与那一句，两条写「对话」与两条的种类。 */
function pileFace(dialogues: readonly DraftDialogue[]): DialogueFace {
  const only = dialogues[0];
  if (dialogues.length === 1 && only !== undefined) {
    return { kind: dialogueLabel(only), text: dialogueText(only) };
  }
  return { kind: "对话", text: dialogues.map(dialogueLabel).join(" · ") };
}
