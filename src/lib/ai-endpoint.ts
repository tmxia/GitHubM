

const CHAT_SUFFIX = '/chat/completions';
const MODELS_SUFFIX = '/models';

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

export function normalizeBaseEndpoint(endpoint?: string | null): string {
  const raw = (endpoint ?? '').trim();
  if (!raw) return '';

  let base = trimTrailingSlashes(raw);

  for (;;) {
    const lower = base.toLowerCase();
    if (lower.endsWith(CHAT_SUFFIX)) {
      base = trimTrailingSlashes(base.slice(0, -CHAT_SUFFIX.length));
      continue;
    }
    if (lower.endsWith(MODELS_SUFFIX)) {
      base = trimTrailingSlashes(base.slice(0, -MODELS_SUFFIX.length));
      continue;
    }
    return base;
  }
}

export function normalizeChatEndpoint(endpoint?: string | null): string {
  const base = normalizeBaseEndpoint(endpoint);
  return base ? `${base}${CHAT_SUFFIX}` : '';
}

export function normalizeModelsEndpoint(endpoint?: string | null): string {
  const base = normalizeBaseEndpoint(endpoint);
  return base ? `${base}${MODELS_SUFFIX}` : '';
}

/** 去掉首尾空白与重复的 Bearer 前缀，避免请求头出现 "Bearer Bearer xxx"。 */
export function normalizeApiKey(apiKey?: string | null): string {
  return (apiKey ?? '').trim().replace(/^Bearer(?:\s+|$)/i, '').trim();
}

/**
 * 发送 OpenAI 兼容的聊天补全请求。
 * 部分服务不接受 max_tokens（要求 max_completion_tokens），遇到 400 明确拒绝时自动降级重试一次。
 */
export async function postChatCompletion(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Response> {
  const post = (payload: Record<string, unknown>) => fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  const response = await post(body);
  if (response.status !== 400 || typeof body.max_tokens !== 'number' || signal.aborted) return response;

  const payload = await response.clone().json().catch(() => null) as {
    error?: { param?: string; code?: string; message?: string };
  } | null;
  const error = payload?.error;
  const rejected =
    (error?.param === 'max_tokens' && error.code === 'unsupported_parameter')
    || (typeof error?.message === 'string' && /\bmax_tokens\b/i.test(error.message)
      && /\bmax_completion_tokens\b/i.test(error.message) && /unsupported|not supported/i.test(error.message));
  if (!rejected || signal.aborted) return response;

  const { max_tokens, ...rest } = body;
  await response.body?.cancel().catch(() => {});
  return post({ ...rest, max_completion_tokens: max_tokens });
}
