import type { MockEventInput } from "../pages/mockGame";

const innEvents: Readonly<Record<string, readonly MockEventInput[]>> = {
  w1: [
    {
      kind: "say",
      content: "温娜对无名旅人说：「火要灭了，谁去添把柴。」",
      sourceActorId: "w1",
      targetActorId: "t1",
    },
    {
      kind: "environment_change",
      content: "炉火又矮下去一截，火星贴着炉沿熄灭。",
      sourceActorId: null,
    },
  ],
  g1: [
    {
      kind: "whisper",
      content: "戈特对无名旅人耳语：这鬼天气，桥那头怕是没人接。",
      sourceActorId: "g1",
      targetActorId: "t1",
    },
    {
      kind: "wait",
      content: "戈特留在原地，继续观察四周。",
      sourceActorId: "g1",
    },
  ],
};

/** 按剧本 × 状态 × actorId 给的回合事件；上帝视角写，玩家弹窗按名单改写称呼。 */
export const gameTurnEvents: Record<
  string,
  Record<string, Record<string, readonly MockEventInput[]>>
> = {
  "dark-fantasy:broken-bridge-inn": {
    active: innEvents,
    ready: innEvents,
  },
};
