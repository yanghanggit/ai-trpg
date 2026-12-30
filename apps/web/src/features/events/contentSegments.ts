import type { PresentedEvent } from "./presentation";

/** 事件正文片段；`name` 来自结构化字段。 */
export type ContentSegment = { key: number; kind: "text" | "name"; text: string };

/** 这些 kind 的冒号后是台词或自由文本，不参与强化。 */
const SPEECH_KINDS: ReadonlySet<string> = new Set([
  "say",
  "whisper",
  "announce",
  "emanate",
  "call",
  "appearance",
]);

/** 占位词不是专名，不强化。 */
const GENERIC_LABELS: ReadonlySet<string> = new Set(["", "??", "别处", "目标", "它", "你自己"]);

function labelsOf(presented: PresentedEvent): string[] {
  const labels = [
    presented.portraitLabel,
    presented.otherLabel,
    presented.stageLabel,
    presented.fromStageLabel,
    presented.toStageLabel,
  ].filter((label): label is string => label !== null && !GENERIC_LABELS.has(label));
  return [...new Set(labels)].sort((left, right) => right.length - left.length);
}

/** 按结构化名字切分正文；只认 `PresentedEvent` 已算好的名字，台词与引文不参与。 */
export function contentSegmentsOf(presented: PresentedEvent): ContentSegment[] {
  const { event, content } = presented;
  const labels = labelsOf(presented);
  if (labels.length === 0 || content.length === 0) {
    return content.length === 0 ? [] : [{ key: 0, kind: "text", text: content }];
  }

  const speechAt = SPEECH_KINDS.has(event.kind) ? content.indexOf("：") : -1;
  const limit = speechAt >= 0 ? speechAt : content.length;
  const blocked = new Array<boolean>(content.length).fill(false);
  for (let index = limit; index < content.length; index += 1) {
    blocked[index] = true;
  }
  let closing: string | null = null;
  for (let index = 0; index < limit; index += 1) {
    const char = content[index];
    if (closing === null) {
      if (char === "「") {
        closing = "」";
        blocked[index] = true;
      } else if (char === "“") {
        closing = "”";
        blocked[index] = true;
      }
    } else {
      blocked[index] = true;
      if (char === closing) {
        closing = null;
      }
    }
  }

  const fits = (label: string, at: number): boolean => {
    if (at + label.length > content.length) {
      return false;
    }
    for (let offset = 0; offset < label.length; offset += 1) {
      if (blocked[at + offset] === true) {
        return false;
      }
    }
    return true;
  };

  const segments: ContentSegment[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ key: segments.length, kind: "text", text: buffer });
      buffer = "";
    }
  };

  for (let index = 0; index < content.length; ) {
    if (blocked[index] !== true) {
      const label = labels.find(
        (candidate) => fits(candidate, index) && content.startsWith(candidate, index),
      );
      if (label !== undefined) {
        flush();
        segments.push({ key: segments.length, kind: "name", text: label });
        index += label.length;
        continue;
      }
    }
    buffer += content[index] ?? "";
    index += 1;
  }
  flush();

  return segments;
}
