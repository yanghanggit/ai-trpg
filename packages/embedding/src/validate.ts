export function normalizeText(text: string): string {
  return text.trim();
}

export function assertVector(vector: readonly number[], dimensions: number, index: number): void {
  if (vector.length !== dimensions) {
    throw new Error(`embedding 维度不匹配：期望 ${dimensions}，第 ${index} 条为 ${vector.length}`);
  }
  let norm = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new Error(`embedding 第 ${index} 条包含非有限数值`);
    }
    norm += value * value;
  }
  if (norm === 0) {
    throw new Error(`embedding 第 ${index} 条是零向量`);
  }
}
