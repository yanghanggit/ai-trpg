import { useEffect, useRef, useState } from "react";

/** 一个泡泡：这张卡说出了它的新外观。`kind` 是这句话的类型，画在行首当标签。 */
export type StageBubble = { actorId: string; kind: string; text: string };

/**
 * 谁的外观刚变了，就在他的卡上说一句。
 *
 * 判据是投影与上一份投影的差：外观一变，说新的那段原文。这样不依赖事件流，
 * 也不管这一下是谁推动的——自己换装、别人换装，走的是同一套读法。
 *
 * 只有本舞台的卡有泡泡：棋盘画的本来就只是这一个舞台的人。
 */
export function useAppearanceBubble(actors: readonly { actorId: string; appearance: string }[]) {
  const seen = useRef<Map<string, string> | null>(null);
  const [bubbles, setBubbles] = useState<StageBubble[]>([]);

  useEffect(() => {
    const next = new Map(actors.map((actor) => [actor.actorId, actor.appearance]));
    const previous = seen.current;
    seen.current = next;
    // 第一次落下来只记底：那是「本来就这样」，不是「刚变过」。
    if (previous === null) {
      return;
    }
    // 只认「本来认得的那个人变了样」：刚进舞台的人没有上一份外观，那不是变化。
    const changed = actors.filter((actor) => {
      const before = previous.get(actor.actorId);
      return before !== undefined && before !== actor.appearance;
    });
    if (changed.length > 0) {
      setBubbles(
        changed.map((actor) => ({ actorId: actor.actorId, kind: "外观", text: actor.appearance })),
      );
    }
  }, [actors]);

  return {
    bubbles,
    /** 点一下就收：说完了，不需要一个计时器替人决定什么时候看完。 */
    dismiss: (actorId: string) =>
      setBubbles((previous) => previous.filter((bubble) => bubble.actorId !== actorId)),
    /** 下一次播放时全收：泡泡说的是「刚才那一下」，新的一下开始，它就不再是新闻。 */
    clear: () => setBubbles([]),
  };
}
