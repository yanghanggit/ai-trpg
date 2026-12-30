import { useSyncExternalStore } from "react";

/** 「在世界地图显示回合顺位」的本地偏好；默认关，只影响世界地图那颗入口。 */
const STORAGE_KEY = "ai-trpg:turn-order-projection-on-map";

const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "on";
  } catch {
    // 隐私模式下读不到：按默认关算。
    return false;
  }
}

let current = read();

export function setTurnOrderProjectionOnMap(next: boolean): void {
  current = next;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, next ? "on" : "off");
  } catch {
    // 存不下就只在这一次会话里生效。
  }
  for (const listener of listeners) {
    listener();
  }
}

export function useTurnOrderProjectionOnMap(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
