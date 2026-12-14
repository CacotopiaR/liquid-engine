/**
 * 反馈分类元数据与结构化 Markdown 组装器（单一真源）。
 *
 * 所有传输适配器（GitHub Issue / 自建后端 / 离线草稿 / 剪贴板复制）
 * 共用同一套格式化逻辑，确保输出口径一致。
 */

import type { FeedbackCategory, FeedbackPayload } from '@liquid/types';

export interface FeedbackCategoryMeta {
  id: FeedbackCategory;
  labelZh: string;
  labelEn: string;
  template: string;
  labels: string;
  titlePrefix: string;
  titlePlaceholder: string;
  titlePlaceholderEn: string;
  descriptionPlaceholder: string;
  descriptionPlaceholderEn: string;
}

export const FEEDBACK_CATEGORY_META: Readonly<Record<FeedbackCategory, FeedbackCategoryMeta>> = {
  bug: {
    id: 'bug',
    labelZh: 'Bug 反馈',
    labelEn: 'Bug Report',
    template: 'bug_report.yml',
    labels: 'bug,triage',
    titlePrefix: '[Bug]: ',
    titlePlaceholder: '例如：Pre-batch 切换融水模式后克重未刷新',
    titlePlaceholderEn: 'e.g. Pre-batch weights did not refresh after toggling water mode',
    descriptionPlaceholder:
      '请描述遇到的问题、复现步骤，以及是否处于离线/飞行模式…',
    descriptionPlaceholderEn:
      'Describe what happened, steps to reproduce, and whether you were offline or in airplane mode…',
  },
  feature: {
    id: 'feature',
    labelZh: '功能需求',
    labelEn: 'Feature Request',
    template: 'feature_request.yml',
    labels: 'enhancement',
    titlePrefix: '[Feature]: ',
    titlePlaceholder: '例如：自制 SOP 支持多段并行计时器',
    titlePlaceholderEn: 'e.g. Support multiple parallel timers in Homemade SOPs',
    descriptionPlaceholder:
      '请描述吧台实际痛点场景，以及期望的新功能或现代调酒工艺支持…',
    descriptionPlaceholderEn:
      'Describe your bar workflow pain point and the feature or modern craft technique you want…',
  },
  data: {
    id: 'data',
    labelZh: '数据纠错',
    labelEn: 'Data Submission',
    template: 'data_submission.yml',
    labels: 'data',
    titlePrefix: '[Data]: ',
    titlePlaceholder: '例如：补充或修正某种利口酒的 Brix / ABV 参数',
    titlePlaceholderEn: 'e.g. Add or correct Brix / ABV values for a liqueur',
    descriptionPlaceholder:
      '请填写原料/酒款中英文名、ABV/Brix/酸度 TA 参数及参考来源（瓶标/官网/折光仪）…',
    descriptionPlaceholderEn:
      'Include the ingredient name, ABV / Brix / TA specs, and source (bottle label, producer site, refractometer)…',
  },
};

export const FEEDBACK_CATEGORY_ORDER: readonly FeedbackCategory[] = ['bug', 'feature', 'data'];

/**
 * 规范化 Issue 标题：避免重复拼接前缀。
 */
export function formatFeedbackIssueTitle(category: FeedbackCategory, rawTitle: string): string {
  const meta = FEEDBACK_CATEGORY_META[category];
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return `${meta.titlePrefix}${meta.labelZh}`;
  }
  const upper = trimmed.toUpperCase();
  if (
    upper.startsWith('[BUG]:') ||
    upper.startsWith('[FEATURE]:') ||
    upper.startsWith('[DATA]:')
  ) {
    return trimmed;
  }
  return `${meta.titlePrefix}${trimmed}`;
}

/**
 * 将反馈载荷组装为结构化 Markdown 报告（可用于 GitHub Issue 正文或剪贴板兜底）。
 * 严禁包含任何业务配方/原料库/SOP 或 API Key。
 */
export function buildShareableFeedbackMarkdown(payload: FeedbackPayload): string {
  const meta = FEEDBACK_CATEGORY_META[payload.category];
  const issueTitle = formatFeedbackIssueTitle(payload.category, payload.title);
  const body = payload.description.trim() || '（未填写详细描述）';

  const sections: string[] = [
    `## ${meta.labelZh} / ${meta.labelEn}`,
    '',
    `**标题 / Title**: ${issueTitle}`,
    '',
    '### 详细说明 / Details',
    '',
    body,
  ];

  if (payload.includeDiagnostics && payload.diagnostics) {
    const d = payload.diagnostics;
    sections.push(
      '',
      '### 脱敏运行环境 / Sanitized Diagnostics',
      '',
      '| 字段 / Field | 值 / Value |',
      '| --- | --- |',
      `| App 版本 (appVersion) | \`${d.appVersion}\` |`,
      `| Schema 版本 (schemaVersion) | \`${d.schemaVersion}\` |`,
      `| 运行平台 (platform) | \`${d.platform}\` |`,
      `| 系统/UA (userAgent) | \`${d.userAgent}\` |`,
      `| 采集时网络 (isOnline) | \`${d.isOnline ? 'online' : 'offline'}\` |`,
      `| 时间戳 (timestamp) | \`${d.timestamp}\` |`,
      '',
      '> 注：以上仅包含脱敏基础环境信息，不包含任何个人配方、原料库存、SOP 或密钥。',
    );
  }

  return sections.join('\n');
}
