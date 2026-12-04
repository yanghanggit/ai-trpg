import { GameError } from "../errors";

/**
 * 一串道具名：必须是数组、不含空名字、不重复。
 *
 * `equip` / `unequip` / `loot` 共用这一份判据：三个批量动作对「一串名字」的要求本来就一样，
 * 各写一份只会各自漂移。`label` 只进拒绝文案，让模型与 CLI 看得出是哪个动作的问题。
 */
export function parseNameList(raw: unknown, label: string): string[] {
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${label} 的 itemNames 必须是道具名数组`);
  }
  const names = raw.map((value) => (typeof value === "string" ? value.trim() : ""));
  if (names.some((name) => name.length === 0)) {
    throw new GameError("invalid_action", `${label} 的 itemNames 不能含空名字`);
  }
  if (new Set(names).size !== names.length) {
    throw new GameError("invalid_action", `${label} 的 itemNames 不能重复`);
  }
  return names;
}
