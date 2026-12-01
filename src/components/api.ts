export class ApiError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.message ?? body.error ?? "Request failed")); }
}

/** JSON helper. Cookies carry the visitor capability; mutations go same-origin. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown; form?: FormData }): Promise<T> {
  const r = await fetch(path, {
    method: init?.method ?? "GET", cache: "no-store",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    body: init?.form ?? (init?.body ? JSON.stringify(init.body) : undefined),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data);
  return data as T;
}
