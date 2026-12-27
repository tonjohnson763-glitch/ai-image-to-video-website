// Unified model routing: public model ID -> provider, fixed spec, pricing.
// No automatic supplier switching: a failed provider pauses only itself.
import { XPIVOT_MODELS } from "./xpivot";

export interface ModelRoute {
  modelId: string;
  provider: "happywan" | "xpivot";
  priceModel: string;
  resolution: "480P" | "720P" | "1080P" | "2K" | "4K";
  duration: 5;
  credits: number;
}
export const MODEL_ROUTES: Record<string, ModelRoute> = {
  happywan480: {
    modelId: "happywan480", provider: "happywan", priceModel: "happywan",
    resolution: "480P", duration: 5, credits: 75,
  },
  "happywan-720": {
    modelId: "happywan-720", provider: "happywan", priceModel: "happywan",
    resolution: "720P", duration: 5, credits: 150,
  },
  ...Object.fromEntries(Object.values(XPIVOT_MODELS).map((m) => [m.modelId, {
    modelId: m.modelId, provider: "xpivot" as const,
    priceModel: m.priceModel, resolution: m.resolution as ModelRoute["resolution"], duration: 5 as const,
    credits: m.credits,
  }])),
};
export function routeModel(modelId: string): ModelRoute | null {
  return MODEL_ROUTES[modelId] ?? null;
}
