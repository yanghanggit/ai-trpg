/** 头像上的字：本名的第一个字（引号、括号里的部分不算）。 */
export function initialOf(name: string): string {
  const plain = name.split(/[（(“"]/)[0]?.trim() ?? "";
  return plain.slice(0, 1) || "?";
}
