/**
 * AI 与在线识酒配置存储 —— 独立于配方库/原料库的本地私有存储。
 *
 * 安全不变量（严格执行）：
 *   1. 存储在独立键 `liquid.ai-config.v1`，与 `liquid.ingredients.v1` / `liquid.recipes.v1` 完全物理隔离。
 *   2. `apiKey` **绝不硬编码**、**绝不打印日志**、**绝不进入 Zustand 业务库状态**、**绝不随 `liquid-engine.transfer` 导出分享**。
 *   3. 未安装原生 AsyncStorage（如 Web / 测试环境）时自动退回模块内内存兜底，不崩溃。
 */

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
  /** 仅保存在本机 `liquid.ai-config.v1`，绝不进入导出包 */
  apiKey: string;
  model: string;
  /** 无 Key 或大模型失败时，是否启用 Open Food Facts + Wikipedia 免费公开库检索兜底 */
  enablePublicFallback: boolean;
}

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

interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

let asyncStorage: AsyncStorageLike | null = null;
try {
  asyncStorage = require('@react-native-async-storage/async-storage').default as AsyncStorageLike;
} catch {
  asyncStorage = null;
}

let memoryFallback: string | null = null;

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

/**
 * 归一化配置对象，缺省或损坏字段自动回退到所选 preset 的安全默认值。
 */
export function normalizeAiConfig(raw: unknown): AiConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_AI_CONFIG };
  }
  const o = raw as Record<string, unknown>;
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
    baseUrl: ( rawBaseUrl || meta.baseUrl ).replace(/\/+$/, ''),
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

/**
 * 读取本地保存的 AI 配置。读取失败或尚未配置时返回默认配置。
 */
export async function loadAiConfig(): Promise<AiConfig> {
  try {
    const raw = asyncStorage
      ? await asyncStorage.getItem(AI_CONFIG_STORAGE_KEY)
      : memoryFallback;
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const parsed: unknown = JSON.parse(raw);
    return normalizeAiConfig(parsed);
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

/**
 * 保存 AI 配置到独立键 `liquid.ai-config.v1`。
 */
export async function saveAiConfig(config: AiConfig): Promise<AiConfig> {
  const normalized = normalizeAiConfig(config);
  const serialized = JSON.stringify(normalized);
  if (asyncStorage) {
    await asyncStorage.setItem(AI_CONFIG_STORAGE_KEY, serialized);
  } else {
    memoryFallback = serialized;
  }
  return normalized;
}

/**
 * 清除本地保存的 AI 配置（包括 API Key），恢复默认状态。
 */
export async function clearAiConfig(): Promise<AiConfig> {
  memoryFallback = null;
  if (asyncStorage) {
    await asyncStorage.removeItem(AI_CONFIG_STORAGE_KEY);
  }
  return { ...DEFAULT_AI_CONFIG };
}
