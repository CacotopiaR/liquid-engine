/**
 * AI 与在线识酒配置存储 —— 独立于配方库/原料库的本地私有存储（T3-3 全参数配置化升级）。
 *
 * 安全不变量（严格执行）：
 *   1. 非敏感配置（preset / baseUrl / model / enablePublicFallback / timeoutMs / temperature /
 *      maxTokens / visionDetail / supportsVision / extraPromptHint）存储在独立键
 *      `liquid.ai-config.v1`，与 `liquid.ingredients.v1` / `liquid.recipes.v1` 物理隔离，
 *      且落盘 JSON **绝不包含 `apiKey` 字段**。
 *   2. `apiKey` 独立交由 `secretStorage`（原生端走 `expo-secure-store` 系统级加密，
 *      Web / 测试环境降级为仅进程内存态，严禁回退 `localStorage` 或明文 `AsyncStorage`）。
 *   3. `apiKey` **绝不硬编码**、**绝不打印日志**、**绝不进入 Zustand 业务库状态**、
 *      **绝不随 `liquid-engine.transfer` 导出分享**。
 *   4. 旧版 `liquid.ai-config.v1` 中若残留明文 `apiKey`，`loadAiConfig()` 执行无损幂等热迁移：
 *      先写入 `secretStorage` 并读回校验一致后，才清除旧 AsyncStorage 中的 `apiKey` 字段；
 *      若 `SecureStore` 写入失败则保留旧记录不删，避免用户丢 Key。
 */

import type { ResolvedLocale } from '@liquid/types';
import type { KeyValueStorageAdapter } from '@liquid/state';
import { legacyAsyncStorageAdapter } from './LegacyAsyncStorageAdapter';
import { getAppKeyValueStorage } from './localStorage';
import { deleteApiKey, getApiKey, setApiKey } from './secretStorage';

export const AI_CONFIG_STORAGE_KEY = 'liquid.ai-config.v1';

export type AiProviderPreset =
  | 'zhipu'
  | 'qwen'
  | 'gemini'
  | 'openai'
  | 'deepseek'
  | 'openrouter'
  | 'ollama'
  | 'custom'
  | 'free_only';

export type AiVisionDetail = 'auto' | 'low' | 'high';

export interface AiPresetMeta {
  id: AiProviderPreset;
  label: string;
  shortLabel: string;
  shortLabelEn: string;
  baseUrl: string;
  defaultModel: string;
  /** 是否默认支持多模态图片输入（直接拍照识酒标） */
  supportsVision: boolean;
  /** 是否需要填写 API Key（本地 Ollama 与免费公开库无需强制 Key） */
  requiresApiKey: boolean;
  hint: string;
  hintEn: string;
}

export interface AiConfig {
  preset: AiProviderPreset;
  baseUrl: string;
  /** 仅驻留内存态与 `secretStorage`（原生 SecureStore / Web 内存兜底），绝不写入 AsyncStorage 或导出包 */
  apiKey: string;
  model: string;
  /** 无 Key 或大模型失败时，是否启用 Open Food Facts + Wikipedia 免费公开库检索兜底 */
  enablePublicFallback: boolean;
  /** 请求超时时间（毫秒，允许范围 5000–120000，默认 25000） */
  timeoutMs: number;
  /** 采样温度（0–1，默认 0.2，越低 JSON 结构越稳定） */
  temperature: number;
  /** 最大输出 Token（256–4096，默认 900） */
  maxTokens: number;
  /** 图片识标清晰度档位（auto / low / high，默认 auto） */
  visionDetail: AiVisionDetail;
  /** 当前模型是否允许传图识标（默认跟随 preset，可由用户按需覆盖） */
  supportsVision: boolean;
  /** 调酒师自定义提示词补充（限 300 字符，如“优先中国大陆常见译名”） */
  extraPromptHint: string;
}

