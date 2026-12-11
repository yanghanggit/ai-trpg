import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import { type DialogueDrag, type DialogueTarget, dialogueDropIntent } from "../stage/dropIntent";

/** 浮层画的那张脸：`kind` 是它的标签，`text` 是它写着什么。 */
export type DialogueFace = { kind: string; text: string };

/** 对话草稿自己带的落点数据：拖的是哪一份，以及浮层该画什么。 */
type DialogueDragData = { dialogue: DialogueDrag; face?: DialogueFace };

/**
 * 桌上那摞对话草稿（整组，不带 `kind`）与列表面板里的一行（单条）：
 * 拖到别人身上换目标，拖回手牌撤回，落在别处什么也不做。
 */
export function useDialogueDrag({
  blocked,
  onRetarget,
  onWithdraw,
}: {
  /** 此刻能不能动它们（正在提交 / 这一身还欠外观）。 */
  blocked: boolean;
  onRetarget: (drag: DialogueDrag, to: string) => void;
  onWithdraw: (drag: DialogueDrag) => void;
}) {
  /** 此刻拖着的那一份（浮层用）。 */
  const [face, setFace] = useState<DialogueFace | null>(null);
  /** 这一条拖动是不是对话草稿：`face` 可能为空，所以另记一个。 */
  const dragging = useRef<DialogueDrag | null>(null);

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as DialogueDragData | undefined;
    if (data?.dialogue === undefined) {
      return;
    }
    dragging.current = data.dialogue;
    setFace(data.face ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    const dragged = dragging.current;
    if (dragged === null) {
      return;
    }
    dragging.current = null;
    setFace(null);
    const overDialogue =
      (event.over?.data.current as { dialogue?: DialogueTarget } | undefined)?.dialogue ?? null;
    const intent = dialogueDropIntent({
      overId: event.over === null ? null : String(event.over.id),
      overDialogue,
      from: dragged.from,
      blocked,
    });
    if (intent === "retarget" && overDialogue !== null) {
      onRetarget(dragged, overDialogue.token);
      return;
    }
    if (intent === "withdraw") {
      onWithdraw(dragged);
    }
  }

  function onDragCancel() {
    dragging.current = null;
    setFace(null);
  }

  return { dialogueCard: face, onDragStart, onDragEnd, onDragCancel };
}
