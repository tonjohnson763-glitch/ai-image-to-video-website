import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
// HappyWan orders require verified accounts. Other video models remain demos.
import { NextRequest, NextResponse } from "next/server";
import { countTasksToday, createTask } from "@/lib/tasks";
import { validSpec } from "@/lib/bailian";
import { bindings, modelAdmissionReady, storage, unavailable } from "@/lib/paid-env";
import { storageQuotaOk } from "@/lib/storage";
import { frameMime } from "@/lib/frame";
import { demoIdentity, disabled } from "@/lib/ownership";
import { order } from "@/lib/paid";
import { ALL_VIDEO_MODELS } from "@/lib/models";
import { routeModel } from "@/lib/provider-router";
import { xpivotUnavailable } from "@/lib/xpivot";
import { evaModel, evaSpecOk, evaUnavailable, evaRequestModel, evaRequestSpecOk, evaRequestUnavailable, evaTokenModel, evaTokenSpecOk, evaTokenUnavailable, evaRequestUpstreamUnavailable, evaUpstreamUnavailable, evaVideoSpecVerified, evaVideoTestSpec, isEvaRequestModel, isEvaTokenModel } from "@/lib/eva";
import { saveModerationLog, saveTaskToDb } from "@/lib/db";
import { moderatePrompt, moderateUploadedImage } from "@/lib/moderation";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { validateReferences } from "@/lib/video-references";
import { firstLastFrameError } from "@/lib/first-last-frame";
import { internalModelCandidates, publicModelId } from "@/lib/public-model";

// 允许的图片上限 10MB；超过时 Next 会直接拒绝请求体。
export const maxDuration = 60;

const DAILY_SERVER_CAP = 200;

