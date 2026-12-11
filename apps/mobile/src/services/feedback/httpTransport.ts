/**
 * 自建后端反馈接口适配器（当配置 `FEEDBACK_ENDPOINT` 环境变量时启用）。
 *
 * 不硬编码任何密钥；未来若接入自建收集服务，只需配置环境变量即可无缝切换，
 * 上层 UI 与草稿队列无需修改任何代码。
 */

import type {
  FeedbackPayload,
  FeedbackSubmitResult,
  FeedbackTransport,
} from '@liquid/types';
import { buildShareableFeedbackMarkdown } from './markdown';

export interface HttpTransportOptions {
  endpoint: string;
  timeoutMs?: number;
}

export class HttpEndpointFeedbackTransport implements FeedbackTransport {
  readonly id = 'custom-endpoint';

  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(options: HttpTransportOptions) {
    this.endpoint = options.endpoint.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 10000;
  }

  buildShareableMarkdown(payload: FeedbackPayload): string {
    return buildShareableFeedbackMarkdown(payload);
  }

  async submit(payload: FeedbackPayload): Promise<FeedbackSubmitResult> {
    const markdown = this.buildShareableMarkdown(payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          category: payload.category,
          title: payload.title.trim(),
          description: payload.description.trim(),
          includeDiagnostics: payload.includeDiagnostics,
          diagnostics: payload.includeDiagnostics ? payload.diagnostics : undefined,
          markdown,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        return {
          ok: false,
          channel: 'custom_endpoint',
          message: `反馈服务返回 HTTP ${res.status}，已为您保留内容，可存为草稿或复制报告。`,
          markdown,
        };
      }

      return {
        ok: true,
        channel: 'custom_endpoint',
        message: '反馈已成功提交至反馈服务，感谢您的贡献！',
        markdown,
      };
    } catch {
      return {
        ok: false,
        channel: 'custom_endpoint',
        message: '无法连接反馈服务，已为您保留内容，可存为草稿或复制报告。',
        markdown,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
