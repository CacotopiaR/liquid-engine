/**
 * 反馈服务统一出口。
 *
 * - 重导出 `@liquid/types` 中的反馈契约类型
 * - 根据 `FEEDBACK_ENDPOINT` 自动路由至自建后端适配器或默认 GitHub Issue 适配器
 * - 提供离线草稿存储单例 `offlineDraftFeedbackStore` 与脱敏诊断采集
 */

import type { FeedbackTransport } from '@liquid/types';
import { getFeedbackEndpoint } from '../../config/feedbackConfig';
import {
  GitHubIssueFeedbackTransport,
  type GitHubIssueTransportOptions,
} from './githubTransport';
import { HttpEndpointFeedbackTransport } from './httpTransport';

export type {
  FeedbackCategory,
  FeedbackChannel,
  FeedbackDiagnostics,
  FeedbackDraft,
  FeedbackPayload,
  FeedbackSubmitResult,
  FeedbackTransport,
} from '@liquid/types';

export {
  buildShareableFeedbackMarkdown,
  FEEDBACK_CATEGORY_META,
  FEEDBACK_CATEGORY_ORDER,
  formatFeedbackIssueTitle,
  type FeedbackCategoryMeta,
} from './markdown';

export {
  collectSanitizedDiagnostics,
  probeFeedbackConnectivity,
} from './diagnostics';

export {
  GitHubIssueFeedbackTransport,
  type BuiltGitHubIssueUrl,
  type ExternalUrlOpener,
  type GitHubIssueTransportOptions,
} from './githubTransport';

export {
  HttpEndpointFeedbackTransport,
  type HttpTransportOptions,
} from './httpTransport';

export {
  FEEDBACK_DRAFTS_STORAGE_KEY,
  OfflineDraftFeedbackStore,
  offlineDraftFeedbackStore,
  type DraftStorageAdapter,
} from './draftStore';

export function createFeedbackTransport(
  options?: GitHubIssueTransportOptions & { endpointOverride?: string },
): FeedbackTransport {
  const endpoint = getFeedbackEndpoint(options?.endpointOverride);
  if (endpoint) {
    return new HttpEndpointFeedbackTransport({ endpoint });
  }
  return new GitHubIssueFeedbackTransport(options);
}
