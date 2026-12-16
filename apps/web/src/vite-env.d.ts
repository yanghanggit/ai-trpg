/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 服务端地址；缺省时用 @ai-trpg/shared 的默认端口拼出 localhost。 */
  readonly VITE_API_BASE_URL?: string;
  /** Web dev server 端口；缺省时用 @ai-trpg/shared 的默认值。 */
  readonly VITE_DEV_PORT?: string;
  /** Web 登录用户名；缺省 developer。 */
  readonly VITE_PLAYER_USERNAME?: string;
  /** Web 登录口令；缺省用 @ai-trpg/shared 的开发期口令。 */
  readonly VITE_PLAYER_PASSWORD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
