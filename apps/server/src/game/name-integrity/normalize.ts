/** 名字比较口径：NFKC + trim；不折叠大小写与标点。 */
export function normalizeEntityName(name: string): string {
  return name.normalize("NFKC").trim();
}
