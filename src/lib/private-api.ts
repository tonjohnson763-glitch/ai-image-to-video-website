export const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
};

export function applyPrivateHeaders(response: Response) {
  for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value);
  if (/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    response.headers.set("Cache-Control", "private, no-store, no-transform");
    response.headers.set("X-Accel-Buffering", "no");
  }
}

// Set at the Next route boundary, including errors, before either Worker entrypoint.
export function privateApi<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    // Do not include request URLs, cookies or provider errors in diagnostics.
    const response = await handler(...args).catch(() =>
      Response.json({ error: "服务暂不可用" }, { status: 503 }),
    );
    applyPrivateHeaders(response);
    return response;
  };
}
