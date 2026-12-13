/**
 * LLM API Key 安全存储层（独立于业务库与普通 AsyncStorage）。
 *
 * 存储策略与安全不变量：
 *   1. 原生端（Android / iOS）：通过 `expo-secure-store` 写入系统级安全存储
 *      （Android Keystore 加密 / iOS Keychain），键名固定为 `liquid.llm.api_key.v1`。
 *   2. Web 端或无原生安全存储环境（如 Node 单测）：**明确降级为仅当前进程内存态**，
 *      严禁退回 `localStorage`、`sessionStorage` 或明文 `AsyncStorage`。
 *   3. 绝不打印、上报、序列化到错误堆栈或回显 API Key。
 *   4. 当原生 SecureStore 已激活但写入失败时，必须原样抛出安全错误（不静默降级），
 *      确保上层旧 Key 迁移流程感知失败并保留旧数据，防止丢 Key。
 */

export const LLM_API_KEY_STORAGE_KEY = 'liquid.llm.api_key.v1';

export type SecretStorageMode = 'secure_store' | 'memory_only';

export interface SecureStoreLike {
  isAvailableAsync(): Promise<boolean>;
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

function detectPlatformOs(): string {
  try {
    const rn = require('react-native') as { Platform?: { OS?: string } };
    if (rn && rn.Platform && typeof rn.Platform.OS === 'string') {
      return rn.Platform.OS;
    }
  } catch {
    // 非 React Native 运行时（如纯 Node 单测）
  }
  return 'unknown';
}

function loadNativeSecureStore(platformOs: string): SecureStoreLike | null {
  if (platformOs === 'web') {
    return null;
  }
  try {
    const mod = require('expo-secure-store') as Partial<SecureStoreLike> | null;
    if (
      mod &&
      typeof mod.isAvailableAsync === 'function' &&
      typeof mod.getItemAsync === 'function' &&
      typeof mod.setItemAsync === 'function' &&
      typeof mod.deleteItemAsync === 'function'
    ) {
      return mod as SecureStoreLike;
    }
  } catch {
    // 未链接原生模块或非原生环境，安全降级为内存模式
  }
  return null;
}

const defaultPlatformOs = detectPlatformOs();
const defaultNativeSecureStore = loadNativeSecureStore(defaultPlatformOs);

let activePlatformOs = defaultPlatformOs;
let activeSecureStore: SecureStoreLike | null = defaultNativeSecureStore;

/** 仅用于非持久化环境（Web / 测试）的进程内存兜底，永不写入 localStorage / AsyncStorage */
let memoryApiKey: string | null = null;
/** `null` 表示尚未完成异步 `isAvailableAsync()` 探针确认 */
let cachedSecureStoreAvailable: boolean | null =
  activePlatformOs === 'web' || activeSecureStore === null ? false : null;

/**
 * 仅限单元测试使用：注入模拟的平台与 SecureStore 驱动，并重置内部状态。
 * 传入 `null` 恢复默认自动探测驱动。
 */
export function __setSecretStorageDriverForTests(
  driver: { platformOs?: string; secureStore?: SecureStoreLike | null } | null,
): void {
  memoryApiKey = null;
  if (driver === null) {
    activePlatformOs = defaultPlatformOs;
    activeSecureStore = defaultNativeSecureStore;
  } else {
    activePlatformOs = driver.platformOs ?? defaultPlatformOs;
    activeSecureStore = driver.secureStore === undefined ? defaultNativeSecureStore : driver.secureStore;
  }
  cachedSecureStoreAvailable =
    activePlatformOs === 'web' || activeSecureStore === null ? false : null;
}

async function ensureSecureStoreAvailable(): Promise<boolean> {
  if (activeSecureStore === null || activePlatformOs === 'web') {
    cachedSecureStoreAvailable = false;
    return false;
  }
  if (cachedSecureStoreAvailable !== null) {
    return cachedSecureStoreAvailable;
  }
  try {
    const available = await activeSecureStore.isAvailableAsync();
    cachedSecureStoreAvailable = Boolean(available);
  } catch {
    cachedSecureStoreAvailable = false;
  }
  return cachedSecureStoreAvailable;
}

/**
 * 同步查询当前密钥存储模式。
 * - 原生端且 `expo-secure-store` 可用时返回 `'secure_store'`
 * - Web 端或无原生模块环境返回 `'memory_only'`
 */
export function getSecretStorageMode(): SecretStorageMode {
  if (activeSecureStore === null || activePlatformOs === 'web') {
    return 'memory_only';
  }
  if (cachedSecureStoreAvailable === false) {
    return 'memory_only';
  }
  return 'secure_store';
}

/**
 * 异步确认当前密钥存储模式（会执行一次 `SecureStore.isAvailableAsync()` 探测并缓存结果）。
 */
export async function resolveSecretStorageMode(): Promise<SecretStorageMode> {
  const available = await ensureSecureStoreAvailable();
  return available ? 'secure_store' : 'memory_only';
}

/**
 * 当前密钥存储是否具备跨重启的设备级持久化加密能力。
 */
export function isSecretStoragePersistent(): boolean {
  return getSecretStorageMode() === 'secure_store';
}

/**
 * 读取 LLM API Key。未配置时返回 `null`。
 * 原生模式下若系统安全存储读取异常会向上抛错（不泄露密钥内容）。
 */
export async function getApiKey(): Promise<string | null> {
  const useSecureStore = await ensureSecureStoreAvailable();
  if (useSecureStore && activeSecureStore) {
    const raw = await activeSecureStore.getItemAsync(LLM_API_KEY_STORAGE_KEY);
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return memoryApiKey;
}

/**
 * 保存 LLM API Key。
 * - 传入空白字符串等价于删除已保存的 Key。
 * - 原生模式下若写入 SecureStore 失败会直接抛出错误，绝不静默降级到明文存储。
 */
export async function setApiKey(apiKey: string): Promise<void> {
  const trimmed = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (trimmed.length === 0) {
    await deleteApiKey();
    return;
  }
  const useSecureStore = await ensureSecureStoreAvailable();
  if (useSecureStore && activeSecureStore) {
    await activeSecureStore.setItemAsync(LLM_API_KEY_STORAGE_KEY, trimmed);
    return;
  }
  memoryApiKey = trimmed;
}

/**
 * 删除已保存的 LLM API Key（同时清理内存兜底态）。
 */
export async function deleteApiKey(): Promise<void> {
  memoryApiKey = null;
  const useSecureStore = await ensureSecureStoreAvailable();
  if (useSecureStore && activeSecureStore) {
    await activeSecureStore.deleteItemAsync(LLM_API_KEY_STORAGE_KEY);
  }
}