async function handlePOST(req: NextRequest) {
  try {
    if (countTasksToday() >= DAILY_SERVER_CAP) {
      return NextResponse.json({ error: "今日全站生成量已满，请明天再试" }, { status: 429 });
    }

    // 登录用户任务绑定 user_id 进云端历史；游客保持原样（每天 3 次浏览器限额）
    const user = await getCurrentUser(req).catch(() => null);
    if(!user && /(?:^|;\s*)i2v-session=/.test(req.headers.get('cookie')??''))return Response.json({error:'请重新登录'},{status:401});
    if(user)await touchActivity(user.id);
    const form = await req.formData();
    // The browser may have switched accounts in another tab mid-batch.
    if (form.has("expectedUserId") && form.get("expectedUserId") !== user?.id)
      return NextResponse.json({ error: "登录账号已更换，请重新确认" }, { status: 409 });
    const image = form.get("image");
    const lastImage = form.get("lastImage");
    const prompt = String(form.get("prompt") ?? "").trim();
    const negativePrompt = String(form.get("negativePrompt") ?? "").trim();
    const durationRaw = String(form.get("duration") ?? "5");
    const aspectRaw = String(form.get("aspect") ?? "9:16");
    const rawModelId = String(form.get("model") ?? "seedance-2.5");
    const modelDef = ALL_VIDEO_MODELS.find((m) => internalModelCandidates(rawModelId).includes(m.id));
    const modelId = modelDef?.id ?? rawModelId;
    if (!modelDef) return NextResponse.json({ error: "未知模型" }, { status: 400 });
    if (evaRequestUpstreamUnavailable(modelId) || evaUpstreamUnavailable(modelId))
      return NextResponse.json({ error: "该模型暂不可用，未扣积分", code: "MODEL_PAUSED" }, { status: 503 });

    const evaReq = isEvaRequestModel(modelId);
    const evaTok = isEvaTokenModel(modelId);
    const fixed = routeModel(modelId)?.resolution ?? (modelDef.provider === "eva" ? (evaTok ? (evaTokenModel(modelId) && "720P" in evaTokenModel(modelId)!.tokenRates ? "720P" : Object.keys(evaTokenModel(modelId)?.tokenRates ?? {})[0]) : evaReq ? (evaRequestModel(modelId) && "720P" in evaRequestModel(modelId)!.prices ? "720P" : Object.keys(evaRequestModel(modelId)?.prices ?? {})[0]) : (evaModel(modelId) && "720P" in evaModel(modelId)!.rates ? "720P" : Object.keys(evaModel(modelId)?.rates ?? {})[0])) : modelId === "happywan-720" ? "720P" : "480P");
    const resolution = String(form.get("resolution") ?? fixed);
    if (["model", "resolution", "duration", "mode"].some((key) => form.getAll(key).length > 1))
      return NextResponse.json({ error: "重复参数" }, { status: 400 });
    // Seedance 2.5: any whole second 4-30 + expanded aspects, per-request
    // price unchanged. Other paid models stay fixed 5s / 9:16 / 16:9.
    const flex25 = modelId.startsWith("xpivot-seedance25-");
    const durNum = Number(durationRaw);
    if (modelDef.provider === "eva" &&
      !(evaTok ? evaTokenSpecOk(modelId, resolution, durNum, aspectRaw)
               : evaReq ? evaRequestSpecOk(modelId, resolution, durNum, aspectRaw)
               : evaSpecOk(modelId, resolution, durNum, aspectRaw)))
      return NextResponse.json(
        { error: "该模型不支持所选分辨率/时长/画面比例" }, { status: 400 });
    if (
      (modelDef.provider === "wan" || modelDef.provider === "xpivot") &&
      (resolution !== fixed ||
        (flex25
          ? !(Number.isSafeInteger(durNum) && durNum >= 4 && durNum <= 30 && String(durNum) === durationRaw
              && modelDef.aspects.includes(aspectRaw))
          : (!validSpec(resolution, durNum) || durationRaw !== "5"
              || !["9:16", "16:9"].includes(aspectRaw))))
    )
      return NextResponse.json(
        { error: flex25 ? "Seedance 2.5 支持 4–30 秒整数时长与所列画面比例" : "该模型仅支持固定 5 秒、9:16 / 16:9" },
        { status: 400 });
    // Spec-level whitelist: verified exact spec, or a test-candidate
    // exact spec (D1 eva_test_limits row must also be enabled, claimed
    // atomically in the reserve trigger). Anything else 503 no charge.
    if (modelDef.provider === "eva" &&
      !evaVideoSpecVerified(modelId, resolution, durNum, aspectRaw) &&
      !evaVideoTestSpec(modelId, resolution, durNum, aspectRaw))
      return NextResponse.json({ error: "该模型/规格协议待核实，暂未开放真实生成，未扣积分", code: "MODEL_UNVERIFIED" }, { status: 503 });
    if (!prompt) {
      return NextResponse.json({ error: "请填写画面描述（提示词）" }, { status: 400 });
    }
    if (prompt.length > 5000) {
      return NextResponse.json({ error: "提示词不能超过 5000 字" }, { status: 400 });
    }
    if (negativePrompt.length > 200) {
      return NextResponse.json({ error: "负面提示词不能超过 200 字" }, { status: 400 });
    }
    const duration = flex25 || modelDef.provider === "eva" ? durNum : 5;
    const aspect = aspectRaw;
    if (!(image instanceof File) || image.size === 0) {
      return NextResponse.json({ error: "请先上传一张图片" }, { status: 400 });
    }
    const referenceIssue = await validateReferences(form, modelDef.provider === "eva"
      ? (evaTok ? evaTokenModel(modelId) : evaReq ? evaRequestModel(modelId) : evaModel(modelId))?.upstream : undefined, frameMime);
    if (referenceIssue) return NextResponse.json({ error: referenceIssue }, { status: 400 });
    // 真首尾帧：尾帧图仅支持模型可带（EVA 描述判定），单传尾帧
    // 除明示可独立尾帧的模型外拒绝；计费/幂等不变。
    const hasLast = lastImage instanceof File && lastImage.size > 0;
    if (form.has("lastImage") && !hasLast)
      return NextResponse.json({ error: "尾帧图片无效" }, { status: 400 });
    if (hasLast) {
      const upstream = modelDef.provider === "eva"
        ? (evaTok ? evaTokenModel(modelId)?.upstream : evaReq ? evaRequestModel(modelId)?.upstream : evaModel(modelId)?.upstream)
        : null;
      const flError = firstLastFrameError(upstream, true, true);
      if (flError) return NextResponse.json({ error: flError }, { status: 400 });
      const lastMod = await moderateUploadedImage(lastImage as File);
      if (!lastMod.ok)
        return NextResponse.json({ error: lastMod.error ?? "尾帧图片校验未通过" }, { status: 400 });
    }
    const lastSniffedMime = hasLast ? await frameMime(lastImage as File) : null;
    if (hasLast && (!lastSniffedMime || form.getAll("lastImage").length !== 1))
      return NextResponse.json(
        { error: "尾帧仅支持单张 JPG、PNG 或 WebP，尺寸 240–8000 像素，最大 10MB" },
        { status: 400 },
      );
    // 内容审核（演示模式同样生效）：命中直接拦截，不建任务、不扣费。
    const mod = moderatePrompt(prompt);
    if (mod.blocked) {
      await saveModerationLog(mod.category!, "video-generate", prompt);
      return NextResponse.json(
        {
          error: mod.message,
          code: "moderation_blocked",
          category: mod.category,
          categoryLabel: mod.categoryLabel,
        },
        { status: 400 },
      );
    }
    // 上传图片：基础校验（类型/大小）；内容识别未接入，见 moderation.ts 说明。
    const imgMod = await moderateUploadedImage(image);
    if (!imgMod.ok) {
      return NextResponse.json({ error: imgMod.error ?? "图片校验未通过" }, { status: 400 });
    }

    const sniffedMime = await frameMime(image);
    if (
      !sniffedMime ||
      form.has("image_url") ||
      form.has("img_url") ||
      form.has("media") ||
      form.getAll("image").length !== 1
    )
      return NextResponse.json(
        { error: "仅支持单张 JPG、PNG 或 WebP，尺寸 240–8000 像素，最大 10MB" },
        { status: 400 },
      );
    const intent = form.get("mode");
    if (intent !== null && !["demo", "real", "xpivot", "eva"].includes(String(intent)))
      return NextResponse.json({ error: "无效模式" }, { status: 400 });
    // XuanShu never falls back to demo/mock: while unconnected (or when a
    // demo is requested) it is explicitly unavailable, creates no task
    // and deducts no credits.
    if (modelDef.provider === "xpivot") {
      const code = xpivotUnavailable(modelId) ?? (intent === "demo" ? "MODEL_UNAVAILABLE" : null);
      if (code)
        return NextResponse.json(
          { code, error: "该模型暂不可生成，未扣积分" },
          { status: 503 },
        );
    }
    // EVA never falls back to demo: while closed it is explicitly
    // unavailable, creates no task and deducts no credits.
    if (modelDef.provider === "eva") {
      const code = (evaTok ? evaTokenUnavailable() : evaReq ? evaRequestUnavailable() : evaUnavailable()) ?? (intent === "demo" ? "MODEL_UNAVAILABLE" : null);
      if (code)
        return NextResponse.json(
          { code, error: "该模型暂不可生成，未扣积分" },
          { status: 503 });
    }
    // Frontend sends mode="eva" for connected EVA models (generateMode);
    // only reject it for non-EVA models, mirroring the xpivot check.
    if (intent === "eva" && modelDef.provider !== "eva")
      return NextResponse.json({ error: "无效模式" }, { status: 400 });
    if (intent === "xpivot" && modelDef.provider !== "xpivot")
      return NextResponse.json({ error: "无效模式" }, { status: 400 });
    if (intent === "real" && modelDef.provider !== "wan" && modelDef.provider !== "xpivot" && modelDef.provider !== "eva")
      return NextResponse.json({ code: "GENERATION_UNAVAILABLE" }, { status: 503 });
    const mode =
      modelDef.provider === "wan" && intent !== "demo"
        ? "bailian"
        : modelDef.provider === "xpivot" && intent !== "demo"
          ? "xpivot"
          : modelDef.provider === "eva" && intent !== "demo"
            ? "eva"
            : "mock";
    if (await disabled(user)) return NextResponse.json({ error: "账号已禁用" }, { status: 403 });
    if (mode === "bailian" || mode === "xpivot" || mode === "eva") {
      const gate = requireVerified(user);
      if (gate || !user)
        return NextResponse.json(
          { error: gate?.error, code: gate?.code },
          { status: gate?.status ?? 401 },
        );
      // Internal-test isolation: real orders default to allowlisted
      // verified users only; empty allowlist denies all real orders.
      // Public opening requires explicit PAID_ACCESS=public.
      if (!paidAccessAllowed(user))
        return NextResponse.json(
          { code: "INTERNAL_ONLY", error: "真实生成内部测试中，暂未开放，未扣积分" },
          { status: 403 },
        );
      const route = mode === "eva"
        ? { provider: "eva" as const, priceModel: modelId, resolution: resolution as never }
        : routeModel(modelId)!;
      const code =
        mode === "eva"
          ? (!bindings() ? "STORAGE_NOT_CONFIGURED" : null)
          : mode === "xpivot"
          ? (xpivotUnavailable(route.priceModel) ??
            (!bindings()
              ? "STORAGE_NOT_CONFIGURED"
              : !(await modelAdmissionReady(bindings()!.DB, route.provider, route.priceModel, route.resolution).catch(() => false))
                ? "GENERATION_UNAVAILABLE"
                : null))
          : await unavailable(route);
      if (code) return NextResponse.json({ code, error: "真实生成暂不可用，未扣积分" }, { status: 503 });
      // B2 free-tier guard: refuse new orders before freezing credits.
      if (!(await storageQuotaOk(storage())))
        return NextResponse.json({ code: "STORAGE_QUOTA", error: "存储额度已满，暂不可生成，未扣积分" }, { status: 503 });
      const key = req.headers.get("Idempotency-Key") ?? "";
      try {
        const job = await order(
          bindings()!,
          user.id,
          key,
          {
            imageBase64: Buffer.from(await image.arrayBuffer()).toString("base64"),
            imageMime: sniffedMime,
            ...(hasLast ? {
              lastImageBase64: Buffer.from(await (lastImage as File).arrayBuffer()).toString("base64"),
              lastImageMime: lastSniffedMime!,
            } : {}),
            prompt,
            negativePrompt,
            resolution,
            duration,
            aspect,
          },
          Number(form.get("expectedCredits")),
          { provider: route.provider, priceModel: route.priceModel },
        );
        return NextResponse.json({ id: job.id, status: job.state, mode: "real", credits: job.credits });
      } catch (e) {
        const errors: Record<string, [number, string]> = {
          concurrency: [429, "并发任务已满，请等待上一任务结束"],
          paused: [503, "模型暂停，等待核查"],
          invalid: [400, "缺少有效请求编号"],
          conflict: [409, "价格或请求已变更，请刷新确认"],
          budget: [429, "今日预算已用完"],
          balance: [402, "可用积分不足"],
          unverified: [503, "该模型/规格未开放或本轮测试次数已用完，未扣积分"],
        };
        const [status, error] = errors[e instanceof Error ? e.message : ""] ?? [503, "提交异常，请重试"];
        return NextResponse.json({ error }, { status });
      }
    }
    const task = createTask({
      prompt,
      duration,
      aspect,
      mode,
      imageName: image.name,
      model: modelDef.id,
    });
    const identity = await demoIdentity(req, user);
    task.userId = identity.id;
    if(await saveTaskToDb(task,task.userId,true)===false)return NextResponse.json({error:"无法保存任务，请重新登录"},{status:403});
    const response = NextResponse.json({ id: task.id, mode: mode === "mock" ? "mock" : "real", model: publicModelId(modelDef.id), status: task.status });
    if (identity.cookie) response.headers.append("Set-Cookie", identity.cookie);
    return response;
  } catch {
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