/** 写入 KV `liquid.ai-config.v1` 的持久化形态（显式剥离 `apiKey`） */
export type PersistedAiConfig = Omit<AiConfig, 'apiKey'>;

export interface AiBaseUrlValidation {
  valid: boolean;
  normalizedUrl: string;
  isLocalNetwork: boolean;
  insecureHttp: boolean;
  error: string | null;
  warning: string | null;
}

export const AI_TIMEOUT_MIN_MS = 5_000;
export const AI_TIMEOUT_MAX_MS = 120_000;
export const AI_DEFAULT_TIMEOUT_MS = 25_000;
export const AI_DEFAULT_TEMPERATURE = 0.2;
export const AI_DEFAULT_MAX_TOKENS = 900;
export const AI_MIN_MAX_TOKENS = 256;
export const AI_MAX_MAX_TOKENS = 4096;
export const AI_EXTRA_PROMPT_MAX_LEN = 300;

export const AI_PRESETS: Readonly<Record<AiProviderPreset, AiPresetMeta>> = {
  zhipu: {
    id: 'zhipu',
    label: '智谱 GLM（推荐 · 支持拍照识图）',
    shortLabel: '智谱 GLM',
    shortLabelEn: 'Zhipu GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4v-flash',
    supportsVision: true,
    requiresApiKey: true,
    hint: 'glm-4v-flash 支持直接拍照识别酒标，自动提取品牌、ABV 并推算糖酸度与风味分子。',
    hintEn: 'glm-4v-flash reads bottle labels from photos and estimates ABV, sugar, acid, and aroma notes.',
  },
  qwen: {
    id: 'qwen',
    label: '通义千问 Qwen（百炼 · 支持拍照识图）',
    shortLabel: '通义千问',
    shortLabelEn: 'Qwen VL',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-vl-plus',
    supportsVision: true,
    requiresApiKey: true,
    hint: '阿里云百炼 OpenAI 兼容接口，支持中英文酒标拍照识别与风味补全。',
    hintEn: 'Alibaba DashScope OpenAI-compatible vision API for bilingual bottle recognition.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini（支持拍照识图）',
    shortLabel: 'Gemini',
    shortLabelEn: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    supportsVision: true,
    requiresApiKey: true,
    hint: 'Google Gemini OpenAI 兼容接口，具备高速多模态酒标识别与风味化学解构能力。',
    hintEn: 'Google Gemini OpenAI-compatible endpoint for fast multimodal bottle label & flavor analysis.',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI（GPT-4o mini · 支持拍照识图）',
    shortLabel: 'OpenAI',
    shortLabelEn: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    supportsVision: true,
    requiresApiKey: true,
    hint: '支持多模态酒标图片识别与鸡尾酒风味分子映射。',
    hintEn: 'Supports multimodal bottle label recognition and cocktail aroma mapping.',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek（默认文本检索补全）',
    shortLabel: 'DeepSeek',
    shortLabelEn: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    supportsVision: false,
    requiresApiKey: true,
    hint: '默认纯文本模型（输入酒名/条码联网推断度数、糖酸与风味）；若更换多模态模型可在高级设置开启识图。',
    hintEn: 'Text-only by default (infers specs from bottle name/barcode); enable Vision in Advanced if using a multimodal model.',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter 聚合网关（支持多模型）',
    shortLabel: 'OpenRouter',
    shortLabelEn: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    supportsVision: true,
    requiresApiKey: true,
    hint: '统一网关可按需切换任意多模态或文本模型（如 google/gemini-2.5-flash、openai/gpt-4o-mini）。',
    hintEn: 'Unified gateway supporting multimodal and text models (e.g. google/gemini-2.5-flash, openai/gpt-4o-mini).',
  },
  ollama: {
    id: 'ollama',
    label: '本地 Ollama / 局域网模型（免 Key）',
    shortLabel: '本地 Ollama',
    shortLabelEn: 'Local Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5vl:7b',
    supportsVision: true,
    requiresApiKey: false,
    hint: '连接吧台局域网或本机 Ollama / LM Studio 的 OpenAI 兼容端口，无需外网与 API Key。',
    hintEn: 'Connect to local or LAN Ollama / LM Studio OpenAI-compatible server without internet or API key.',
  },
  custom: {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    shortLabel: '自定义接口',
    shortLabelEn: 'Custom API',
    baseUrl: '',
    defaultModel: '',
    supportsVision: true,
    requiresApiKey: true,
    hint: '可填写任意兼容 /chat/completions 的网关 Base URL、模型名称、超时与识图开关。',
    hintEn: 'Enter any OpenAI-compatible /chat/completions base URL, model name, timeout, and vision toggle.',
  },
  free_only: {
    id: 'free_only',
    label: '仅免费公开库（免 Key · 条码/酒名检索）',
    shortLabel: '免费公开库',
    shortLabelEn: 'Public DB Only',
    baseUrl: '',
    defaultModel: '',
    supportsVision: false,
    requiresApiKey: false,
    hint: '无需配置 API Key，直接查询 Open Food Facts 与维基百科公开词条并匹配本地风味词典。',
    hintEn: 'No API key needed. Queries Open Food Facts & Wikipedia and matches the local flavor lexicon.',
  },
};

