import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { EmbeddingDtype } from "@ai-trpg/embedding/constants";
import { assertLocalEmbeddingModel, requiredLocalModelFiles } from "./local-provider";

export type DownloadEmbeddingModelOptions = {
  model: string;
  dtype: EmbeddingDtype;
  cacheDir: string;
  endpoint?: string;
  token?: string;
  force?: boolean;
};

export type DownloadEmbeddingModelResult = {
  cacheDir: string;
  model: string;
  dtype: EmbeddingDtype;
  downloaded: string[];
  skipped: string[];
};

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function resolveEndpoint(endpoint: string | undefined): string {
  return (endpoint?.trim() || "https://huggingface.co").replace(/\/+$/, "");
}

function hasCompleteFile(path: string): boolean {
  return existsSync(path) && statSync(path).size > 0;
}

async function downloadFile(options: {
  url: string;
  dest: string;
  token?: string;
  force?: boolean;
}): Promise<boolean> {
  if (!options.force && hasCompleteFile(options.dest)) {
    return false;
  }
  await mkdir(dirname(options.dest), { recursive: true });
  const temp = `${options.dest}.part`;
  try {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const response = await fetch(options.url, { headers, redirect: "follow" });
    if (!response.ok || !response.body) {
      throw new Error(`下载失败：${options.url} 返回 HTTP ${response.status}`);
    }
    const expected = Number(response.headers.get("content-length"));
    await pipeline(
      Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>),
      createWriteStream(temp),
    );
    if (Number.isFinite(expected) && expected > 0 && statSync(temp).size !== expected) {
      throw new Error(
        `下载不完整：${options.url} 期望 ${expected} 字节，实际 ${statSync(temp).size}`,
      );
    }
    await rename(temp, options.dest);
    return true;
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function downloadEmbeddingModel(
  options: DownloadEmbeddingModelOptions,
): Promise<DownloadEmbeddingModelResult> {
  const cacheDir = resolve(options.cacheDir);
  const endpoint = resolveEndpoint(options.endpoint);
  const modelUrl = `${endpoint}/${encodePath(options.model)}/resolve/main`;
  const downloaded: string[] = [];
  const skipped: string[] = [];
  for (const file of requiredLocalModelFiles(options.dtype)) {
    const dest = resolve(cacheDir, options.model, file);
    const changed = await downloadFile({
      url: `${modelUrl}/${encodePath(file)}`,
      dest,
      token: options.token,
      force: options.force,
    });
    if (changed) {
      downloaded.push(file);
    } else {
      skipped.push(file);
    }
  }
  assertLocalEmbeddingModel({ model: options.model, dtype: options.dtype, cacheDir });
  return { cacheDir, model: options.model, dtype: options.dtype, downloaded, skipped };
}
