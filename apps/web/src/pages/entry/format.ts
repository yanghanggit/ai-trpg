import type { EntryGameSummary } from "./types";

/** 时间显示；解析失败时原样返回。 */
export function formatEntryTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("zh-CN", { hour12: false });
}

/** 局状态文案。 */
export function gameStatusLabel(status: EntryGameSummary["status"]): string {
  return status === "closed" ? "已关闭" : "进行中";
}
