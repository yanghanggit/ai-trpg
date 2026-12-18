import { loadEmbeddingServiceConfig } from "./config";
import { loadRootEnv } from "./env";
import { localProviderFromConfig } from "./local-provider";
import { createEmbeddingServer } from "./server";

loadRootEnv();
const config = loadEmbeddingServiceConfig();
const provider = localProviderFromConfig(config);
const server = createEmbeddingServer({ provider });

server.listen(config.port, config.host, () => {
  console.log(
    JSON.stringify({
      ok: true,
      action: "embedding-serve",
      host: config.host,
      port: config.port,
      model: provider.model,
      dtype: provider.dtype,
      rerankModel: provider.rerankModel,
      rerankDtype: provider.rerankDtype,
      pooling: config.pooling,
      dimensions: provider.dimensions,
    }),
  );
});

function shutdown(): void {
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
