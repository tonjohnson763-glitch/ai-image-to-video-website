import { privateApi } from "@/lib/private-api";
import { owns } from "@/lib/ownership";
// GET /api/image/download/[id]?index=0：同域附件下载已生成图片。
// EVA 原图是跨域签名链接，浏览器会忽略 download 属性、只打开不保存；
// 这里校验登录与任务归属后由服务端代理白名单域名原图，
// 以 Content-Disposition: attachment 返回，历史记录可补下载。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getImageTask } from "@/lib/db";
import { fetchImageForDownload, imageDownloadFilename, sniffImage } from "@/lib/image-download";
import { storage } from "@/lib/paid-env";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const index = Number(req.nextUrl.searchParams.get("index") ?? "0");
  if (!Number.isSafeInteger(index) || index < 0 || index > 15)
    return NextResponse.json({ error: "图片不存在" }, { status: 404 });
  const task = await getImageTask(id);
  const user = await getCurrentUser(req).catch(() => null);
  // Real (paid) images: login + ownership. Demo placeholders keep the
  // anonymous browser-session ownership used by the status route.
  if (!task || (task.mode !== "mock" && !user) || !(await owns(req, user, task)))
    return NextResponse.json({ error: "图片不存在或无权下载" }, { status: user ? 404 : 401 });
  if (task.mode === "eva" && (task.status === "expired" ||
      Date.parse(task.createdAt) + 7 * 86400_000 <= Date.now()))
    return NextResponse.json({ error: "图片已超过7天保留期，已清理，无法下载" }, { status: 410 });
  const source = task.status === "succeeded" ? task.images[index] : undefined;
  if (!source) return NextResponse.json({ error: "图片不存在" }, { status: 404 });
  try {
    let image;
    if (source.startsWith("b2:")) {
      const obj = await storage()?.get(source.slice(3));
      if (!obj) throw Error("expired");
      const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
      const kind = sniffImage(bytes);
      if (!kind) throw Error("not_image");
      image = { bytes, ...kind };
    } else image = await fetchImageForDownload(source);
    return new Response(image.bytes as BodyInit, {
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.bytes.length),
        "Content-Disposition": `attachment; filename="${imageDownloadFilename(task.id, index, image.extension)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (e) {
    const reason = e instanceof Error ? e.message : "";
    if (reason === "expired")
      return NextResponse.json({ error: "原图链接已失效，无法补下载" }, { status: 410 });
    return NextResponse.json({ error: "图片下载失败，请稍后重试" }, { status: 502 });
  }
}

export const GET = privateApi(handleGET);
