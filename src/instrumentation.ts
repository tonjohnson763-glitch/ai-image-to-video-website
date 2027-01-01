import type { Instrumentation } from "next";
import { buildServerErrorLog } from "@/lib/server-error-log";

// Server errors previously vanished into framework defaults. Emit one
// structured, sanitized line per failed request so Docker/Cloudflare
// logs can be searched by digest without leaking user data.
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  try {
    const digest =
      error && typeof error === "object" && "digest" in error
        ? (error as { digest?: unknown }).digest
        : undefined;
    console.error(
      JSON.stringify(
        buildServerErrorLog({
          digest,
          method: request.method,
          path: request.path,
          routePath: context.routePath,
          routeType: context.routeType,
          routerKind: context.routerKind,
          renderSource: context.renderSource,
          revalidateReason: context.revalidateReason,
        }),
      ),
    );
  } catch {
    // Logging must never break request handling.
  }
};
