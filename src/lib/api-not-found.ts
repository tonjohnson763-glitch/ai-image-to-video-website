// Unknown /api/* paths must answer JSON, not the HTML 404 page,
// so fetch callers can parse the error uniformly.
export const API_NOT_FOUND_STATUS = 404;

export function apiNotFoundBody() {
  return { ok: false, error: "接口不存在", code: "not_found" } as const;
}
