import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { EmbeddingDtype } from "@ai-trpg/embedding/constants";
import { loadEmbeddingServiceConfig } from "../src/config";
import { downloadEmbeddingModel } from "../src/download-model";
import { loadRootEnv } from "../src/env";
import { assertLocalEmbeddingModel } from "../src/local-provider";

const DTYPES: readonly EmbeddingDtype[] = ["fp32", "fp16", "q8", "q4"];

function parseDtype(value: string, name: string): EmbeddingDtype {
  if (!DTYPES.includes(value as EmbeddingDtype)) {
    throw new Error(`${name} 必须是 ${DTYPES.join(" / ")}，当前为 ${value}`);
  }
  return value as EmbeddingDtype;
}

async function main(): Promise<void> {
  loadRootEnv();
  const { values } = parseArgs({
    options: {
      model: { type: "string" },
      dtype: { type: "string" },
      "rerank-model": { type: "string" },
      "rerank-dtype": { type: "string" },
      "cache-dir": { type: "string" },
      endpoint: { type: "string" },
      force: { type: "boolean" },
      check: { type: "boolean" },
    },
  });
  const config = loadEmbeddingServiceConfig();
  const model = values.model?.trim() || config.model;
  const dtype = values.dtype ? parseDtype(values.dtype, "--dtype") : config.dtype;
  const rerankModel = values["rerank-model"]?.trim() || config.rerankModel;
  const rerankDtype = values["rerank-dtype"]
    ? parseDtype(values["rerank-dtype"], "--rerank-dtype")
    : config.rerankDtype;
  const cacheDir = resolve(values["cache-dir"]?.trim() || config.cacheDir);
  const action = values.check ? "embedding-check" : "embedding-download";
  if (values.check) {
    assertLocalEmbeddingModel({ model, dtype, cacheDir });
    assertLocalEmbeddingModel({ model: rerankModel, dtype: rerankDtype, cacheDir });
    console.log(
      JSON.stringify(
        { ok: true, action, model, dtype, rerankModel, rerankDtype, cacheDir },
        null,
        2,
      ),
    );
    return;
  }
  const token = process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN;
  const common = {
    cacheDir,
    endpoint: values.endpoint || process.env.HF_ENDPOINT,
    token,
    force: values.force,
  };
  const embedding = await downloadEmbeddingModel({ ...common, model, dtype });
  const rerank = await downloadEmbeddingModel({
    ...common,
    model: rerankModel,
    dtype: rerankDtype,
  });
  console.log(
    JSON.stringify(
      {
        ok: true,
        action,
        model,
        dtype,
        rerankModel,
        rerankDtype,
        cacheDir,
        models: { embedding, rerank },
      },
      null,
      2,
    ),
  );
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
