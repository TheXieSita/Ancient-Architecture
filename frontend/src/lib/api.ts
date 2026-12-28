/** 统一的 JSON 请求：后端以 {detail} 返回可读的中文错误。 */
export async function jsonRequest<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  const reply = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await reply.json();
  } catch {
    if (!reply.ok) throw new Error(reply.status === 405 ? 'Method Not Allowed' : `服务返回 HTTP ${reply.status}，请检查后端是否为最新版本。`);
    throw new Error('服务返回的内容无法解析，请重试。');
  }
  if (!reply.ok) throw new Error(body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string' ? body.detail : '请求未通过校验，请检查输入后重试。');
  return body as T;
}

export function postJson<T = unknown>(url: string, body: unknown = {}, init: RequestInit = {}) {
  return jsonRequest<T>(url, {
    ...init,
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...(init.headers || {})},
    body: JSON.stringify(body),
  });
}

export function putJson<T = unknown>(url: string, body: unknown, init: RequestInit = {}) {
  return jsonRequest<T>(url, {
    ...init,
    method: 'PUT',
    headers: {'Content-Type': 'application/json', ...(init.headers || {})},
    body: JSON.stringify(body),
  });
}

/** 上传原始文件字节（照片、截图）。 */
export function putFile<T = unknown>(url: string, file: Blob, mime: string, signal?: AbortSignal) {
  return jsonRequest<T>(url, {method: 'PUT', headers: {'Content-Type': mime}, body: file, signal});
}

export const errorText = (e: unknown, fallback = '请求失败，请重试。') =>
  e instanceof Error ? e.message : fallback;
