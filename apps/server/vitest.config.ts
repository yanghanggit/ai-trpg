import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // 用进程池：每个 worker 一个进程，测试库名据此跟进程走（见 test/setup-test-database.ts）。
    pool: "forks",
    // 库按 worker 隔开，文件之间不再抢同一批表，于是文件可以并行。
    // 整轮运行的库级串行由 test/global-setup.ts 的 advisory lock 守住。
    fileParallelism: true,
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup-test-database.ts"],
    // 测试不写过程轨迹：.env 里的 TRACE_ENABLED 会压过 NODE_ENV 判断，所以在进程级显式关掉。
    // 真 key 与真口令同样清掉：测试一律注入假服务，漏注入时应该立刻失败，而不是悄悄联网或悄悄放行。
    // 每个 worker 一份测试库，连接数按 worker 数叠乘，池上限压小一点离 max_connections 更远。
    env: { TRACE_ENABLED: "false", DEEPSEEK_API_KEY: "", ADMIN_TOKEN: "", DB_POOL_MAX: "4" },
  },
});
