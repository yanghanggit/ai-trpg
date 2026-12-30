import { useCallback, useMemo, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { layoutStage, type StagePoint } from "./stageView";

/**
 * 画布上的一组东西落在哪儿：坐标之外多一个 `z`，只用来决定谁压在谁上面。
 *
 * `z` 只决定谁压在谁上面：角色卡渲染前按它排序，区域卡把它接成 z-index。
 */
export type StageSlot = StagePoint & { z: number };

/** 玩家挪过的宣告牌 / 发出牌：它们不在投影里，位置也就只有这一份。 */
type Placed = { stageId: string; slot: StageSlot };

/** 玩家挪过之后的这一份排布；`stageId` 一变就整份作废（换了屋子，位置不该继承）。 */
type Custom = {
  stageId: string;
  actors: Map<string, StageSlot>;
  zones: Map<string, StageSlot>;
  top: number;
};

function snapshot(points: Map<string, StagePoint>): Map<string, StageSlot> {
  const slots = new Map<string, StageSlot>();
  for (const [key, point] of points) {
    slots.set(key, { ...point, z: 0 });
  }
  return slots;
}

/**
 * 舞台画布上那些卡的位置：初始排布来自 `layoutStage`，玩家拖过之后按玩家摆的来。
 * 角色卡与区域在投影里，宣告牌只在草稿里——位置都归这一处：换屋子一起作废，复位一起回初始。
 *
 * 这是一次纯 UI 的排布，不进投影、不提交、也不落盘：刷新或重进就回到初始排布，
 * 和手牌的行序同一个待遇（见 `useDeck`）。状态放在页面这一层，是因为画布会随
 * 「舞台 ⇄ 世界地图」卸载——摆好的位置不该因为切去看一眼地图就没了。
 *
 * 第一次拖动时把**当场全员**的位置抄成一份，此后整间屋子都按这份走：
 * 场上人数变了（有人走、有人来）不会让没动过的卡跟着重排、跳到别人身上。
 * 之后才到场的人没有抄进那份里，就先落在自己的初始位置上。
 *
 * 角色与区域共用同一个 `top`：谁最后动过谁在上面，两类卡互相也按这个排；
 * 宣告牌另记一层——它只跟别的东西抢上下，不参与这两类的排序。
 */
export function useStageLayout(stage: GameView["stage"]) {
  const initial = useMemo(() => layoutStage(stage), [stage]);
  const [custom, setCustom] = useState<Custom | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [placedEmanate, setPlacedEmanate] = useState<Placed | null>(null);
  // 换过屋子之后，旧的这一份不再读，也不急着清——下一次拖动会把它替换掉。
  const mine = custom !== null && custom.stageId === stage.id ? custom : null;

  const slots = useMemo(() => {
    const next = new Map<string, StageSlot>();
    for (const [actorId, point] of initial.actors) {
      // 已经离场的人不留在表里：画布上不再有那张卡，坐标也不该被记着。
      next.set(actorId, mine?.actors.get(actorId) ?? { ...point, z: 0 });
    }
    return next;
  }, [initial, mine]);

  const zoneSlots = useMemo(() => {
    const next = new Map<string, StageSlot>();
    for (const [key, point] of initial.zones) {
      next.set(key, mine?.zones.get(key) ?? { ...point, z: 0 });
    }
    return next;
  }, [initial, mine]);

  const move = useCallback(
    (actorId: string, point: StagePoint) => {
      setCustom((previous) => {
        const base = previous !== null && previous.stageId === stage.id ? previous : null;
        const actors = new Map(base?.actors ?? snapshot(initial.actors));
        const zones = new Map(base?.zones ?? snapshot(initial.zones));
        // 每动一次抬一层：松手之后它还压在别人上面，看得见自己刚摆到哪儿。
        const top = (base?.top ?? 0) + 1;
        actors.set(actorId, { x: point.x, y: point.y, z: top });
        return { stageId: stage.id, actors, zones, top };
      });
    },
    [initial, stage.id],
  );

  const moveZone = useCallback(
    (zoneKey: string, point: StagePoint) => {
      setCustom((previous) => {
        const base = previous !== null && previous.stageId === stage.id ? previous : null;
        const actors = new Map(base?.actors ?? snapshot(initial.actors));
        const zones = new Map(base?.zones ?? snapshot(initial.zones));
        const top = (base?.top ?? 0) + 1;
        zones.set(zoneKey, { x: point.x, y: point.y, z: top });
        return { stageId: stage.id, actors, zones, top };
      });
    },
    [initial, stage.id],
  );

  /** 宣告牌摆在哪儿：松手落在哪就是哪；`null` 就是桌上没有这张牌。 */
  const announce: StageSlot | null =
    placed !== null && placed.stageId === stage.id ? placed.slot : null;

  /** 放下或挪动那一张：位置就是松手的地方。 */
  const placeAnnounce = useCallback(
    (point: StagePoint) => {
      setPlaced((previous) => {
        const base = previous !== null && previous.stageId === stage.id ? previous : null;
        // 每挪一次抬一层，与角色卡同理；两套各记各的层，谁后动谁在上面。
        return { stageId: stage.id, slot: { x: point.x, y: point.y, z: (base?.slot.z ?? 0) + 1 } };
      });
    },
    [stage.id],
  );

  /** 拖回手牌：桌上不再有它。 */
  const unplaceAnnounce = useCallback(() => setPlaced(null), []);

  /** 发出牌摆在哪儿：与宣告各记各的位置。 */
  const emanate: StageSlot | null =
    placedEmanate !== null && placedEmanate.stageId === stage.id ? placedEmanate.slot : null;

  const placeEmanate = useCallback(
    (point: StagePoint) => {
      setPlacedEmanate((previous) => {
        const base = previous !== null && previous.stageId === stage.id ? previous : null;
        return { stageId: stage.id, slot: { x: point.x, y: point.y, z: (base?.slot.z ?? 0) + 1 } };
      });
    },
    [stage.id],
  );

  const unplaceEmanate = useCallback(() => setPlacedEmanate(null), []);

  const reset = useCallback(() => {
    setCustom(null);
    setPlaced(null);
    setPlacedEmanate(null);
  }, []);

  return {
    slots,
    zoneSlots,
    announce,
    emanate,
    move,
    moveZone,
    placeAnnounce,
    unplaceAnnounce,
    placeEmanate,
    unplaceEmanate,
    reset,
    custom: mine !== null,
  };
}
