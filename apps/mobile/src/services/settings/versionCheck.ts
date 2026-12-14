/**
 * 程序版本检测服务（`IVersionCheckService` 实现）。
 *
 * 能力与安全边界：
 *   1. 动态读取当前版本号（`getAppVersionInfo()`）；
 *   2. 调用 GitHub Releases API（`GET /repos/CacotopiaR/liquid-engine/releases/latest`）进行 SemVer 2.0.0 比对；
 *   3. 支持 ETag（`If-None-Match`）与 30 分钟本地节流缓存（`liquid.version-check-cache.v1`），
 *      减少匿名 API 60 次/小时配额消耗；
 *   4. 离线、超时、403/429 限流、404 暂无发布版本或 JSON 异常均返回友好结构化结果，绝不抛未捕获异常；
 *   5. 跳转 Release 页强制校验 `https://github.com/CacotopiaR/liquid-engine/` 域名前缀白名单。
 */

import type {
  AppVersionInfo,
  KeyValueStorageAdapter,
  ResolvedLocale,
  VersionCheckCache,
  VersionCheckResult,
} from '@liquid/types';
import { compareSemVer, normalizeSemVer } from '@liquid/core';
import { VERSION_CHECK_CACHE_KEY } from '@liquid/state';
import {
  GITHUB_FEEDBACK_OWNER,
  GITHUB_FEEDBACK_REPO,
} from '../../config/feedbackConfig';
import { openExternalUrl } from '../../native/barNative';
import { getAppKeyValueStorage } from '../../storage/localStorage';
import { getAppVersionInfo } from './appVersion';

export const GITHUB_RELEASES_API_URL =
  `https://api.github.com/repos/${GITHUB_FEEDBACK_OWNER}/${GITHUB_FEEDBACK_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL =
  `https://github.com/${GITHUB_FEEDBACK_OWNER}/${GITHUB_FEEDBACK_REPO}/releases`;

const ALLOWED_RELEASE_URL_PREFIX =
  `https://github.com/${GITHUB_FEEDBACK_OWNER}/${GITHUB_FEEDBACK_REPO}/`;
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 6000;

export interface CheckForUpdateOptions {
  /** 强制忽略本地节流缓存（手动点击「重新检测」时传 true） */
  forceRefresh?: boolean;
  /** 网络请求超时毫秒数（默认 6000ms） */
  timeoutMs?: number;
  /** 返回提示语言，默认 'zh' */
  locale?: ResolvedLocale;
}

export interface IVersionCheckService {
  getCurrentVersionInfo(): AppVersionInfo;
  checkForUpdate(options?: CheckForUpdateOptions): Promise<VersionCheckResult>;
  getCachedCheckResult(locale?: ResolvedLocale): Promise<VersionCheckResult | null>;
  openReleasePage(url?: string | null): Promise<boolean>;
}

export interface VersionCheckServiceOptions {
  apiUrl?: string;
  cacheTtlMs?: number;
  getVersionInfo?: () => AppVersionInfo;
  getStorage?: () => Pick<KeyValueStorageAdapter, 'getItem' | 'setItem' | 'removeItem'>;
  fetchImpl?: typeof fetch;
  openUrl?: (url: string) => Promise<boolean>;
  now?: () => Date;
}

interface GitHubLatestReleaseResponse {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
}

function isAllowedReleaseUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.trim().startsWith(ALLOWED_RELEASE_URL_PREFIX)
  );
}

function normalizeCache(raw: unknown): VersionCheckCache | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.checkedAt !== 'string' || o.checkedAt.trim().length === 0) return null;
  return {
    etag: typeof o.etag === 'string' ? o.etag : null,
    checkedAt: o.checkedAt,
    latestVersion: typeof o.latestVersion === 'string' ? o.latestVersion : null,
    releaseName: typeof o.releaseName === 'string' ? o.releaseName : null,
    releaseNotes: typeof o.releaseNotes === 'string' ? o.releaseNotes : null,
    releaseUrl: isAllowedReleaseUrl(o.releaseUrl) ? o.releaseUrl.trim() : null,
    publishedAt: typeof o.publishedAt === 'string' ? o.publishedAt : null,
  };
}