export const AI_PRESET_LIST: readonly AiPresetMeta[] = [
  AI_PRESETS.zhipu,
  AI_PRESETS.qwen,
  AI_PRESETS.gemini,
  AI_PRESETS.openai,
  AI_PRESETS.deepseek,
  AI_PRESETS.openrouter,
  AI_PRESETS.ollama,
  AI_PRESETS.custom,
  AI_PRESETS.free_only,
];

export const DEFAULT_AI_CONFIG: Readonly<AiConfig> = {
  preset: 'zhipu',
  baseUrl: AI_PRESETS.zhipu.baseUrl,
  apiKey: '',
  model: AI_PRESETS.zhipu.defaultModel,
  enablePublicFallback: true,
  timeoutMs: AI_DEFAULT_TIMEOUT_MS,
  temperature: AI_DEFAULT_TEMPERATURE,
  maxTokens: AI_DEFAULT_MAX_TOKENS,
  visionDetail: 'auto',
  supportsVision: AI_PRESETS.zhipu.supportsVision,
  extraPromptHint: '',
};

function isAiProviderPreset(val: unknown): val is AiProviderPreset {
  return (
    val === 'zhipu' ||
    val === 'qwen' ||
    val === 'gemini' ||
    val === 'openai' ||
    val === 'deepseek' ||
    val === 'openrouter' ||
    val === 'ollama' ||
    val === 'custom' ||
    val === 'free_only'
  );
}

function isAiVisionDetail(val: unknown): val is AiVisionDetail {
  return val === 'auto' || val === 'low' || val === 'high';
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') {
    return true;
  }
  if (h.endsWith('.local') || h.endsWith('.lan')) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

/**
 * 校验并规范化自定义/预设 LLM Base URL：
 *   - 仅允许 `https://` 与 `http://` 协议；
 *   - 本地/局域网地址允许 HTTP（适配 Ollama / LM Studio）；
 *   - 外网 HTTP 发出明文传输安全警告，建议升级为 HTTPS。
 */
