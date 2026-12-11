/**
 * 用户反馈（Bug / 功能需求 / 数据纠错）共享接口契约。
 *
 * 隐私与安全边界：
 *   - `FeedbackDiagnostics` 仅允许携带脱敏基础环境信息，
 *     严禁读取或包含用户私有配方、原料库、SOP 工艺或 API Key。
 *   - 传输层通过 `FeedbackTransport` 抽象，支持 GitHub Issue 预填 URL（默认零密钥方案）
 *     与自建后端接口（`FEEDBACK_ENDPOINT`）无缝切换。
 */

export type FeedbackCategory = 'bug' | 'feature' | 'data';

/**
 * 脱敏基础运行环境诊断信息（不含任何个人身份或业务库数据）。
 */
export interface FeedbackDiagnostics {
  /** App 版本号，如 "0.2.9" */
  appVersion: string;
  /** 本地存储 / 导入导出 Schema 版本，如 "v1" */
  schemaVersion: string;
  /** 运行平台，如 "android" / "ios" / "web" */
  platform: string;
  /** 脱敏后的系统版本或 User-Agent */
  userAgent: string;
  /** 采集时网络连通状态 */
  isOnline: boolean;
  /** ISO-8601 采集时间戳 */
  timestamp: string;
}

/**
 * 用户提交的反馈载荷。
 */
export interface FeedbackPayload {
  category: FeedbackCategory;
  title: string;
  description: string;
  /** 是否附带脱敏环境诊断信息（UI 默认开启） */
  includeDiagnostics: boolean;
  /** 当 `includeDiagnostics` 为 true 时附带的脱敏诊断信息 */
  diagnostics?: FeedbackDiagnostics;
}

export type FeedbackChannel = 'github_issue' | 'custom_endpoint' | 'offline_draft';

/**
 * 反馈提交回执。
 */
export interface FeedbackSubmitResult {
  ok: boolean;
  channel: FeedbackChannel;
  /** 生成的外部跳转 URL（如 GitHub Issue 预填链接） */
  targetUrl?: string;
  /** 因 URL 长度上限对 body 进行安全截断时为 true */
  truncated?: boolean;
  /** 面向吧台用户的结果或失败提示 */
  message: string;
  /** 完整的结构化 Markdown 文本（用于剪贴板兜底复制） */
  markdown: string;
}

/**
 * 可扩展反馈传输抽象接口。
 */
export interface FeedbackTransport {
  readonly id: string;
  submit(payload: FeedbackPayload): Promise<FeedbackSubmitResult>;
  buildShareableMarkdown(payload: FeedbackPayload): string;
}

/**
 * 离线暂存的本地反馈草稿实体。
 */
export interface FeedbackDraft {
  id: string;
  payload: FeedbackPayload;
  createdAt: string;
  updatedAt: string;
}
