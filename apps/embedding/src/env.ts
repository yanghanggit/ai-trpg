import { fileURLToPath } from "node:url";
import { config } from "dotenv";

/** 仓库根目录的 `.env`；与 server / web 共用这一份。 */
export const ROOT_ENV_FILE = fileURLToPath(new URL("../../../.env", import.meta.url));

export function loadRootEnv(): void {
  config({ path: ROOT_ENV_FILE, quiet: true });
}
