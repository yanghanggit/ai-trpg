# 外观的编排归属

## C 拆 `runAppearance`

- 拆成「纯渲染」+ ops 组合落账，并把尸体兜底（`agents/corpse/appearance.ts` 的 `FALLBACK_KEY` 直接写入）与三个变体的广播策略一起上移。
- 收益最小、波及 `record.ts` 的事务边界，等有第二个消费者时再评估。
