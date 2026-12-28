/// <reference types="vitest/config" />

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MOCK_PORT, DEFAULT_WEB_PORT } from "@ai-trpg/shared";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

/**
 * mock 入口的 SPA 回退：`/` 与 `/p/*` 都由 mock.html 承接。
 *
 * 默认的 spa 回退会把这些路径交给 index.html（正式端），深链接就会打开错的入口；
 * 这里只在 `--mode mock` 下挂，正式 dev 与 build 都不受影响。
 */
function mockEntryPlugin(): Plugin {
  return {
    name: "ai-trpg-mock-entry",
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const url = request.url ?? "/";
        if (url === "/" || url.startsWith("/p/") || url.startsWith("/p?")) {
          request.url = "/mock.html";
        }
        next();
      });
    },
  };
}

// 仓库根目录：server / web 共用同一份 .env。
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * 开发期看图：把仓库根的 `images/` 只读地挂到 `/images/*`。
 *
 * `images/` 是 `pnpm image` 的开发期落盘目录，不是生产资产（生产方案见
 * `todo/portrait-storage.md`）。所以这里只存在于 dev server：`apply: "serve"`
 * 保证构建产物里没有这个中间件，也不经过 Fastify，不动「图像基建不发 HTTP 入口」的边界。
 *
 * 只认单层文件名（`.png` / `.jpg` / `.jpeg` / `.webp` / `.meta`），目录列表与路径穿越一律 404。
 */
function imagesDevPlugin(): Plugin {
  const imagesRoot = fileURLToPath(new URL("../../images/", import.meta.url));
  const safeName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  const contentTypes: Readonly<Record<string, string>> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    // `.meta` 是生成溯源，开发期直接看 prompt / 参数用。
    ".meta": "application/json; charset=utf-8",
  };

  const notFound = (response: { statusCode: number; end: (body: string) => void }) => {
    response.statusCode = 404;
    response.end("not found");
  };

  return {
    name: "ai-trpg-images-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url ?? "/").split("?")[0] ?? "/";
        if (!pathname.startsWith("/images/")) {
          next();
          return;
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
          response.statusCode = 405;
          response.end("method not allowed");
          return;
        }

        let name: string;
        try {
          name = decodeURIComponent(pathname.slice("/images/".length));
        } catch {
          notFound(response);
          return;
        }
        // 只接单层文件名：`../`、子目录、空名、反斜杠都挡掉。
        if (!safeName.test(name)) {
          notFound(response);
          return;
        }
        const type = contentTypes[extname(name).toLowerCase()];
        if (type === undefined) {
          notFound(response);
          return;
        }

        void stat(join(imagesRoot, name))
          .then((info) => {
            if (!info.isFile()) {
              notFound(response);
              return;
            }
            response.setHeader("Content-Type", type);
            response.setHeader("Content-Length", String(info.size));
            // 文件名唯一，但开发期可能被手工覆盖，不做长缓存。
            response.setHeader("Cache-Control", "no-cache");
            if (request.method === "HEAD") {
              response.end();
              return;
            }
            createReadStream(join(imagesRoot, name)).pipe(response);
          })
          .catch(() => notFound(response));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, "");

  /**
   * `--mode mock` 起的是页面目录：独立端口、独立入口，生产构建的输入仍然只有 index.html，
   * 所以 mock 那棵树（mock.html 与 src/mock/）物理上进不了产物。
   */
  const isMock = mode === "mock";
  const portVar = isMock ? "VITE_MOCK_PORT" : "VITE_DEV_PORT";
  const port = Number(env[portVar] ?? (isMock ? DEFAULT_MOCK_PORT : DEFAULT_WEB_PORT));

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${portVar} 不是合法端口：${env[portVar]}`);
  }

  return {
    envDir: repoRoot,
    plugins: isMock
      ? [react(), imagesDevPlugin(), mockEntryPlugin()]
      : [react(), imagesDevPlugin()],
    server: {
      // 监听 0.0.0.0，局域网内其他设备可直接访问。
      host: true,
      port,
      // 被占用就直接失败，不静默顺延到别的端口。
      strictPort: true,
      open: isMock ? "/mock.html" : undefined,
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
          // 第三方依赖按库分块：单包里既有 React、xyflow、dnd-kit 又有业务代码，
          // 拆开后首屏可按需加载，缓存也不会因为业务改动整包失效。
          codeSplitting: {
            groups: [
              {
                name: "react",
                test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
                priority: 3,
              },
              { name: "xyflow", test: /node_modules[\\/]@xyflow[\\/]/, priority: 2 },
              { name: "dnd-kit", test: /node_modules[\\/]@dnd-kit[\\/]/, priority: 2 },
              { name: "vendor", test: /node_modules[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
    test: {
      environment: "jsdom",
      globals: true,
      // jsdom 环境按 worker 复用，比每个测试文件新建一次快得多（仍保留逐文件隔离）。
      pool: "vmThreads",
      // setup 里的 cleanup 先注册，list 顺序让它在文件级 afterEach 之前跑完，
      // 避免用例重置全局偏好开关时组件还挂着、在 act 外触发更新。
      sequence: { hooks: "list" },
      setupFiles: ["./src/test/setup.ts"],
    },
  };
});