function evaluateVersionComparison(
  currentVersion: string,
  cache: VersionCheckCache,
  fromCache: boolean,
  locale: ResolvedLocale = 'zh',
): VersionCheckResult {
  const isEn = locale === 'en';
  const latestVersion = cache.latestVersion;
  if (!latestVersion) {
    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion: null,
      releaseName: cache.releaseName,
      releaseNotes: cache.releaseNotes,
      releaseUrl: cache.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
      publishedAt: cache.publishedAt,
      checkedAt: cache.checkedAt,
      fromCache,
      message: isEn
        ? `You are up to date (v${currentVersion}). No newer release is published yet.`
        : `当前已是最新版本（v${currentVersion}），仓库暂未发布更高版本。`,
    };
  }

  const cmp = compareSemVer(currentVersion, latestVersion);
  if (cmp === -1) {
    return {
      status: 'update_available',
      currentVersion,
      latestVersion,
      releaseName: cache.releaseName,
      releaseNotes: cache.releaseNotes,
      releaseUrl: cache.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
      publishedAt: cache.publishedAt,
      checkedAt: cache.checkedAt,
      fromCache,
      message: isEn
        ? `New version v${latestVersion} available (current: v${currentVersion}). Download from GitHub Releases.`
        : `发现新版本 v${latestVersion}（当前 v${currentVersion}），可前往 GitHub Releases 获取安装包。`,
    };
  }

  if (cmp === 1) {
    return {
      status: 'ahead_of_release',
      currentVersion,
      latestVersion,
      releaseName: cache.releaseName,
      releaseNotes: cache.releaseNotes,
      releaseUrl: cache.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
      publishedAt: cache.publishedAt,
      checkedAt: cache.checkedAt,
      fromCache,
      message: isEn
        ? `Current build v${currentVersion} is ahead of latest public release v${latestVersion} (dev/preview build).`
        : `当前版本 v${currentVersion} 高于公开最新正式版 v${latestVersion}（研发/内测构建）。`,
    };
  }

  if (cmp === 0) {
    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion,
      releaseName: cache.releaseName,
      releaseNotes: cache.releaseNotes,
      releaseUrl: cache.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
      publishedAt: cache.publishedAt,
      checkedAt: cache.checkedAt,
      fromCache,
      message: isEn ? `Up to date on v${currentVersion}.` : `当前已是最新版本 v${currentVersion}。`,
    };
  }

  return {
    status: 'error',
    currentVersion,
    latestVersion,
    releaseName: cache.releaseName,
    releaseNotes: cache.releaseNotes,
    releaseUrl: cache.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
    publishedAt: cache.publishedAt,
    checkedAt: cache.checkedAt,
    fromCache,
    message: isEn
      ? `Unable to compare version format (current ${currentVersion} / remote ${latestVersion}).`
      : `版本格式无法比对（当前 ${currentVersion} / 远端 ${latestVersion}）。`,
  };
}

export class VersionCheckService implements IVersionCheckService {
  private readonly apiUrl: string;
  private readonly cacheTtlMs: number;
  private readonly getVersionInfo: () => AppVersionInfo;
  private readonly getStorage: () => Pick<
    KeyValueStorageAdapter,
    'getItem' | 'setItem' | 'removeItem'
  >;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly openUrl: (url: string) => Promise<boolean>;
  private readonly now: () => Date;

  constructor(options: VersionCheckServiceOptions = {}) {
    this.apiUrl = options.apiUrl ?? GITHUB_RELEASES_API_URL;
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
    this.getVersionInfo = options.getVersionInfo ?? getAppVersionInfo;
    this.getStorage = options.getStorage ?? getAppKeyValueStorage;
    this.fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
    this.openUrl = options.openUrl ?? openExternalUrl;
    this.now = options.now ?? (() => new Date());
  }

  getCurrentVersionInfo(): AppVersionInfo {
    return this.getVersionInfo();
  }

