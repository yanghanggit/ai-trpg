import { useSyncExternalStore } from "react";

/**
 * 「事件的调试明细」开关：浏览器本地偏好，默认开。
 *
 * 用模块级订阅而不是 context，是因为读它的两个地方（系统设置、记录侧板）
 * 之间没有共同的父：记录的内容由容器注入，mock 又直接渲染侧板。
 */
const STORAGE_KEY = "ai-trpg:debug-details";

const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) !== "off";
  } catch {
    // 隐私模式下读不到：按默认开算。
    return true;
  }
}

let current = read();

export function setDebugDetails(next: boolean): void {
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

/** 打开/关掉调试明细；默认是开。 */
export function useDebugDetails(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
