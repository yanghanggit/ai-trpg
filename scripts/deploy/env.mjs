/** 部署脚本的只读环境读取与端口探测。 */
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { totalmem } from "node:os";
import { join, resolve } from "node:path";
import { parseDotEnvContent, parseSharedPorts } from "./checks.mjs";
export function findRepoRoot(start = process.cwd()) {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) {
      return current;
    }
    const parent = resolve(current, "..");
    if (parent === current) {
      return resolve(start);
    }
    current = parent;
  }
}

export function loadDeployEnv(root, processEnv = process.env) {
  const envPath = join(root, ".env");
  const envFileExists = existsSync(envPath);
  const fileEnv = envFileExists ? parseDotEnvContent(readFileSync(envPath, "utf8")) : {};
  const merged = { ...fileEnv };
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return { env: merged, envFileExists, envPath };
}

export function readPackageEngines(root) {
  try {
    const raw = readFileSync(join(root, "package.json"), "utf8");
    const parsed = JSON.parse(raw);
    return parsed?.engines?.node;
  } catch {
    return undefined;
  }
}

export function readSharedPorts(root) {
  try {
    const source = readFileSync(join(root, "packages/shared/src/index.ts"), "utf8");
    return parseSharedPorts(source);
  } catch {
    return {};
  }
}

export function readTotalMemoryBytes() {
  return totalmem();
}

export function nodeModulesExists(root) {
  return existsSync(join(root, "node_modules"));
}

export function isPortOccupied(port) {
  return new Promise((resolvePromise) => {
    const server = createServer();
    server.once("error", () => {
      resolvePromise(true);
    });
    server.once("listening", () => {
      server.close(() => resolvePromise(false));
    });
    server.listen({ port, host: "127.0.0.1", exclusive: true });
  });
}
