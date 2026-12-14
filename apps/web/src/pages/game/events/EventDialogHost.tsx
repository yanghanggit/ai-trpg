import type { EventQueueState } from "../../../features/events/useEventQueue";
import { eventDialogFor } from "./registry";

export default function EventDialogHost({ queue }: { queue: EventQueueState }) {
  const current = queue.current;
  if (current === null) {
    return null;
  }
  const Component = eventDialogFor(current.category);
  return (
    <Component
      key={current.event.id}
      presented={current}
      remaining={queue.remaining}
      onNext={queue.next}
      onSkipAll={queue.skipAll}
    />
  );
}
