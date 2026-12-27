import { type Address, appearanceLine } from "../addressing/projection";

/** 观察末尾把外观另起一行；外观不塞进句子，并去重。 */
export function withAppearances(content: string, addresses: readonly Address[]): string {
  const lines = addresses
    .map((address) => appearanceLine(address))
    .filter((line): line is string => line !== null);
  const unique = [...new Set(lines)];
  return unique.length === 0
    ? content
    : `${content}

${unique.join("\n")}`;
}