export function validateAiBaseUrl(
  rawUrl: string,
  locale: ResolvedLocale = 'zh',
): AiBaseUrlValidation {
  const isEn = locale === 'en';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (trimmed.length === 0) {
    return {
      valid: false,
      normalizedUrl: '',
      isLocalNetwork: false,
      insecureHttp: false,
      error: isEn
        ? 'Please enter an API Base URL, e.g. https://api.openai.com/v1'
        : '请填写接口地址（Base URL），例如 https://api.openai.com/v1',
      warning: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: trimmed,
      isLocalNetwork: false,
      insecureHttp: false,
      error: isEn
        ? 'Invalid Base URL format. Must start with https:// or http://.'
        : '接口地址格式不合法，必须以 https:// 或 http:// 开头。',
      warning: null,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: trimmed,
      isLocalNetwork: false,
      insecureHttp: false,
      error: isEn
        ? `Unsupported protocol "${parsed.protocol}". Only https:// or LAN http:// is allowed.`
        : `不支持的协议「${parsed.protocol}」，仅允许 https:// 或局域网 http://。`,
      warning: null,
    };
  }

  if (!parsed.hostname) {
    return {
      valid: false,
      normalizedUrl: trimmed,
      isLocalNetwork: false,
      insecureHttp: false,
      error: isEn ? 'Base URL is missing a hostname.' : '接口地址缺少主机名。',
      warning: null,
    };
  }

  const local = isLocalHostname(parsed.hostname);
  const insecureHttp = parsed.protocol === 'http:' && !local;
  const warning = insecureHttp
    ? isEn
      ? 'This remote endpoint uses plaintext HTTP, exposing your API key. Switching to https:// is strongly recommended.'
      : '当前外网接口使用明文 HTTP，API Key 存在被中间人窃听风险，强烈建议改为 https://。'
    : null;

  return {
    valid: true,
    normalizedUrl: trimmed,
    isLocalNetwork: local,
    insecureHttp,
    error: null,
    warning,
  };
}

/**
 * 显式剥离 `apiKey`（以及任何未知字段），仅保留允许写入 KV 的非敏感配置。
 */
export function toPersistedAiConfig(config: AiConfig): PersistedAiConfig {
  return {
    preset: config.preset,
    baseUrl: config.baseUrl,
    model: config.model,
    enablePublicFallback: config.enablePublicFallback,
    timeoutMs: config.timeoutMs,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    visionDetail: config.visionDetail,
    supportsVision: config.supportsVision,
    extraPromptHint: config.extraPromptHint,
  };
}

/**
 * 归一化配置对象，缺省或损坏字段自动回退到所选 preset 的安全默认值（100% 兼容旧版落盘数据）。
 */
