export const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
};

// Set at the Next route boundary, including errors, before either Worker entrypoint.
export function privateApi<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    // Do not include request URLs, cookies or provider errors in diagnostics.
    const response = await handler(...args).catch(() =>
      Response.json({ error: "服务暂不可用" }, { status: 503 }),
    );
    for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value);
    return response;
  };
}
