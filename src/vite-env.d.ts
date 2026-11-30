interface ImportMetaEnv {
  readonly VITE_APP_VERSION?: string;
  readonly VITE_AI_ENABLED?: string;
  /** 自建附件 Worker 的 HTTPS 源，默认使用 GitHubM 托管服务。 */
  readonly VITE_ISSUE_ATTACHMENTS_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
