/**
 * 锚点文本的形状：舞台内短标签与可选的可观察细节。
 *
 * 内容层的 zod 与运行时的写入守卫共用这一条规则。两边各写一遍，
 * 就会出现「内容层能写、运行时却写不出」的锚点。
 */
export function anchorTextError(text: string, what: string): string | undefined {
  const value = text.trim();
  if (value.length === 0) {
    return `${what} 不能为空。`;
  }
  if (/[\r\n]/.test(value)) {
    return `${what} 不能换行。`;
  }
  return undefined;
}
