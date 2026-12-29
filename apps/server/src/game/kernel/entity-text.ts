/**
 * 区域、通路与道具的单行文本形状：trim 后非空、不含换行。
 * 内容层 zod 与运行时写入守卫共用。
 */
export function entityTextError(text: string, what: string): string | undefined {
  const value = text.trim();
  if (value.length === 0) {
    return `${what} 不能为空。`;
  }
  if (/[\r\n]/.test(value)) {
    return `${what} 不能换行。`;
  }
  return undefined;
}
