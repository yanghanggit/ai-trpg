/// <reference types="vitest/config" />

import { fileURLToPath } from "node:url";
import { DEFAULT_ADMIN_PORT } from "@ai-trpg/shared";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// 仓库根目录：server / web / admin 共用同一份 .env。
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, "");
  const port = Number(env.VITE_ADMIN_PORT ?? DEFAULT_ADMIN_PORT);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`VITE_ADMIN_PORT 不是合法端口：${env.VITE_ADMIN_PORT}`);
  }

  return {
    envDir: repoRoot,
    plugins: [react()],
    server: {
      // 监听 0.0.0.0：后台也要能从局域网打开。它读的是全知视图，所以别只靠网络边界：
      // 在 .env 里配 ADMIN_TOKEN + VITE_ADMIN_TOKEN（同一个值），否则知道用户名就是运维。
      host: true,
      port,
      strictPort: true,
    },
    preview: {
      host: true,
      port,
      strictPort: true,
    },
    build: {
      rolldownOptions: {
        onwarn(warning, defaultHandler) {
          // `@xyflow/react` 依赖的 react-compiler-runtime 自带 "use no memo" 模块指令；
          // 它只是给 React Compiler 的跳过标记，打包改写后语义不受影响，屏蔽这条已知噪声。
          if (
            warning.code === "MODULE_LEVEL_DIRECTIVE" &&
            warning.message.includes('"use no memo"')
          ) {
            return;
          }
          defaultHandler(warning);
        },
        output: {
          // 第三方依赖按库分块：避免单包过大，也把不常变的依赖与业务代码拆开。
          codeSplitting: {
            groups: [
              {
                name: "react",
                test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
                priority: 3,
              },
              { name: "xyflow", test: /node_modules[\\/]@xyflow[\\/]/, priority: 2 },
              { name: "dagre", test: /node_modules[\\/]@dagrejs[\\/]/, priority: 2 },
              { name: "vendor", test: /node_modules[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
    test: {
      // 后台的页面测试会连服务端，这里只测纯函数，不引 jsdom。
      environment: "node",
      globals: true,
    },
  };
});
