// Provider-only short-lived capability for the first frame. Never return this URL to clients.
import { resources } from "@/lib/paid-env";
import { digest } from "@/lib/paid";
import { generationEnabled } from "@/lib/bailian";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { DB, VIDEOS } = resources();
  const token = new URL(req.url).searchParams.get("token");
  const missing = () => new Response(null, { status: 404 });
  if (!generationEnabled() || !DB || !VIDEOS || !token || token.length !== 72) return missing();
  const valid = await DB.prepare(
    `SELECT id FROM wan_jobs WHERE id=? AND asset_hash=? AND asset_expiry>unixepoch()
    AND state IN ('sending','polling')`,
  )
    .bind(id, await digest(token))
    .first();
  if (!valid) return missing();
  const file = await VIDEOS.get(id + ".json");
  if (!file) return missing();
  const { imageBase64, imageMime } = JSON.parse(await file.text());
  return new Response(Buffer.from(imageBase64, "base64"), {
    headers: {
      "Content-Type": imageMime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
