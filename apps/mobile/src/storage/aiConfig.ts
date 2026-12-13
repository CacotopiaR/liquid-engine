/**
 * AI 与在线识酒配置存储 —— 独立于配方库/原料库的本地私有存储。
 *
 * 安全不变量（严格执行）：
 *   1. 非敏感配置（preset / baseUrl / model / enablePublicFallback）存储在独立键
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

import type { KeyValueStorageAdapter } from '@liquid/state';
import { legacyAsyncStorageAdapter } from './LegacyAsyncStorageAdapter';
import { getAppKeyValueStorage } from './localStorage';
import { deleteApiKey, getApiKey, setApiKey } from './secretStorage';

export const AI_CONFIG_STORAGE_KEY = 'liquid.ai-config.v1';

export type AiProviderPreset =
  | 'zhipu'
  | 'qwen'
  | 'openai'
  | 'deepseek'
  | 'custom'
  | 'free_only';

export interface AiPresetMeta {
  id: AiProviderPreset;
  label: string;
  shortLabel: string;
  baseUrl: string;
  defaultModel: string;
  /** 是否支持多模态图片输入（直接拍照识酒标） */
  supportsVision: boolean;
  /** 是否需要填写 API Key */
  requiresApiKey: boolean;
  hint: string;
}

export interface AiConfig {
  preset: AiProviderPreset;
  baseUrl: string;
  /** 仅驻留内存态与 `secretStorage`（原生 SecureStore / Web 内存兜底），绝不写入 AsyncStorage 或导出包 */
  apiKey: string;
  model: string;
  /** 无 Key 或大模型失败时，是否启用 Open Food Facts + Wikipedia 免费公开库检索兜底 */
  enablePublicFallback: boolean;
}

/** 写入 AsyncStorage `liquid.ai-config.v1` 的持久化形态（显式剥离 `apiKey`） */
export type PersistedAiConfig = Omit<AiConfig, 'apiKey'>;

export const AI_PRESETS: Readonly<Record<AiProviderPreset, AiPresetMeta>> = {
  zhipu: {
    id: 'zhipu',
    label: '智谱 GLM（推荐 · 支持拍照识图）',
    shortLabel: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4v-flash',
    supportsVision: true,
    requiresApiKey: true,
    hint: 'glm-4v-flash 支持直接拍照识别酒标，自动提取品牌、ABV 并推算糖酸度与风味分子。',
  },
  qwen: {
    id: 'qwen',
    label: '通义千问 Qwen（百炼 · 支持拍照识图）',
    shortLabel: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-vl-plus',
    supportsVision: true,
    requiresApiKey: true,
    hint: '阿里云百炼 OpenAI 兼容接口，支持中英文酒标拍照识别与风味补全。',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI（GPT-4o mini · 支持拍照识图）',
    shortLabel: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    supportsVision: true,
    requiresApiKey: true,
    hint: '支持多模态酒标图片识别与鸡尾酒风味分子映射。',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek（仅文本检索补全 · 不含视觉识图）',
    shortLabel: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    supportsVision: false,
    requiresApiKey: true,
    hint: '纯文本模型（不支持直接传图）；输入酒名或条码后可联网推断度数、糖度与风味标签。',
  },
  custom: {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    shortLabel: '自定义接口',
    baseUrl: '',
    defaultModel: '',
    supportsVision: true,
    requiresApiKey: true,
    hint: '可填写任意兼容 /chat/completions 的网关 Base URL、模型名称与 API Key。',
  },
  free_only: {
    id: 'free_only',
    label: '仅免费公开库（免 Key · 条码/酒名检索）',
    shortLabel: '免费公开库',
    baseUrl: '',
    defaultModel: '',
    supportsVision: false,
    requiresApiKey: false,
    hint: '无需配置 API Key，直接查询 Open Food Facts 与维基百科公开词条并匹配本地风味词典。',
  },
};

export const AI_PRESET_LIST: readonly AiPresetMeta[] = [
  AI_PRESETS.zhipu,
  AI_PRESETS.qwen,
  AI_PRESETS.openai,
  AI_PRESETS.deepseek,
  AI_PRESETS.custom,
  AI_PRESETS.free_only,
];

