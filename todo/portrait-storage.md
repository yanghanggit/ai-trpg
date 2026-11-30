# 立绘存储与访问（runtime 文生图）

玩家要看的角色立绘，迟早要从「开发者本地目录」搬到「服务端共享存储」。这份记录只定方向与触发条件，不写实现细节；动手前先读 [已定的取舍](decisions.md) 与 `docs/image-generation.md`。

## 结论

- **`images/` 继续留在开发期**：本地文件最方便开发者直接打开看、对着调 prompt，`pnpm image` 全部照旧。这条不打算改。
- **生产不能沿用 `images/`**：生成会跑在 worker 进程，读资产的是 server 进程，两个进程的本地磁盘互不可见；再叠上容器重建、多实例、无 CDN、URL 可枚举、无备份。
- **目标形态**：字节进对象存储（S3 兼容），账进 PostgreSQL，客户端只拿 URL；server 不代理字节。

## 触发条件

出现下面任一条，才把这份记录里的东西变成代码：

- 第一个「玩家在界面上要看」的立绘要上线；
- 部署形态变成容器 / 多实例 / 独立 worker 机器；
- 立绘需要按局或按角色回收、统计成本。

在那之前，继续用 `images/` + CLI，不上存储改造。

## 目标形态

```text
worker ──生成──> 对象存储（key = 内容哈希，不可枚举）
   │                    ▲ 只读 / CDN
   ├──写行──> PostgreSQL（portraits：不可变快照 + 当前指针）
   │                    ▲
   └───────────────> server API 返回 { portraitId, url, width, height, variant }
                        │
                     客户端（immutable 长缓存）
```

三层的职责不混：对象存储只放字节；PG 只放「哪张图、怎么来的、当前用哪张」；访问层只决定「谁能拿、拿多久」。

## 表草案（`portraits`）

与 `appearances` 同一套纪律：不可变快照 + `superseded_at` 当前指针，历史行不覆盖。

| 列 | 作用 |
| --- | --- |
| `appearance_id` / `signature_id` | 立绘画的是「那一刻的样子」，挂文本快照；签名用于按身份聚合 |
| `status` | `queued` / `running` / `ready` / `failed`，生成态与结果同行 |
| `generation_key` | `模型 + prompt + 参数 + 参考图` 的哈希，唯一索引，幂等 + 去重（重复触发不重复付费） |
| `provider` / `model` / `model_ref` / `prompt` / `params` / `provider_options` | 直接沿用 meta v2 的形状；`params` 存 jsonb |
| `content_hash` / `storage_key` / `format` / `size_bytes` / `width` / `height` | 对象定位与校验 |
| `prediction_id` / `cost_usd` / `elapsed_ms` / `fail_reason` | 对账与单局成本统计 |
| `variant` | `neutral` / `smile` / `full_body` 之类；当前指针按 `(appearance, variant)` |
| `superseded_at` | 同一 `(appearance, variant)` 只有一条当前 |

约束要点：

- `generation_key` 唯一：命中已有 `ready` 行就直接返回，不再调上游。
- `(appearance_id, variant) where superseded_at is null` 唯一：当前指针只有一个。
- **不存 URL**：URL 由配置的 base URL + `storage_key` 推导，换 CDN 域名不动数据。
- **不存字节**：不写 `bytea`，也不塞进 `appearance.input` 的 jsonb。

## 开发期怎么看图

`images/` 继续留在开发期：`pnpm image` 落盘后直接打开文件看，或者让页面走 web dev server 的 `/images/*`（只读、单层文件名、可读 `.meta`）。这段中间件只存在于 dev（`apply: "serve"`），构建产物与服务端都没有它。

将来接对象存储时，客户端不要自己拼本地路径，而是从 meta / API 拿 URL——这样迁移只改服务端。

## 生成与读取

写入（worker 侧）：

