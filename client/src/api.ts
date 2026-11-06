export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Every resource path in this client is written relative to the API root
 * (`/expenses`, `/auth/users`, ...). Prefixing happens here so a path can never
 * accidentally resolve against the SPA's static routes (which would return
 * index.html instead of JSON).
 */
function apiUrl(path: string): string {
  if (path.startsWith('/api/')) return path;
  return `/api${path.startsWith('/') ? path : `/${path}`}`;
}

async function request<T>(
  rawPath: string,
  options: RequestInit = {}
): Promise<{ data: T; meta?: PageMeta }> {
  const path = apiUrl(rawPath);
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const res = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  const text = await res.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const body = payload as { error?: { message?: string; code?: string; details?: unknown } } | null;
    const message = body?.error?.message ?? `Request failed with status ${res.status}`;
    const code = body?.error?.code ?? 'error';
    if (res.status === 401) window.dispatchEvent(new CustomEvent('app:unauthorized'));
    throw new ApiError(res.status, message, code, body?.error?.details);
  }
  // A 2xx response that is not the expected JSON envelope means the client
  // called the wrong URL (e.g. the SPA fallback page). Fail loudly instead of
  // handing `undefined` to the caller.
  if (payload === null && text.trim() !== '') {
    throw new ApiError(res.status, 'Server returned a non-JSON response for ' + path, 'invalid_response');
  }
  const body = payload as { data?: T; meta?: PageMeta } | null;
  if (body?.data === undefined) {
    throw new ApiError(res.status, 'Response is missing the data envelope for ' + path, 'invalid_response');
  }
  return { data: body.data as T, meta: body.meta };
}

export const api = {
  async get<T>(path: string): Promise<T> {
    return (await request<T>(path)).data;
  },
  async list<T>(path: string): Promise<{ data: T[]; meta: PageMeta }> {
    const result = await request<T[]>(path);
    return {
      data: result.data ?? [],
      meta: result.meta ?? { page: 1, pageSize: 20, total: (result.data ?? []).length, totalPages: 1 }
    };
  },
  async post<T>(path: string, body?: unknown): Promise<T> {
    return (await request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })).data;
  },
  async patch<T>(path: string, body: unknown): Promise<T> {
    return (await request<T>(path, { method: 'PATCH', body: JSON.stringify(body) })).data;
  },
  async delete<T>(path: string): Promise<T> {
    return (await request<T>(path, { method: 'DELETE' })).data;
  }
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}