export const DEFAULT_AI_CONFIG: Readonly<AiConfig> = {
  preset: 'zhipu',
  baseUrl: AI_PRESETS.zhipu.baseUrl,
  apiKey: '',
  model: AI_PRESETS.zhipu.defaultModel,
  enablePublicFallback: true,
};

function isAiProviderPreset(val: unknown): val is AiProviderPreset {
  return (
    val === 'zhipu' ||
    val === 'qwen' ||
    val === 'openai' ||
    val === 'deepseek' ||
    val === 'custom' ||
    val === 'free_only'
  );
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * 显式剥离 `apiKey`（以及任何未知字段），仅保留允许写入 AsyncStorage 的非敏感配置。
 */
export function toPersistedAiConfig(config: AiConfig): PersistedAiConfig {
  return {
    preset: config.preset,
    baseUrl: config.baseUrl,
    model: config.model,
    enablePublicFallback: config.enablePublicFallback,
  };
}

/**
 * 归一化配置对象，缺省或损坏字段自动回退到所选 preset 的安全默认值。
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

  return {
    preset,
    baseUrl: (rawBaseUrl || meta.baseUrl).replace(/\/+$/, ''),
    apiKey,
    model: rawModel || meta.defaultModel,
    enablePublicFallback,
  };
}

/**
 * 切换预设时生成对应的新配置（保留用户已填的 apiKey 与 enablePublicFallback）。
 */
export function applyAiPreset(preset: AiProviderPreset, current?: Partial<AiConfig>): AiConfig {
  const meta = AI_PRESETS[preset];
  return {
    preset,
    baseUrl: preset === 'custom' ? (current?.baseUrl ?? '') : meta.baseUrl,
    apiKey: current?.apiKey ?? '',
    model: preset === 'custom' ? (current?.model ?? '') : meta.defaultModel,
    enablePublicFallback: current?.enablePublicFallback ?? true,
  };
}

/**
 * 当前配置是否具备可用的大模型在线调用参数（非 free_only 且已填 baseUrl / model / apiKey）。
 */
export function hasConfiguredLlm(config: AiConfig): boolean {
  if (config.preset === 'free_only') return false;
  return (
    config.baseUrl.trim().length > 0 &&
    config.model.trim().length > 0 &&
    config.apiKey.trim().length > 0
  );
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
 *
 * 热迁移不变量：
 *   - 检测到旧 `liquid.ai-config.v1` JSON 残留非空 `apiKey` 时：
 *     1. 若 `secretStorage` 已有非空 Key（如上次迁移中断），直接复用并清理旧 KV 明文字段；
 *     2. 否则先写入 `secretStorage` 并读回校验一致后，才从普通 KV 中移除 `apiKey`；
 *     3. 若 `secretStorage` 写入或读回失败，**绝不抹除旧 KV 记录**，并返回内存可用配置避免丢 Key。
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
    // 若已升级至新 KV（如 SQLite KV），旧 AsyncStorage 备份中可能仍有未及迁移的明文 apiKey；
    // 仅当 secretStorage 为空且当前 KV 非旧适配器时做一次只读探查，安全迁入 Keystore 且永不写入 SQLite KV。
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
                await scrubLegacyApiKeyFromKv(normalizeAiConfig(legacyParsed), legacyAsyncStorageAdapter);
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

  // 旧记录仅残留空/非字符串 apiKey 字段：直接清理结构即可
  if (legacyApiKey.length === 0) {
    await scrubLegacyApiKeyFromKv(baseConfig, kv);
    return {
      ...baseConfig,
      apiKey: storedApiKey,
    };
  }

  // secretStorage 已有非空 Key（例如上次迁移写入成功后未及清理旧键）
  if (storedApiKey.length > 0) {
    await scrubLegacyApiKeyFromKv(baseConfig, kv);
    return {
      ...baseConfig,
      apiKey: storedApiKey,
    };
  }

  // 执行热迁移：先写入 secretStorage 并读回校验一致，再清理旧 KV 中的 apiKey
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
