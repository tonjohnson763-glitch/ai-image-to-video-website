import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { OPS_IMPORT_RECORD, opsImportEnabled } from "@/lib/admin-ops";
import { guardOps, json, methodNotAllowed } from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

// Read-only preview of the first historical import; writes nothing.
async function handleGET(req: Request) {
  const guard = await guardOps(req, false);
  if (!guard.ok) return guard.response;
  const db = await getDb();
  let exists = false;
  if (db) {
    const row = await db.prepare("SELECT id FROM ops_todos WHERE code=?")
      .bind(OPS_IMPORT_RECORD.code).first().catch(() => null);
    exists = Boolean(row);
  }
  return json({
    ok: true, mode: guard.mode, importEnabled: opsImportEnabled(),
    exists, record: OPS_IMPORT_RECORD,
  });
}

export const GET = privateApi(handleGET);
export const DELETE = privateApi(async () => methodNotAllowed());
