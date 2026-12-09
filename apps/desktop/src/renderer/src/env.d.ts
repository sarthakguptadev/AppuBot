/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_APPUBOT_MOCK?: string;
  /** the web build (vite.web.config.ts): appu.bot/app in a browser */
  readonly VITE_APPUBOT_WEB?: string;
  /** the web build's version (What's new's newest) */
  readonly VITE_APPUBOT_VERSION?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
