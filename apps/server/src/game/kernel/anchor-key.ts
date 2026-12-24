/** 锚点 key 的形状：内容层与运行时共用的小写 slug。 */
const ANCHOR_KEY_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function anchorKeyError(key: string, what = "锚点 key"): string | undefined {
  const value = key.trim();
  if (value.length === 0) {
    return `${what} 不能为空。`;
  }
  if (!ANCHOR_KEY_PATTERN.test(value)) {
    return `${what} 只能是小写字母、数字与连字符（小写 slug），例如 wall-niche。`;
  }
  return undefined;
}
