import type { GameView } from "../features/games/useGameView";

/** 剧本里一座舞台给人的那一面：名字与序号在一局里是定数。 */
export type StageFacts = { name: string; stageSeq: number; displayLabel?: string };

type KnownWorld = GameView["knownWorld"];
type Passage = readonly [from: string, to: string, passage: "open" | "sealed"];

/**
 * 拼一份「已知的那块世界」。
 *
 * mock 里每套剧本写一次舞台表与通道表，各屏只说自己去过哪些——省得每屏手抄一遍边，
 * 也免得同一条通路在两屏里写得不一致。口径与投影一致：去过的才给名字与人数，
 * 站在去过的地方看见的通道，另一头只有展示占位；封着的通道要那头也去过才摆上来——
 * 一条打不开的通道后面是什么，他连舞台序号都还不知道。
 */
export function knownWorldOf(input: {
  stages: Record<string, StageFacts>;
  /** 到访顺序：先去的写前面，与引擎 `state.visits` 的顺序同一条规矩。 */
  visited: readonly { stageId: string; headcount: number }[];
  /** 有向通路：同一条通道两头各自可以通、可以封，两头都通就写两条。 */
  passages: readonly Passage[];
}): KnownWorld {
  const placeOf = (stageId: string, headcount: number | null, visited: boolean) => {
    const facts = input.stages[stageId];
    if (facts === undefined) {
      throw new Error(`剧本里没有这座舞台：${stageId}`);
    }
    return {
      stageId,
      name: visited ? facts.name : null,
      stageSeq: facts.stageSeq,
      displayLabel: visited ? facts.name : "未探明地点",
      headcount,
      visited,
    };
  };

  const places = input.visited.map((place) => placeOf(place.stageId, place.headcount, true));
  const known = new Set(places.map((place) => place.stageId));
  // 只收「站在去过的地方看出去」的那些：没去过的那一头，门往哪开都不知道。
  const passages = input.passages.filter(
    ([from, to, passage]) => known.has(from) && (passage === "open" || known.has(to)),
  );
  for (const [from, to] of passages) {
    for (const stageId of [from, to]) {
      if (!known.has(stageId)) {
        known.add(stageId);
        places.push(placeOf(stageId, null, false));
      }
    }
  }

  return {
    places,
    passages: passages.map(([from, to, passage]) => ({ from, to, passage })),
  };
}
