import { useSyncExternalStore } from "react";

/**
 * 「NPC 完整信息」开关：浏览器本地偏好，默认关。
 *
 * 打开后 NPC 的角色详情改画投影里那一份读数（`stage.actors[].sheet`），只读。
 */
const STORAGE_KEY = "ai-trpg:npc-full-info";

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

export function setNpcFullInfo(next: boolean): void {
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

/** 打开/关掉 NPC 的完整信息；默认关。 */
export function useNpcFullInfo(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
