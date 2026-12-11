/**
 * GitHub Issue 预填链接适配器（默认零密钥传输层）。
 *
 * 特点：
 *   - 零 Token / 零 API Key：通过外部浏览器打开 `https://github.com/<owner>/<repo>/issues/new`
 *   - 自动带上 `template`、`labels`、`title`、`body` 查询参数
 *   - 二分安全截断超长 `body`，防止移动端浏览器因 URL 过长报 414 / 拉起失败
 */

import { Linking } from 'react-native';
import type {
  FeedbackPayload,
  FeedbackSubmitResult,
  FeedbackTransport,
} from '@liquid/types';
import {
  GITHUB_NEW_ISSUE_BASE_URL,
  MAX_GITHUB_ISSUE_URL_LENGTH,
} from '../../config/feedbackConfig';
import {
  buildShareableFeedbackMarkdown,
  FEEDBACK_CATEGORY_META,
  formatFeedbackIssueTitle,
} from './markdown';

export type ExternalUrlOpener = (url: string) => Promise<boolean>;

export interface GitHubIssueTransportOptions {
  baseUrl?: string;
  maxUrlLength?: number;
  openUrl?: ExternalUrlOpener;
}

export interface BuiltGitHubIssueUrl {
  url: string;
  truncated: boolean;
  fullMarkdown: string;
}

const URL_TRUNCATION_NOTICE =
  '\n\n---\n> ⚠️ 反馈正文已因 URL 长度限制自动截断，请在 Liquid Engine 中点击「复制报告内容」后粘贴完整 Markdown。\n';

async function defaultOpenExternalUrl(url: string): Promise<boolean> {
  if (
    typeof globalThis !== 'undefined' &&
    'window' in globalThis &&
    typeof (globalThis as { window?: { open?: (u: string, t: string, f: string) => unknown } }).window?.open === 'function'
  ) {
    try {
      const win = (globalThis as { window: { open: (u: string, t: string, f: string) => unknown } }).window;
      const opened = win.open(url, '_blank', 'noopener,noreferrer');
      if (opened) return true;
    } catch {
      // 回退到 RN Linking
    }
  }

  try {
    const canOpen = await Linking.canOpenURL(url);
    if (!canOpen) return false;
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * 避免在 UTF-16 代理对中间切片导致 URL 编码出现非法字符。
 */
function safeUtf16Slice(text: string, maxLen: number): string {
  if (maxLen <= 0) return '';
  if (maxLen >= text.length) return text;
  const code = text.charCodeAt(maxLen - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    return text.slice(0, maxLen - 1);
  }
  return text.slice(0, maxLen);
}

export class GitHubIssueFeedbackTransport implements FeedbackTransport {
  readonly id = 'github-issue';

  private readonly baseUrl: string;
  private readonly maxUrlLength: number;
  private readonly openUrl: ExternalUrlOpener;

  constructor(options: GitHubIssueTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? GITHUB_NEW_ISSUE_BASE_URL).replace(/\/+$/, '');
    this.maxUrlLength = Math.max(1024, options.maxUrlLength ?? MAX_GITHUB_ISSUE_URL_LENGTH);
    this.openUrl = options.openUrl ?? defaultOpenExternalUrl;
  }

  buildShareableMarkdown(payload: FeedbackPayload): string {
    return buildShareableFeedbackMarkdown(payload);
  }

  buildIssueUrl(payload: FeedbackPayload): BuiltGitHubIssueUrl {
    const meta = FEEDBACK_CATEGORY_META[payload.category];
    const title = formatFeedbackIssueTitle(payload.category, payload.title);
    const fullMarkdown = this.buildShareableMarkdown(payload);

    const basePrefix =
      `${this.baseUrl}?` +
      `template=${encodeURIComponent(meta.template)}` +
      `&labels=${encodeURIComponent(meta.labels)}` +
      `&title=${encodeURIComponent(title)}` +
      '&body=';

    const fullUrl = `${basePrefix}${encodeURIComponent(fullMarkdown)}`;
    if (fullUrl.length <= this.maxUrlLength) {
      return { url: fullUrl, truncated: false, fullMarkdown };
    }

    const availableEncodedChars = Math.max(0, this.maxUrlLength - basePrefix.length);
    const noticeEncoded = encodeURIComponent(URL_TRUNCATION_NOTICE);

    if (noticeEncoded.length >= availableEncodedChars) {
      // 极端短上限兜底：至少保证不超出 maxUrlLength
      return {
        url: `${basePrefix}${encodeURIComponent('反馈内容过长，请使用 App 内「复制报告内容」粘贴提交。').slice(0, availableEncodedChars)}`,
        truncated: true,
        fullMarkdown,
      };
    }

    let low = 0;
    let high = fullMarkdown.length;
    let best = '';

    while (low <= high) {
      const mid = (low + high) >> 1;
      const candidateBody = `${safeUtf16Slice(fullMarkdown, mid)}${URL_TRUNCATION_NOTICE}`;
      const encodedLen = encodeURIComponent(candidateBody).length;
      if (encodedLen <= availableEncodedChars) {
        best = candidateBody;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return {
      url: `${basePrefix}${encodeURIComponent(best || URL_TRUNCATION_NOTICE)}`,
      truncated: true,
      fullMarkdown,
    };
  }

  async submit(payload: FeedbackPayload): Promise<FeedbackSubmitResult> {
    const { url, truncated, fullMarkdown } = this.buildIssueUrl(payload);
    const opened = await this.openUrl(url);

    if (!opened) {
      return {
        ok: false,
        channel: 'github_issue',
        targetUrl: url,
        truncated,
        message: '未能拉起外部浏览器，请点击「复制报告内容」或「存为本地草稿」。',
        markdown: fullMarkdown,
      };
    }

    return {
      ok: true,
      channel: 'github_issue',
      targetUrl: url,
      truncated,
      message: truncated
        ? '已打开 GitHub Issue 页面（正文因 URL 长度限制已截断，可复制完整报告补充粘贴）。'
        : '已为您打开 GitHub Issue 预填页面，请在浏览器中确认提交。',
      markdown: fullMarkdown,
    };
  }
}
