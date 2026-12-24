# 运行时锚点 key

`add_anchor` 运行时新建锚点的 `key` 仍是 UUID，与「UUID 不进入模型协议」存在边界泄漏。

- 为运行时新增锚点生成非 UUID 的稳定 key，并保持改名后引用不变。
- 完成后同步 `docs/naming.md` 的现状说明与相关测试。
