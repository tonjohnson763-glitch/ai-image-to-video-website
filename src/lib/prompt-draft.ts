// 视频页提示词草稿：按账号存 localStorage，刷新/切页后恢复。
// 生成成功不清草稿，只有用户点「清空提示词」或删空文本才清。
import type { SaveResult } from "./browser-compat.ts";
import { userStorageKey } from "./user-storage.ts";

export const VIDEO_PROMPT_DRAFT_KEY = "i2v-video-prompt-draft";
export const VIDEO_PROMPT_DRAFT_MAX = 5000;

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): SaveResult | void;
  removeItem(key: string): SaveResult | void;
}

export function videoPromptDraftKey(userId: string | null | undefined): string {
  return userStorageKey(VIDEO_PROMPT_DRAFT_KEY, userId);
}

export function readVideoPromptDraft(
  storage: DraftStorage,
  userId: string | null | undefined,
): string {
  try {
    return (storage.getItem(videoPromptDraftKey(userId)) ?? "").slice(
      0,
      VIDEO_PROMPT_DRAFT_MAX,
    );
  } catch {
    return "";
  }
}

/** 保存草稿；空文本等于清草稿，避免恢复出空白覆盖。 */
export function writeVideoPromptDraft(
  storage: DraftStorage,
  userId: string | null | undefined,
  text: string,
): SaveResult {
  if (!text) return clearVideoPromptDraft(storage, userId);
  try {
    return storage.setItem(videoPromptDraftKey(userId), text.slice(0, VIDEO_PROMPT_DRAFT_MAX)) ?? "persistent";
  } catch {
    return "failed";
  }
}

export function clearVideoPromptDraft(
  storage: DraftStorage,
  userId: string | null | undefined,
): SaveResult {
  try {
    return storage.removeItem(videoPromptDraftKey(userId)) ?? "persistent";
  } catch {
    return "failed";
  }
}
