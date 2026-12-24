import { GameError } from "../errors";

/**
 * 状态层按身份字段定位实体的唯一选择器。
 *
 * 所有身份层共用同一口径：没有命中报 not_found，命中多条报 invalid_state。
 * 调用方给出匹配谓词与各自的错误文案。
 */
export function locateUnique<T>(
  candidates: Iterable<T>,
  matches: (candidate: T) => boolean,
  messages: { missing: string; ambiguous: string },
): T {
  const found: T[] = [];
  for (const candidate of candidates) {
    if (matches(candidate)) {
      found.push(candidate);
    }
  }
  if (found.length > 1) {
    throw new GameError("invalid_state", messages.ambiguous);
  }
  const [match] = found;
  if (match === undefined) {
    throw new GameError("not_found", messages.missing);
  }
  return match;
}
