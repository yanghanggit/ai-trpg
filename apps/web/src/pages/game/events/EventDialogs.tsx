import type { PresentedEvent } from "../../../features/events/presentation";
import EventDialogFrame, { EventFacts } from "./EventDialogFrame";

export type EventDialogProps = {
  presented: PresentedEvent;
  remaining: number;
  onNext: () => void;
  onSkipAll: () => void;
};

const SLOT_LABELS: Readonly<Record<string, string>> = {
  weapon: "武器",
  armor: "护甲",
  accessory: "饰品",
};

function payloadText(presented: PresentedEvent, key: string): string | null {
  const value = presented.event.payload[key];
  return typeof value === "string" ? value : null;
}

export function DialogueEventDialog(props: EventDialogProps) {
  const { presented } = props;
  const headline =
    presented.event.kind === "whisper"
      ? "一句耳语"
      : presented.event.kind === "announce"
        ? "公开宣告"
        : presented.event.kind === "call"
          ? "隔空传音"
          : `${presented.portraitLabel ?? "某人"}开口`;
  return (
    <EventDialogFrame
      {...props}
      headline={headline}
      details={
        <EventFacts
          rows={[
            [presented.event.kind === "call" ? "收话人" : "说话人", presented.portraitLabel],
            [presented.event.kind === "call" ? "来处" : "对象", presented.otherLabel],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

export function CombatEventDialog(props: EventDialogProps) {
  const { presented } = props;
  return (
    <EventDialogFrame
      {...props}
      headline={`${presented.portraitLabel ?? "某人"}出手`}
      details={
        <EventFacts
          rows={[
            ["出手", presented.portraitLabel],
            ["目标", presented.otherLabel],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

export function MovementEventDialog(props: EventDialogProps) {
  const { presented } = props;
  const from = presented.fromStageLabel;
  const to = presented.toStageLabel ?? presented.stageLabel;
  return (
    <EventDialogFrame
      {...props}
      headline={presented.event.kind === "teleport" ? "一次传送" : "一趟移动"}
      details={
        <EventFacts
          rows={[
            ["人物", presented.portraitLabel],
            ["从", from],
            ["到", to],
          ]}
        />
      }
    />
  );
}

export function InventoryEventDialog(props: EventDialogProps) {
  const { presented } = props;
  const itemName = payloadText(presented, "itemName");
  const slot = payloadText(presented, "slot");
  const replaced = payloadText(presented, "replacedItemName");
  return (
    <EventDialogFrame
      {...props}
      headline={presented.kindLabel}
      details={
        <EventFacts
          rows={[
            ["人物", presented.portraitLabel],
            ["道具", itemName],
            ["槽位", slot === null ? null : (SLOT_LABELS[slot] ?? slot)],
            ["换下", replaced],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

export function AppearanceEventDialog(props: EventDialogProps) {
  const { presented } = props;
  return (
    <EventDialogFrame
      {...props}
      headline={`${presented.portraitLabel ?? "某人"}换了模样`}
      details={
        <EventFacts
          rows={[
            ["人物", presented.portraitLabel],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

export function DeathEventDialog(props: EventDialogProps) {
  const { presented } = props;
  return (
    <EventDialogFrame
      {...props}
      headline={`${presented.portraitLabel ?? "有人"}倒下了`}
      details={
        <EventFacts
          rows={[
            ["死者", presented.portraitLabel],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

export function AmbientEventDialog(props: EventDialogProps) {
  const { presented } = props;
  return (
    <EventDialogFrame
      {...props}
      headline={presented.stageLabel ?? "世界的变化"}
      details={
        <EventFacts
          rows={[
            ["舞台", presented.stageLabel],
            ["变化", presented.kindLabel],
          ]}
        />
      }
    />
  );
}

export function ActionEventDialog(props: EventDialogProps) {
  const { presented } = props;
  return (
    <EventDialogFrame
      {...props}
      headline={presented.kindLabel}
      details={
        <EventFacts
          rows={[
            ["人物", presented.portraitLabel],
            ["舞台", presented.stageLabel],
          ]}
        />
      }
    />
  );
}

/** 未知 kind 的兜底：正文之外把类别与 payload 平铺出来。 */
export function GenericEventDialog(props: EventDialogProps) {
  const { presented } = props;
  const payloadRows = Object.entries(presented.event.payload).map(
    ([key, value]) => [key, String(value)] as const,
  );
  return (
    <EventDialogFrame
      {...props}
      eyebrow={`事件 · ${presented.event.kind}`}
      headline={presented.kindLabel}
      details={
        <EventFacts
          rows={[
            ["类别", presented.event.kind],
            ["人物", presented.portraitLabel],
            ["舞台", presented.stageLabel],
            ...payloadRows,
          ]}
        />
      }
    />
  );
}
