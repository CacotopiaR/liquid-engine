/**
 * 用户反馈通道配置（零硬编码密钥，支持无缝切换自建后端）。
 *
 * 环境变量约定：
 *   - 优先读取 Expo 公开前缀变量 `EXPO_PUBLIC_FEEDBACK_ENDPOINT`
 *   - 兼容读取 Node / 构建脚本环境变量 `FEEDBACK_ENDPOINT`
 *   - 若均留空，则自动走默认的 GitHub Issue 预填链接适配器（免 Token、零密钥泄露）
 */

export const GITHUB_FEEDBACK_OWNER = 'CacotopiaR';
export const GITHUB_FEEDBACK_REPO = 'liquid-engine';
export const GITHUB_NEW_ISSUE_BASE_URL =
  `https://github.com/${GITHUB_FEEDBACK_OWNER}/${GITHUB_FEEDBACK_REPO}/issues/new`;

/**
 * 为避免移动端浏览器 / Android Intent URI 长度超限（HTTP 414 或无法拉起），
 * 对预填 URL 总长度做安全上限约束。
 */
export const MAX_GITHUB_ISSUE_URL_LENGTH = 7000;

/**
 * 默认预留的自建后端反馈接口位（通过环境变量注入）。
 */
function readEnvVar(name: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const val = proc?.env?.[name];
  return typeof val === 'string' ? val.trim() : '';
}

/**
 * 读取预留的 `FEEDBACK_ENDPOINT` 配置。
 * 留空或非 http(s) 地址时返回 `null`，由上层默认走 GitHub Issue 适配器。
 */
export function getFeedbackEndpoint(overrideEndpoint?: string): string | null {
  const candidate =
    overrideEndpoint?.trim() ||
    readEnvVar('EXPO_PUBLIC_FEEDBACK_ENDPOINT') ||
    readEnvVar('FEEDBACK_ENDPOINT');

  if (!candidate) return null;
  if (!/^https?:\/\/.+/i.test(candidate)) return null;
  return candidate.replace(/\/+$/, '');
}
