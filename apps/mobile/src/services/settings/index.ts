/**
 * 设置领域 5 大核心服务统一出口：
 *   1. `settingsStorageService`（ISettingsStorageService）
 *   2. `hmiControllerService`（IHmiControllerService）
 *   3. `versionCheckService`（IVersionCheckService）
 *   4. `feedbackService`（IFeedbackService，直接收敛复用 `services/feedback/*`）
 *   5. `legalDocumentService`（ILegalDocumentService）
 */

import type {
  FeedbackDiagnostics,
  FeedbackDraft,
  FeedbackPayload,
  FeedbackSubmitResult,
} from '@liquid/types';
import { copyTextToClipboard } from '../../native/barNative';
import {
  buildShareableFeedbackMarkdown,
  collectSanitizedDiagnostics,
  createFeedbackTransport,
  offlineDraftFeedbackStore,
  probeFeedbackConnectivity,
} from '../feedback';

export { getAppVersionInfo } from './appVersion';

export {
  SettingsStorageService,
  settingsStorageService,
  type ISettingsStorageService,
} from './settingsStorage';

export {
  HmiControllerService,
  hmiControllerService,
  type IHmiControllerService,
} from './hmiController';

export {
  GITHUB_RELEASES_API_URL,
  GITHUB_RELEASES_PAGE_URL,
  VersionCheckService,
  versionCheckService,
  type CheckForUpdateOptions,
  type IVersionCheckService,
  type VersionCheckServiceOptions,
} from './versionCheck';

export {
  LegalDocumentService,
  legalDocumentService,
  PROJECT_LICENSE_URL,
  PROJECT_MIT_LICENSE_TEXT,
  PROJECT_REPOSITORY_URL,
  THIRD_PARTY_OPEN_SOURCE_NOTICES,
  type ILegalDocumentService,
} from './legalDocuments';

export interface IFeedbackService {
  collectDiagnostics(isOnline: boolean): FeedbackDiagnostics;
  probeConnectivity(timeoutMs?: number): Promise<boolean>;
  submit(payload: FeedbackPayload): Promise<FeedbackSubmitResult>;
  copyFeedbackMarkdown(payload: FeedbackPayload): Promise<{ copied: boolean; markdown: string }>;
  listDrafts(): Promise<FeedbackDraft[]>;
  saveDraft(payload: FeedbackPayload, existingId?: string): Promise<FeedbackDraft>;
  removeDraft(id: string): Promise<void>;
}

export const feedbackService: IFeedbackService = {
  collectDiagnostics(isOnline) {
    return collectSanitizedDiagnostics(isOnline);
  },
  probeConnectivity(timeoutMs) {
    return probeFeedbackConnectivity(undefined, timeoutMs);
  },
  submit(payload) {
    return createFeedbackTransport().submit(payload);
  },
  async copyFeedbackMarkdown(payload) {
    const markdown = buildShareableFeedbackMarkdown(payload);
    const copied = await copyTextToClipboard(markdown);
    return { copied, markdown };
  },
  listDrafts() {
    return offlineDraftFeedbackStore.listDrafts();
  },
  saveDraft(payload, existingId) {
    return offlineDraftFeedbackStore.saveDraft(payload, existingId);
  },
  removeDraft(id) {
    return offlineDraftFeedbackStore.removeDraft(id);
  },
};