1. 回合/入场时只判定「缺立绘」并入队，`serializationKey` 用 `gameId` 或 `signatureId`，同一角色不并发画两次；
2. worker 复用 `ImageGenerationService`，拿到字节后算内容哈希；
3. **先上传对象，再写 `ready` 行**；写行失败就删对象或留给 GC，不留半条账；
4. 落定后广播（已有作业进度通道），旧行置 `superseded_at`。

读取（server 侧）：

- 客户端拿的是「立绘描述」而不是文件：`{ portraitId, url, width, height, variant }`。
- 公开只读 + 不可枚举 key + `Cache-Control: immutable` 是默认（对象不可变，换图就是换 URL，客户端不需要失效逻辑）。
- 若「谁存在、长什么样」本身算剧透，改成 API 每次 mint 短期签名 URL；这是访问层的开关，不散进业务代码。

## 立绘特有的三个坑

1. **模型没有 seed**：同 prompt 不保证同脸。一致性只能靠参考图（NB2 最多 14 张），所以「角色 → canon 立绘」必须是一等数据：选定一张作为基准，后续换表情/换装/受伤都以它为输入做编辑，而不是重画。
2. **25 秒与单价**：运行时不能同步等，必须有占位图 + 异步作业 + 幂等缓存；主线角色建议离线预生成进内容包，运行时只补临时 NPC。
3. **变体维度**：一个 appearance 多种表情/角度，各自一条当前指针；否则一次重画会顶掉另一版，且无法回滚。

## 待办（按顺序，每条都有触发条件）

| 阶段 | 内容 | 触发 |
| --- | --- | --- |
| A | 把 `ImageAssetStore` 抽成接口，`FsAssetStore` 保持现有行为 | 现在就能做，纯重构、无行为变更 |
| B | `portraits` 表（先不含字节）+ 生成态 + 当前指针 | 第一个要落账的立绘出现 |
| C | `ObjectAssetStore`（S3 兼容，本地用 MinIO 验证）+ 内容哈希 key + 幂等键 + 读路径 URL | 部署形态变成容器/多实例 |
| D | `inputImages` 支持引用「已有资产」（id 或 key），而不只是本地路径 | 做 canon 参考图之前必须完成，否则一致性无从谈起 |
| E | 作业接入（复用 `apps/server/src/jobs`）+ 占位图 + 每局/每角色成本上限 | 运行时生成真正上线 |
| F | 运维：孤儿对象 GC、生命周期、备份演练 | 有第一个真实玩家的立绘之后 |

## 待定的决策

1. **部署形态**：单机 VPS / 云容器 / 有无境内备案要求 → 决定 R2、OSS 还是自建 MinIO。代码只依赖 S3 API，先定接口、晚定供应商。
2. **客户端**：只有 web，还是要考虑原生 App（后者更需要签名 URL）。
3. **立绘算不算剧透**：决定「公开只读」还是「签名访问」。
4. **预生成比例**：主线全员离线、只有临时 NPC 运行时生成？这决定成本护栏要做到多严。

## 明确不做

- 不把图片字节写进 PostgreSQL（备份膨胀、无 CDN、连接被大对象占住）。
- 不存在行里写 URL（换域名/换 CDN 就全表失效）。
- 不让 server 代理字节（带宽和连接都浪费在转发上）。
- 不用可枚举 key（`gameId/actorId.png` 这类会把「谁存在」暴露给猜 URL 的人）。
- 不为了省事把立绘塞进 `appearances.input`：那里是生成输入快照，不是资产库。

## 与现有代码的接缝

- `ImageAssetStore` 已经是唯一落盘点（`save` / `list` / `readMeta`），抽成接口即可，`ImageGenerationService` 不需要动。
- meta v2 的字段就是行要的字段，`params` 转 jsonb，平铺列只留要索引/展示的。
- `inputImages` 目前只接受本地路径或 URL（见 `apps/server/src/imagegen/providers/replicate.ts`），阶段 D 要把它扩展成能引用现有资产；这是 runtime 场景真正的前置改造。