  private async readCache(): Promise<VersionCheckCache | null> {
    try {
      const raw = await this.getStorage().getItem(VERSION_CHECK_CACHE_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return normalizeCache(parsed);
    } catch {
      return null;
    }
  }

  private async writeCache(cache: VersionCheckCache): Promise<void> {
    try {
      await this.getStorage().setItem(VERSION_CHECK_CACHE_KEY, JSON.stringify(cache));
    } catch {
      // 缓存写失败不影响本次返回
    }
  }

  async getCachedCheckResult(locale: ResolvedLocale = 'zh'): Promise<VersionCheckResult | null> {
    const cache = await this.readCache();
    if (!cache) return null;
    const { version } = this.getVersionInfo();
    return evaluateVersionComparison(version, cache, true, locale);
  }

  async checkForUpdate(options: CheckForUpdateOptions = {}): Promise<VersionCheckResult> {
    const locale: ResolvedLocale = options.locale ?? 'zh';
    const isEn = locale === 'en';
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const { version: currentVersion } = this.getVersionInfo();
    const cached = await this.readCache();

    // 非强制刷新且本地缓存仍在有效期内：直接返回缓存，节省匿名 API 配额
    if (!options.forceRefresh && cached) {
      const ageMs = nowDate.getTime() - Date.parse(cached.checkedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < this.cacheTtlMs) {
        return evaluateVersionComparison(currentVersion, cached, true, locale);
      }
    }

    const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
    if (nav && typeof nav.onLine === 'boolean' && !nav.onLine) {
      return {
        status: 'offline',
        currentVersion,
        latestVersion: cached?.latestVersion ?? null,
        releaseName: cached?.releaseName ?? null,
        releaseNotes: cached?.releaseNotes ?? null,
        releaseUrl: cached?.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
        publishedAt: cached?.publishedAt ?? null,
        checkedAt: nowIso,
        fromCache: cached !== null,
        message: isEn
          ? 'You are offline and cannot reach GitHub Releases. Try again once connected.'
          : '当前处于离线模式，无法连接 GitHub Releases。联网后再检测更新。',
      };
    }

    if (!this.fetchImpl) {
      return {
        status: 'offline',
        currentVersion,
        latestVersion: cached?.latestVersion ?? null,
        releaseName: cached?.releaseName ?? null,
        releaseNotes: cached?.releaseNotes ?? null,
        releaseUrl: cached?.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
        publishedAt: cached?.publishedAt ?? null,
        checkedAt: nowIso,
        fromCache: cached !== null,
        message: isEn
          ? 'Network requests are unavailable in this runtime. Check GitHub Releases manually.'
          : '当前运行环境不支持网络请求，请手动前往 GitHub Releases 查看版本。',
      };
    }

    const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (cached?.etag) {
        headers['If-None-Match'] = cached.etag;
      }

      const response = await this.fetchImpl(this.apiUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      // 304 Not Modified：内容未变，续期 checkedAt 并零配额返回
      if (response.status === 304 && cached) {
        const refreshed: VersionCheckCache = {
          ...cached,
          checkedAt: nowIso,
        };
        await this.writeCache(refreshed);
        return evaluateVersionComparison(currentVersion, refreshed, true, locale);
      }

      if (response.status === 403 || response.status === 429) {
        return {
          status: 'rate_limited',
          currentVersion,
          latestVersion: cached?.latestVersion ?? null,
          releaseName: cached?.releaseName ?? null,
          releaseNotes: cached?.releaseNotes ?? null,
          releaseUrl: cached?.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
          publishedAt: cached?.publishedAt ?? null,
          checkedAt: nowIso,
          fromCache: cached !== null,
          message: isEn
            ? 'GitHub API anonymous rate limit reached. Try again later or open Releases directly.'
            : 'GitHub API 匿名请求配额已达上限，请稍后再试或直接打开 Releases 页面查看。',
        };
      }

      if (response.status === 404) {
        const emptyCache: VersionCheckCache = {
          etag: response.headers?.get?.('etag') ?? null,
          checkedAt: nowIso,
          latestVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: GITHUB_RELEASES_PAGE_URL,
          publishedAt: null,
        };
        await this.writeCache(emptyCache);
        return evaluateVersionComparison(currentVersion, emptyCache, false, locale);
      }

      if (!response.ok) {
        return {
          status: 'error',
          currentVersion,
          latestVersion: cached?.latestVersion ?? null,
          releaseName: cached?.releaseName ?? null,
          releaseNotes: cached?.releaseNotes ?? null,
          releaseUrl: cached?.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
          publishedAt: cached?.publishedAt ?? null,
          checkedAt: nowIso,
          fromCache: cached !== null,
          message: isEn
            ? `Version check returned HTTP ${response.status}. Please try again later.`
            : `版本检测服务返回状态码 ${response.status}，请稍后重试。`,
        };
      }

      const data = (await response.json()) as GitHubLatestReleaseResponse;
      const rawTag = typeof data?.tag_name === 'string' ? data.tag_name : '';
      const latestVersion = normalizeSemVer(rawTag);

      if (!latestVersion) {
        return {
          status: 'error',
          currentVersion,
          latestVersion: null,
          releaseName: typeof data?.name === 'string' ? data.name.trim() || null : null,
          releaseNotes: null,
          releaseUrl: isAllowedReleaseUrl(data?.html_url)
            ? data.html_url.trim()
            : GITHUB_RELEASES_PAGE_URL,
          publishedAt: typeof data?.published_at === 'string' ? data.published_at : null,
          checkedAt: nowIso,
          fromCache: false,
          message: isEn
            ? `Unsupported remote release tag format (${rawTag || 'empty'}).`
            : `远端 Release 标签格式不受支持（${rawTag || '空'}）。`,
        };
      }

      const nextCache: VersionCheckCache = {
        etag: response.headers?.get?.('etag') ?? null,
        checkedAt: nowIso,
        latestVersion,
        releaseName: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `v${latestVersion}`,
        releaseNotes:
          typeof data.body === 'string' && data.body.trim().length > 0
            ? data.body.trim().slice(0, 1200)
            : null,
        releaseUrl: isAllowedReleaseUrl(data.html_url)
          ? data.html_url.trim()
          : GITHUB_RELEASES_PAGE_URL,
        publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
      };
      await this.writeCache(nextCache);

      return evaluateVersionComparison(currentVersion, nextCache, false, locale);
    } catch {
      return {
        status: 'offline',
        currentVersion,
        latestVersion: cached?.latestVersion ?? null,
        releaseName: cached?.releaseName ?? null,
        releaseNotes: cached?.releaseNotes ?? null,
        releaseUrl: cached?.releaseUrl ?? GITHUB_RELEASES_PAGE_URL,
        publishedAt: cached?.publishedAt ?? null,
        checkedAt: nowIso,
        fromCache: cached !== null,
        message: isEn
          ? 'Network unavailable or timed out. Your offline workbench is unaffected — try again later.'
          : '网络不可用或请求超时，当前离线工作台不受影响，联网后再试。',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async openReleasePage(url?: string | null): Promise<boolean> {
    const target = isAllowedReleaseUrl(url) ? url.trim() : GITHUB_RELEASES_PAGE_URL;
    return this.openUrl(target);
  }
}

export const versionCheckService = new VersionCheckService();