export function normalizeAiConfig(raw: unknown): AiConfig {
  if (!isPlainObject(raw)) {
    return { ...DEFAULT_AI_CONFIG };
  }
  const o = raw;
  const preset: AiProviderPreset = isAiProviderPreset(o.preset) ? o.preset : DEFAULT_AI_CONFIG.preset;
  const meta = AI_PRESETS[preset];

  const rawBaseUrl = typeof o.baseUrl === 'string' ? o.baseUrl.trim() : '';
  const rawModel = typeof o.model === 'string' ? o.model.trim() : '';
  const apiKey = typeof o.apiKey === 'string' ? o.apiKey.trim() : '';
  const enablePublicFallback =
    typeof o.enablePublicFallback === 'boolean'
      ? o.enablePublicFallback
      : DEFAULT_AI_CONFIG.enablePublicFallback;

  const rawTimeout = typeof o.timeoutMs === 'number' ? o.timeoutMs : Number(o.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.round(clampNum(rawTimeout, AI_TIMEOUT_MIN_MS, AI_TIMEOUT_MAX_MS))
    : AI_DEFAULT_TIMEOUT_MS;

  const rawTemp = typeof o.temperature === 'number' ? o.temperature : Number(o.temperature);
  const temperature = Number.isFinite(rawTemp)
    ? Number(clampNum(rawTemp, 0, 1).toFixed(2))
    : AI_DEFAULT_TEMPERATURE;

  const rawMaxTokens = typeof o.maxTokens === 'number' ? o.maxTokens : Number(o.maxTokens);
  const maxTokens = Number.isFinite(rawMaxTokens)
    ? Math.round(clampNum(rawMaxTokens, AI_MIN_MAX_TOKENS, AI_MAX_MAX_TOKENS))
    : AI_DEFAULT_MAX_TOKENS;

  const visionDetail: AiVisionDetail = isAiVisionDetail(o.visionDetail)
    ? o.visionDetail
    : DEFAULT_AI_CONFIG.visionDetail;

  const supportsVision =
    preset === 'free_only'
      ? false
      : typeof o.supportsVision === 'boolean'
        ? o.supportsVision
        : meta.supportsVision;

  const extraPromptHint =
    typeof o.extraPromptHint === 'string'
      ? o.extraPromptHint.trim().slice(0, AI_EXTRA_PROMPT_MAX_LEN)
      : '';

  return {
    preset,
    baseUrl: (rawBaseUrl || meta.baseUrl).replace(/\/+$/, ''),
    apiKey,
    model: rawModel || meta.defaultModel,
    enablePublicFallback,
    timeoutMs,
    temperature,
    maxTokens,
    visionDetail,
    supportsVision,
    extraPromptHint,
  };
}

/**
 * 切换预设时生成对应的新配置（保留用户已填的 apiKey、高级参数与 enablePublicFallback）。
 */
export function applyAiPreset(preset: AiProviderPreset, current?: Partial<AiConfig>): AiConfig {
  const meta = AI_PRESETS[preset];
  return {
    preset,
    baseUrl: preset === 'custom' ? (current?.baseUrl ?? '') : meta.baseUrl,
    apiKey: current?.apiKey ?? '',
    model: preset === 'custom' ? (current?.model ?? '') : meta.defaultModel,
    enablePublicFallback: current?.enablePublicFallback ?? true,
    timeoutMs: current?.timeoutMs ?? AI_DEFAULT_TIMEOUT_MS,
    temperature: current?.temperature ?? AI_DEFAULT_TEMPERATURE,
    maxTokens: current?.maxTokens ?? AI_DEFAULT_MAX_TOKENS,
    visionDetail: current?.visionDetail ?? 'auto',
    supportsVision: meta.supportsVision,
    extraPromptHint: current?.extraPromptHint ?? '',
  };
}

/**
 * 当前配置是否开启并支持多模态识图。
 */
export function resolveEffectiveVisionSupport(config: AiConfig): boolean {
  if (config.preset === 'free_only') return false;
  return Boolean(config.supportsVision);
}

/**
 * 当前配置是否具备可用的大模型在线调用参数：
 *   - `free_only` 返回 false；
 *   - 免 Key 预设（如本地 Ollama）需有效 baseUrl 与非空 model；
 *   - 需 Key 预设同时要求非空 apiKey。
 */
export function hasConfiguredLlm(config: AiConfig): boolean {
  if (config.preset === 'free_only') return false;
  const meta = AI_PRESETS[config.preset];
  const urlCheck = validateAiBaseUrl(config.baseUrl);
  if (!urlCheck.valid || config.model.trim().length === 0) {
    return false;
  }
  if (meta.requiresApiKey) {
    return config.apiKey.trim().length > 0;
  }
  return true;
}

async function scrubLegacyApiKeyFromKv(
  config: AiConfig,
  kv: KeyValueStorageAdapter,
): Promise<void> {
  try {
    const persisted = toPersistedAiConfig(config);
    await kv.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // 清理旧 KV 记录失败时不阻塞主流程；下次 loadAiConfig 会以幂等方式重试。
  }
}

/**
 * 读取本地保存的 AI 配置（含旧版 KV 明文 `apiKey` 无损幂等热迁移）。
 */
export async function loadAiConfig(
  kv: KeyValueStorageAdapter = getAppKeyValueStorage(),
): Promise<AiConfig> {
  let parsedRaw: unknown = null;
  try {
    const raw = await kv.getItem(AI_CONFIG_STORAGE_KEY);
    if (raw) {
      parsedRaw = JSON.parse(raw);
    }
  } catch {
    parsedRaw = null;
  }

  const baseConfig = normalizeAiConfig(parsedRaw);
  const hasLegacyApiKeyField =
    isPlainObject(parsedRaw) && Object.prototype.hasOwnProperty.call(parsedRaw, 'apiKey');
  const legacyApiKey =
    isPlainObject(parsedRaw) && typeof parsedRaw.apiKey === 'string'
      ? parsedRaw.apiKey.trim()
      : '';

  let storedApiKey = '';
  try {
    storedApiKey = (await getApiKey()) ?? '';
  } catch {
    storedApiKey = '';
  }

  if (!hasLegacyApiKeyField) {
    if (storedApiKey.length === 0 && kv !== legacyAsyncStorageAdapter) {
      try {
        const legacyRaw = await legacyAsyncStorageAdapter.getItem(AI_CONFIG_STORAGE_KEY);
        if (legacyRaw) {
          const legacyParsed: unknown = JSON.parse(legacyRaw);
          const rescuedKey =
            isPlainObject(legacyParsed) && typeof legacyParsed.apiKey === 'string'
              ? legacyParsed.apiKey.trim()
              : '';
          if (rescuedKey.length > 0) {
            try {
              await setApiKey(rescuedKey);
              const verified = await getApiKey();
              if (verified === rescuedKey) {
                await scrubLegacyApiKeyFromKv(
                  normalizeAiConfig(legacyParsed),
                  legacyAsyncStorageAdapter,
                );
              }
            } catch {
              // SecureStore 失败时保留旧备份不删
            }
            return {
              ...baseConfig,
              apiKey: rescuedKey,
            };
          }
        }
      } catch {
        // 旧备份不可读时忽略，不影响主流程
      }
    }
    return {
      ...baseConfig,
      apiKey: storedApiKey,
    };
  }

  if (legacyApiKey.length === 0) {
    await scrubLegacyApiKeyFromKv(baseConfig, kv);
    return {
      ...baseConfig,
      apiKey: storedApiKey,
    };
  }

  if (storedApiKey.length > 0) {
    await scrubLegacyApiKeyFromKv(baseConfig, kv);
    return {
      ...baseConfig,
      apiKey: storedApiKey,
    };
  }

  try {
    await setApiKey(legacyApiKey);
    const verified = await getApiKey();
    if (verified === legacyApiKey) {
      await scrubLegacyApiKeyFromKv(baseConfig, kv);
    }
  } catch {
    // SecureStore 写入或校验失败：保留旧值不删除，确保用户不会丢 Key
  }

  return {
    ...baseConfig,
    apiKey: legacyApiKey,
  };
}

/**
 * 保存 AI 配置：
 *   - `apiKey` 独立写入 `secretStorage`（空串则删除）；
 *   - 其余非敏感配置剥离 `apiKey` 后写入普通 KV 适配器 `liquid.ai-config.v1`。
 */
export async function saveAiConfig(
  config: AiConfig,
  kv: KeyValueStorageAdapter = getAppKeyValueStorage(),
): Promise<AiConfig> {
  const normalized = normalizeAiConfig(config);
  const trimmedKey = normalized.apiKey.trim();

  if (trimmedKey.length > 0) {
    await setApiKey(trimmedKey);
  } else {
    await deleteApiKey();
  }

  const persisted = toPersistedAiConfig(normalized);
  await kv.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(persisted));
  return normalized;
}

/**
 * 清除本地保存的 AI 配置（同步清除 `secretStorage` 中的 API Key 与普通 KV 配置），恢复默认状态。
 */
export async function clearAiConfig(
  kv: KeyValueStorageAdapter = getAppKeyValueStorage(),
): Promise<AiConfig> {
  await deleteApiKey();
  await kv.removeItem(AI_CONFIG_STORAGE_KEY);
  return { ...DEFAULT_AI_CONFIG };
}
