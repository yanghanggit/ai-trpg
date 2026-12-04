import { useCallback, useMemo, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { layoutStage, type StagePoint } from "./stageView";

/**
 * 画布上的一张卡落在哪儿：坐标之外多一个 `z`，只用来决定谁压在谁上面。
 *
 * `z` 不是位置的一部分——它不进渲染的 style，而是渲染前按它排序，
 * 所以「刚动过的那张在最上面」是 DOM 顺序给的，不需要把 z-index 抬到画布上面去。
 */
export type StageSlot = StagePoint & { z: number };

/** 玩家挪过之后的这一份排布；`stageId` 一变就整份作废（换了屋子，位置不该继承）。 */
type Custom = { stageId: string; slots: Map<string, StageSlot>; top: number };

function snapshot(actors: Map<string, StagePoint>): Map<string, StageSlot> {
  const slots = new Map<string, StageSlot>();
  for (const [actorId, point] of actors) {
    slots.set(actorId, { ...point, z: 0 });
  }
  return slots;
}

/**
 * 舞台画布上角色卡的位置：初始排布来自 `layoutStage`，玩家拖过之后按玩家摆的来。
 *
 * 这是一次纯 UI 的排布，不进投影、不提交、也不落盘：刷新或重进就回到初始排布，
 * 和手牌的行序同一个待遇（见 `useDeck`）。状态放在页面这一层，是因为画布会随
 * 「舞台 ⇄ 世界地图」卸载——摆好的位置不该因为切去看一眼地图就没了。
 *
 * 第一次拖动时把**当场全员**的位置抄成一份，此后整间屋子都按这份走：
 * 场上人数变了（有人走、有人来）不会让没动过的卡跟着重排、跳到别人身上。
 * 之后才到场的人没有抄进那份里，就先落在自己的初始位置上。
 */
export function useStageLayout(stage: GameView["stage"]) {
  const initial = useMemo(() => layoutStage(stage), [stage]);
  const [custom, setCustom] = useState<Custom | null>(null);
  // 换过屋子之后，旧的这一份不再读，也不急着清——下一次拖动会把它替换掉。
  const mine = custom !== null && custom.stageId === stage.id ? custom : null;

  const slots = useMemo(() => {
    const next = new Map<string, StageSlot>();
    for (const [actorId, point] of initial.actors) {
      // 已经离场的人不留在表里：画布上不再有那张卡，坐标也不该被记着。
      next.set(actorId, mine?.slots.get(actorId) ?? { ...point, z: 0 });
    }
    return next;
  }, [initial, mine]);

  const move = useCallback(
    (actorId: string, point: StagePoint) => {
      setCustom((previous) => {
        const base = previous !== null && previous.stageId === stage.id ? previous : null;
        const slots = new Map(base?.slots ?? snapshot(initial.actors));
        // 每动一次抬一层：松手之后它还压在别人上面，看得见自己刚摆到哪儿。
        const top = (base?.top ?? 0) + 1;
        slots.set(actorId, { x: point.x, y: point.y, z: top });
        return { stageId: stage.id, slots, top };
      });
    },
    [initial, stage.id],
  );

  const reset = useCallback(() => setCustom(null), []);

  return { slots, move, reset, custom: mine !== null };
}
