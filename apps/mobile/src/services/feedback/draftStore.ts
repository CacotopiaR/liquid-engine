/**
 * 离线本地反馈草稿箱（`liquid.feedback-drafts.v1`）。
 *
 * 物理隔离于配方库/原料库（`liquid.ingredients.v1` / `liquid.recipes.v1`）与
 * AI 配置（`liquid.ai-config.v1`），永不进入 `liquid-engine.transfer` 导出文件。
 */

import type {
  FeedbackCategory,
  FeedbackDiagnostics,
  FeedbackDraft,
  FeedbackPayload,
  FeedbackSubmitResult,
  FeedbackTransport,
} from '@liquid/types';
import type { KeyValueStorageAdapter } from '@liquid/state';
import { getAppKeyValueStorage } from '../../storage/localStorage';
import { buildShareableFeedbackMarkdown } from './markdown';

export const FEEDBACK_DRAFTS_STORAGE_KEY = 'liquid.feedback-drafts.v1';
const MAX_LOCAL_DRAFTS = 20;

export type DraftStorageAdapter = Pick<
  KeyValueStorageAdapter,
  'getItem' | 'setItem' | 'removeItem'
>;

/** 延迟解析当前注册的应用级 KV 适配器，确保底层从 AsyncStorage 切到 MMKV 时无须改动草稿箱 */
const DEFAULT_DRAFT_STORAGE: DraftStorageAdapter = {
  getItem: (key) => getAppKeyValueStorage().getItem(key),
  setItem: (key, value) => getAppKeyValueStorage().setItem(key, value),
  removeItem: (key) => getAppKeyValueStorage().removeItem(key),
};

function isFeedbackCategory(val: unknown): val is FeedbackCategory {
  return val === 'bug' || val === 'feature' || val === 'data';
}

function normalizeDiagnostics(raw: unknown): FeedbackDiagnostics | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.appVersion !== 'string' ||
    typeof o.schemaVersion !== 'string' ||
    typeof o.platform !== 'string' ||
    typeof o.userAgent !== 'string' ||
    typeof o.isOnline !== 'boolean' ||
    typeof o.timestamp !== 'string'
  ) {
    return undefined;
  }
  return {
    appVersion: o.appVersion,
    schemaVersion: o.schemaVersion,
    platform: o.platform,
    userAgent: o.userAgent,
    isOnline: o.isOnline,
    timestamp: o.timestamp,
  };
}

function normalizeDraft(raw: unknown): FeedbackDraft | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.id !== 'string' ||
    typeof o.createdAt !== 'string' ||
    typeof o.updatedAt !== 'string' ||
    typeof o.payload !== 'object' ||
    o.payload === null
  ) {
    return null;
  }

  const p = o.payload as Record<string, unknown>;
  if (
    !isFeedbackCategory(p.category) ||
    typeof p.title !== 'string' ||
    typeof p.description !== 'string' ||
    typeof p.includeDiagnostics !== 'boolean'
  ) {
    return null;
  }

  const diagnostics = normalizeDiagnostics(p.diagnostics);
  return {
    id: o.id,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    payload: {
      category: p.category,
      title: p.title,
      description: p.description,
      includeDiagnostics: p.includeDiagnostics,
      ...(diagnostics ? { diagnostics } : {}),
    },
  };
}

function createDraftId(): string {
  return `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export class OfflineDraftFeedbackStore {
  private readonly storage: DraftStorageAdapter;

  constructor(storage: DraftStorageAdapter = DEFAULT_DRAFT_STORAGE) {
    this.storage = storage;
  }

  buildShareableMarkdown(payload: FeedbackPayload): string {
    return buildShareableFeedbackMarkdown(payload);
  }

  async listDrafts(): Promise<FeedbackDraft[]> {
    try {
      const raw = await this.storage.getItem(FEEDBACK_DRAFTS_STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const normalized: FeedbackDraft[] = [];
      for (const item of parsed) {
        const draft = normalizeDraft(item);
        if (draft) normalized.push(draft);
      }
      return normalized.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  }

  async saveDraft(payload: FeedbackPayload, existingId?: string): Promise<FeedbackDraft> {
    const existing = await this.listDrafts();
    const now = new Date().toISOString();
    const sanitizedPayload: FeedbackPayload = {
      category: payload.category,
      title: payload.title.trim(),
      description: payload.description.trim(),
      includeDiagnostics: payload.includeDiagnostics,
      ...(payload.includeDiagnostics && payload.diagnostics
        ? { diagnostics: payload.diagnostics }
        : {}),
    };

    const prev = existingId ? existing.find((d) => d.id === existingId) : undefined;
    const nextDraft: FeedbackDraft = {
      id: prev?.id ?? createDraftId(),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      payload: sanitizedPayload,
    };

    const remaining = existing.filter((d) => d.id !== nextDraft.id);
    const nextList = [nextDraft, ...remaining].slice(0, MAX_LOCAL_DRAFTS);
    await this.storage.setItem(FEEDBACK_DRAFTS_STORAGE_KEY, JSON.stringify(nextList));
    return nextDraft;
  }

  async removeDraft(id: string): Promise<void> {
    const existing = await this.listDrafts();
    const nextList = existing.filter((d) => d.id !== id);
    if (nextList.length === 0) {
      await this.storage.removeItem(FEEDBACK_DRAFTS_STORAGE_KEY);
      return;
    }
    await this.storage.setItem(FEEDBACK_DRAFTS_STORAGE_KEY, JSON.stringify(nextList));
  }

  async clearDrafts(): Promise<void> {
    await this.storage.removeItem(FEEDBACK_DRAFTS_STORAGE_KEY);
  }

  /**
   * 联网后一键拉起提交已暂存的草稿。提交成功后自动清理该草稿；
   * 若提交失败（如用户取消或再次断网），草稿原样保留不丢失。
   */
  async submitDraft(id: string, transport: FeedbackTransport): Promise<FeedbackSubmitResult> {
    const existing = await this.listDrafts();
    const draft = existing.find((d) => d.id === id);
    if (!draft) {
      return {
        ok: false,
        channel: 'offline_draft',
        message: '未找到对应的本地草稿，可能已被移除。',
        markdown: '',
      };
    }

    const result = await transport.submit(draft.payload);
    if (result.ok) {
      await this.removeDraft(id);
    }
    return result;
  }
}

export const offlineDraftFeedbackStore = new OfflineDraftFeedbackStore();
