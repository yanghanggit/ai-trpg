import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { EmbeddingDtype } from "@ai-trpg/embedding";
import { loadEmbeddingServiceConfig } from "../src/config";
import { downloadEmbeddingModel } from "../src/download-model";
import { loadRootEnv } from "../src/env";
import { assertLocalEmbeddingModel } from "../src/local-provider";

const DTYPES: readonly EmbeddingDtype[] = ["fp32", "fp16", "q8", "q4"];

function parseDtype(value: string): EmbeddingDtype {
  if (!DTYPES.includes(value as EmbeddingDtype)) {
    throw new Error(`--dtype 必须是 ${DTYPES.join(" / ")}，当前为 ${value}`);
  }
  return value as EmbeddingDtype;
}

async function main(): Promise<void> {
  loadRootEnv();
  const { values } = parseArgs({
    options: {
      model: { type: "string" },
      dtype: { type: "string" },
      "cache-dir": { type: "string" },
      endpoint: { type: "string" },
      force: { type: "boolean" },
      check: { type: "boolean" },
    },
  });
  const config = loadEmbeddingServiceConfig();
  const model = values.model?.trim() || config.model;
  const dtype = values.dtype ? parseDtype(values.dtype) : config.dtype;
  const cacheDir = resolve(values["cache-dir"]?.trim() || config.cacheDir);
  const action = values.check ? "embedding-check" : "embedding-download";
  if (values.check) {
    assertLocalEmbeddingModel({ model, dtype, cacheDir });
    console.log(JSON.stringify({ ok: true, action, model, dtype, cacheDir }, null, 2));
    return;
  }
  const token = process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN;
  const result = await downloadEmbeddingModel({
    model,
    dtype,
    cacheDir,
    endpoint: values.endpoint || process.env.HF_ENDPOINT,
    token,
    force: values.force,
  });
  console.log(JSON.stringify({ ok: true, action, ...result }, null, 2));
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ok: false,
      action: process.argv.includes("--check") ? "embedding-check" : "embedding-download",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
