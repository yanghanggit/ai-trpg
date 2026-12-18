import { parseArgs } from "node:util";
import type { EmbeddingDtype } from "@ai-trpg/embedding";
import { loadEmbeddingServiceConfig } from "../src/config";
import { downloadEmbeddingModel } from "../src/download-model";
import { loadRootEnv } from "../src/env";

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
    },
  });
  const config = loadEmbeddingServiceConfig();
  const model = values.model?.trim() || config.model;
  const dtype = values.dtype ? parseDtype(values.dtype) : config.dtype;
  const cacheDir = values["cache-dir"]?.trim() || config.cacheDir;
  const token = process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN;
  const result = await downloadEmbeddingModel({
    model,
    dtype,
    cacheDir,
    endpoint: values.endpoint || process.env.HF_ENDPOINT,
    token,
    force: values.force,
  });
  console.log(JSON.stringify({ ok: true, action: "embedding-download", ...result }, null, 2));
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ok: false,
      action: "embedding-download",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
