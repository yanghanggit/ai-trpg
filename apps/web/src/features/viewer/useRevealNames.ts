import { useSyncExternalStore } from "react";

/**
 * 「显示 NPC 真名」开关：浏览器本地偏好，默认关。
 *
 * 真名来自 `stage-map`；开关只决定页面写哪一个名字。
 */
const STORAGE_KEY = "ai-trpg:reveal-names";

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

export function setRevealNames(next: boolean): void {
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

/** 真名是否顶掉称呼；默认关。 */
export function useRevealNames(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
