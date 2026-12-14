/**
 * 拍照识酒与联网风味入库弹窗（模块 A × 模块 D 联动界面）
 *
 * 交互流程：
 *   1. 拍照 / 从相册选酒瓶照，或直接输入酒款名称（支持条码 / 中英文酒名）。
 *   2. 先比对本地 249+ 原料库：若本地已有，直接展示并支持一键「直接上架到我的酒架」。
 *   3. 若为新酒款，调用多模态大模型（智谱 GLM-4V / 通义千问 Qwen-VL / OpenAI 等）或
 *      免费公开库（Open Food Facts + Wikipedia）自动提取酒精度、推导糖酸密度，
 *      并将风味物质按 10 大风味家族（柑橘 / 草本 / 辛香料 / 木质烟熏等）归类展示。
 *   4. 用户可一键「保存并上架到我的酒架」，或「带入编辑表单微调」。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { vars } from 'nativewind';
import type { AromaTagDefinition, Ingredient } from '@liquid/types';
import {
  matchLocalIngredients,
  resolveIngredientTaxonomy,
  type EnrichedIngredientResult,
  type LocalIngredientMatch,
} from '@liquid/core';
import { useLiquidStore } from '@liquid/state';
import {
  AI_PRESET_LIST,
  AI_PRESETS,
  applyAiPreset,
  clearAiConfig,
  DEFAULT_AI_CONFIG,
  hasConfiguredLlm,
  loadAiConfig,
  resolveEffectiveVisionSupport,
  saveAiConfig,
  validateAiBaseUrl,
  type AiConfig,
  type AiProviderPreset,
  type AiVisionDetail,
} from '../storage/aiConfig';
import {
  getSecretStorageMode,
  resolveSecretStorageMode,
  type SecretStorageMode,
} from '../storage/secretStorage';
import {
  lookupBottleOnline,
  testLlmConnection,
  type LlmConnectionTestResult,
} from '../services/bottleLookup';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import {
  getAromaFamilyLabel,
  getCategoryLabel,
  getIngredientName,
  getSubCategoryLabel,
  useI18n,
} from '../i18n';
import { useFamilyColor } from './FlavorWeb';
import { cx, DashedLine, Eyebrow, Mono, Pill, PressableRow, useGlow } from './liquid';

interface PickedImage {
  uri: string;
  base64: string;
  mimeType: string;
}

export function BottleScanModal({
  visible,
  onClose,
  onOpenInForm,
}: {
  visible: boolean;
  onClose: () => void;
  /** 将识别出的原料草稿带入 IngredientForm 继续细调；shelfAfterSave=true 表示保存后自动上架 */
  onOpenInForm?: (draft: Ingredient, shelfAfterSave: boolean) => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const c = useThemeColors();
  const familyColor = useFamilyColor();
  const { locale, isEn, tr } = useI18n();
  const glow = useGlow();

  const formatCatPath = useCallback(
    (ing: Ingredient): string => {
      const tax = resolveIngredientTaxonomy(ing);
      return `${getCategoryLabel(tax.category, locale)} › ${getSubCategoryLabel(tax.subCategory, locale)}`;
    },
    [locale],
  );

  const ingredients = useLiquidStore((s) => s.ingredients);
  const customTags = useLiquidStore((s) => s.aromaTags);
  const shelfIds = useLiquidStore((s) => s.shelfIds);
  const upsertIngredient = useLiquidStore((s) => s.upsertIngredient);
  const addAromaTag = useLiquidStore((s) => s.addAromaTag);
  const activateMany = useLiquidStore((s) => s.activateMany);

  const shelfSet = useMemo(() => new Set(shelfIds), [shelfIds]);

  const [pickedImage, setPickedImage] = useState<PickedImage | null>(null);
  const [hintText, setHintText] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [saving, setSaving] = useState(false);

  const [localMatches, setLocalMatches] = useState<LocalIngredientMatch[]>([]);
  const [enriched, setEnriched] = useState<EnrichedIngredientResult | null>(null);
  const [channelLabel, setChannelLabel] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  /** 用户勾选要一并采纳进自定义分子库的新风味标签 id */
  const [adoptedNewTagIds, setAdoptedNewTagIds] = useState<ReadonlySet<string>>(() => new Set());

  // —— AI 设置面板状态（T3-3 全配置化 + 连通性测试） ——
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AiConfig>(() => ({ ...DEFAULT_AI_CONFIG }));
  const [configNote, setConfigNote] = useState<string | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [probeResult, setProbeResult] = useState<LlmConnectionTestResult | null>(null);
  const [secretMode, setSecretMode] = useState<SecretStorageMode>(() => getSecretStorageMode());

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void Promise.all([loadAiConfig(), resolveSecretStorageMode()]).then(([loaded, mode]) => {
      if (alive) {
        setAiConfig(loaded);
        setSecretMode(mode);
      }
    });
    return () => {
      alive = false;
    };
  }, [visible]);

  const busy = lookingUp || saving;

  // 输入酒名时实时做本地 249+ 库预匹配，不等联网即可看到本地已有条目
  const handleHintChange = useCallback(
    (text: string): void => {
      setHintText(text);
      setError(null);
      setSavedBanner(null);
      const trimmed = text.trim();
      if (trimmed.length >= 2) {
        const matches = matchLocalIngredients(trimmed, ingredients, { customTags, limit: 4 });
        setLocalMatches(matches);
      } else if (!enriched) {
        setLocalMatches([]);
      }
    },
    [ingredients, customTags, enriched],
  );

  const runLookupWith = useCallback(
    async (img: PickedImage | null, hint: string, cfg: AiConfig): Promise<void> => {
      if (lookingUp || saving) return;
      setLookingUp(true);
      setError(null);
      setNotice(null);
      setSavedBanner(null);
      try {
        const res = await lookupBottleOnline({
          ...(img ? { imageBase64: img.base64, mimeType: img.mimeType } : {}),
          hintText: hint,
          config: cfg,
          ingredients,
          customTags,
        });
        setLocalMatches(res.localMatches);
        setEnriched(res.enriched);
        setChannelLabel(res.channelLabel);
        setNotice(res.notice);
        setError(res.error);
        if (res.enriched) {
          setAdoptedNewTagIds(new Set(res.enriched.suggestedCustomTags.map((t) => t.id)));
        }
      } finally {
        setLookingUp(false);
      }
    },
    [lookingUp, saving, ingredients, customTags],
  );

  const pickFromCamera = async (): Promise<void> => {
    if (busy) return;
    setError(null);
    setSavedBanner(null);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setError(
          tr(
            '需要相机权限才能拍照识酒。请在系统设置中开启相机权限，或改用从相册选图。',
            'Camera permission is required to scan bottles. Enable it in system settings or pick a photo from your library.',
          ),
        );
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.65,
        allowsEditing: false,
      });
      if (res.canceled || res.assets.length === 0) return;
      const asset = res.assets[0]!;
      if (!asset.base64) {
        setError(tr('未能读取照片数据，请重试一次。', 'Could not read photo data. Please try again.'));
        return;
      }
      const nextImg: PickedImage = {
        uri: asset.uri,
        base64: asset.base64,
        mimeType: asset.mimeType ?? 'image/jpeg',
      };
      setPickedImage(nextImg);
      if (hasConfiguredLlm(aiConfig) || hintText.trim().length > 0) {
        await runLookupWith(nextImg, hintText, aiConfig);
      } else {
        setNotice(
          tr(
            '照片已就绪！填写下方酒瓶名称即可免 Key 检索，或在「⚙ AI 识图与联网设置」中填入视觉模型 Key 直接识标。',
            'Photo ready! Enter a bottle name below for keyless lookup, or configure a vision model key in AI Settings.',
          ),
        );
      }
    } catch {
      setError(
        tr(
          '唤起相机失败，请检查设备相机是否可用，或改用从相册选图。',
          'Could not launch camera. Check device permissions or pick a photo from your library.',
        ),
      );
    }
  };

  const pickFromLibrary = async (): Promise<void> => {
    if (busy) return;
    setError(null);
    setSavedBanner(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError(
          tr('需要相册访问权限才能选择酒瓶照片。', 'Photo library permission is required to pick an image.'),
        );
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.65,
        allowsEditing: false,
      });
      if (res.canceled || res.assets.length === 0) return;
      const asset = res.assets[0]!;
      if (!asset.base64) {
        setError(tr('未能读取所选图片数据，请换一张图片试试。', 'Could not read selected image. Try another photo.'));
        return;
      }
      const nextImg: PickedImage = {
        uri: asset.uri,
        base64: asset.base64,
        mimeType: asset.mimeType ?? 'image/jpeg',
      };
      setPickedImage(nextImg);
      if (hasConfiguredLlm(aiConfig) || hintText.trim().length > 0) {
        await runLookupWith(nextImg, hintText, aiConfig);
      } else {
        setNotice(
          tr(
            '图片已就绪！填写下方酒瓶名称即可免 Key 检索，或在「⚙ AI 识图与联网设置」中填入视觉模型 Key 直接识标。',
            'Image ready! Enter a bottle name below for keyless lookup, or configure a vision model key in AI Settings.',
          ),
        );
      }
    } catch {
      setError(tr('读取相册图片失败，请重试。', 'Failed to load photo from library.'));
    }
  };

  const toggleSuggestedTag = (id: string): void => {
    setAdoptedNewTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** 构建最终要保存或带入表单的 Ingredient（剔除用户取消勾选的新建议标签） */
  const buildFinalDraft = useCallback(
    (source: EnrichedIngredientResult): Ingredient => {
      const rejectedIds = new Set(
        source.suggestedCustomTags
          .filter((t) => !adoptedNewTagIds.has(t.id))
          .map((t) => t.id),
      );
      return {
        ...source.draft,
        aromaTags: source.draft.aromaTags.filter((id) => !rejectedIds.has(id)),
      };
    },
    [adoptedNewTagIds],
  );

  const persistAdoptedCustomTags = async (source: EnrichedIngredientResult): Promise<void> => {
    for (const tag of source.suggestedCustomTags) {
      if (!adoptedNewTagIds.has(tag.id)) continue;
      await addAromaTag({
        id: tag.id,
        zh: tag.zh,
        en: tag.en,
        family: tag.family,
        ...(tag.noteZh !== undefined ? { noteZh: tag.noteZh } : {}),
      });
    }
  };

  const handleSaveAndShelf = async (): Promise<void> => {
    if (!enriched || busy) return;
    setSaving(true);
    setError(null);
    try {
      await persistAdoptedCustomTags(enriched);
      const finalDraft = buildFinalDraft(enriched);
      await upsertIngredient(finalDraft);
      await activateMany([finalDraft.id]);
      setSavedBanner(
        tr(
          `已将「${finalDraft.name}」存入原料库并上架到我的酒架！`,
          `Saved "${getIngredientName(finalDraft, locale)}" to your library and added to My Shelf!`,
        ),
      );
      setEnriched(null);
      setPickedImage(null);
      setHintText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('保存入库失败，请重试。', 'Save failed. Please retry.'));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenInForm = async (): Promise<void> => {
    if (!enriched || busy || !onOpenInForm) return;
    setSaving(true);
    setError(null);
    try {
      await persistAdoptedCustomTags(enriched);
      const finalDraft = buildFinalDraft(enriched);
      onOpenInForm(finalDraft, true);
    } finally {
      setSaving(false);
    }
  };

  const handleActivateExisting = async (ing: Ingredient): Promise<void> => {
    if (busy) return;
    setSaving(true);
    try {
      await activateMany([ing.id]);
      setSavedBanner(
        tr(
          `已将本地库中的「${ing.name}」上架到我的酒架！`,
          `Added "${getIngredientName(ing, locale)}" to My Shelf!`,
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSelectPreset = (preset: AiProviderPreset): void => {
    setAiConfig((prev) => applyAiPreset(preset, prev));
    setConfigNote(null);
    setProbeResult(null);
  };

  const handleTestConnection = async (): Promise<void> => {
    if (testingLlm || busy) return;
    setTestingLlm(true);
    setProbeResult(null);
    try {
      const res = await testLlmConnection(aiConfig);
      setProbeResult(res);
    } finally {
      setTestingLlm(false);
    }
  };

  const handleSaveConfig = async (): Promise<void> => {
    if (aiConfig.preset !== 'free_only') {
      const check = validateAiBaseUrl(aiConfig.baseUrl, locale);
      if (!check.valid) {
        setConfigNote(check.error ?? tr('请检查接口地址格式。', 'Please check the Base URL format.'));
        return;
      }
    }
    try {
      const saved = await saveAiConfig(aiConfig);
      const mode = await resolveSecretStorageMode();
      setAiConfig(saved);
      setSecretMode(mode);
      setConfigNote(
        mode === 'secure_store'
          ? tr(
              '配置已保存（API Key 由 Android Keystore 独立加密，绝不随库导出）',
              'Config saved (API key encrypted in Android Keystore, never exported)',
            )
          : tr(
              '配置已保存（Web 预览 API Key 仅存进程内存，刷新需重填；绝不随库导出）',
              'Config saved (Web preview stores API key in memory only; never exported)',
            ),
      );
      setSettingsOpen(false);
    } catch {
      setConfigNote(
        tr(
          '保存 API Key 至设备安全存储失败，请重试或检查系统锁屏安全设置。',
          'Failed to save API key to secure storage. Check device lock settings and retry.',
        ),
      );
    }
  };

  const handleClearConfig = async (): Promise<void> => {
    try {
      const cleared = await clearAiConfig();
      setAiConfig(cleared);
      setProbeResult(null);
      setConfigNote(
        tr('已重置 AI 配置并清除本机保存的 API Key', 'AI config reset and local API key cleared'),
      );
    } catch {
      setConfigNote(tr('清除 API Key 失败，请稍后重试。', 'Failed to clear API key.'));
    }
  };

  const activePresetMeta = AI_PRESETS[aiConfig.preset];
  const llmConfigured = hasConfiguredLlm(aiConfig);
  const visionEnabled = resolveEffectiveVisionSupport(aiConfig);
  const baseUrlValidation =
    aiConfig.preset === 'free_only' ? null : validateAiBaseUrl(aiConfig.baseUrl, locale);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View className="flex-1 justify-end bg-black/75">
        <View style={vars(theme.vars)} className="max-h-[92%] w-full">
          <View className="max-h-full w-full rounded-t-3xl border-t border-veil/15 bg-bg px-5 pt-4 pb-6">
            {/* 顶部标题条 */}
            <View className="flex-row items-center justify-between gap-3 pb-3">
              <View className="flex-1 gap-0.5">
                <Eyebrow>Bottle Vision · Online Flavor Scan</Eyebrow>
                <Text className="text-[20px] font-bold text-ink">
                  {tr('拍照识酒与联网入库', 'Scan Bottle & Online Lookup')}
                </Text>
              </View>
              <PressableRow
                onPress={() => {
                  if (!busy) onClose();
                }}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={tr('关闭识酒面板', 'Close bottle scanner')}
                className={cx(
                  'h-10 rounded-xl border border-veil/10 bg-veil/[0.04] px-3.5 items-center justify-center',
                  busy && 'opacity-40',
                )}
              >
                <Text className="text-[12px] font-semibold text-muted">{tr('关闭', 'Close')}</Text>
              </PressableRow>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 14, paddingBottom: 28 }}
            >
              <Text className="text-[11px] leading-4 text-muted">
                {tr(
                  '拍酒标或输入酒名 → 自动检索酒精度、推导糖酸密度、归类香气分子，并一键上架到「我的酒架」。',
                  'Snap a bottle label or type a spirit name to fetch ABV, estimate Brix/TA/density, map aroma molecules, and add to My Shelf.',
                )}
              </Text>

              {/* 1. 拍照与选图按钮 */}
              <View className="flex-row gap-2.5">
                <View className="flex-1" style={glow(c.accent, 14, 0.28)}>
                  <PressableRow
                    onPress={() => void pickFromCamera()}
                    disabled={busy}
                    testID="scan-take-photo"
                    accessibilityRole="button"
                    className={cx(
                      'h-12 flex-row items-center justify-center gap-2 rounded-2xl bg-accent',
                      busy && 'opacity-50',
                    )}
                  >
                    <Text className="text-[15px] text-on-accent">📷</Text>
                    <Text className="text-[14px] font-bold text-on-accent">
                      {tr('拍照识酒', 'Take Photo')}
                    </Text>
                  </PressableRow>
                </View>

                <PressableRow
                  onPress={() => void pickFromLibrary()}
                  disabled={busy}
                  testID="scan-pick-photo"
                  accessibilityRole="button"
                  className={cx(
                    'h-12 flex-1 flex-row items-center justify-center gap-2 rounded-2xl border border-accent/45 bg-accent/[0.08]',
                    busy && 'opacity-50',
                  )}
                >
                  <Text className="text-[14px] text-accent">🖼</Text>
                  <Text className="text-[14px] font-bold text-accent">
                    {tr('相册选图', 'Pick Photo')}
                  </Text>
                </PressableRow>
              </View>

              {/* 已选图片预览 */}
              {pickedImage ? (
                <View className="flex-row items-center gap-3 rounded-2xl border border-accent/30 bg-surface/80 p-3">
                  <Image
                    source={{ uri: pickedImage.uri }}
                    style={{ width: 56, height: 56, borderRadius: 10 }}
                    resizeMode="cover"
                  />
                  <View className="flex-1 gap-1">
                    <Text className="text-[12px] font-semibold text-ink">
                      {tr('已载入酒瓶照片', 'Bottle Photo Loaded')}
                    </Text>
                    <Text className="text-[10px] leading-4 text-muted">
                      {llmConfigured && visionEnabled
                        ? tr(
                            `将使用 ${activePresetMeta.shortLabel} 视觉模型识别酒标`,
                            `Will analyze label with ${activePresetMeta.shortLabel} vision model`,
                          )
                        : tr(
                            '可补充下方酒名辅助检索，或在设置中开启视觉模型',
                            'Enter a name below for keyless lookup, or enable a vision model in AI Settings',
                          )}
                    </Text>
                  </View>
                  <PressableRow
                    onPress={() => setPickedImage(null)}
                    disabled={busy}
                    className="h-8 items-center justify-center rounded-lg border border-veil/10 px-2.5"
                  >
                    <Text className="text-[10px] text-muted">{tr('移除照片', 'Remove')}</Text>
                  </PressableRow>
                </View>
              ) : null}

              {/* 酒款名称输入 + 联网检索按钮 */}
              <View className="gap-2 rounded-2xl border border-veil/10 bg-surface/80 p-3.5">
                <Text className="text-[10px] font-semibold uppercase tracking-[1.4px] text-dim">
                  {tr(
                    '酒名 / 品牌 / 线索检索（可与照片配合或单独使用）',
                    'Bottle Name / Brand / Query (with or without photo)',
                  )}
                </Text>
                <View className="flex-row gap-2">
                  <TextInput
                    value={hintText}
                    onChangeText={handleHintChange}
                    onSubmitEditing={() => void runLookupWith(pickedImage, hintText, aiConfig)}
                    placeholder={tr(
                      '如：Chartreuse Green / 绿查特酒 / 猴王47',
                      'e.g. Chartreuse Green / Monkey 47 / Campari',
                    )}
                    placeholderTextColor={c.faint}
                    selectionColor={c.accent}
                    editable={!busy}
                    testID="scan-hint-input"
                    className="h-11 flex-1 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[14px] text-ink"
                  />
                  <PressableRow
                    onPress={() => void runLookupWith(pickedImage, hintText, aiConfig)}
                    disabled={busy}
                    testID="scan-lookup-submit"
                    accessibilityRole="button"
                    className={cx(
                      'h-11 items-center justify-center rounded-xl border border-accent/55 bg-accent/15 px-4',
                      busy && 'opacity-50',
                    )}
                  >
                    <Text className="text-[12px] font-bold text-accent">
                      {lookingUp ? tr('检索中…', 'Scanning…') : tr('🔍 联网识别', '🔍 Lookup')}
                    </Text>
                  </PressableRow>
                </View>

                {/* 模式状态条 + 展开 AI 设置 */}
                <View className="mt-1 flex-row items-center justify-between">
                  <Text className="flex-1 text-[10px] text-dim" numberOfLines={1}>
                    {llmConfigured
                      ? tr(
                          `当前通道：${activePresetMeta.shortLabel} (${aiConfig.model})`,
                          `Channel: ${activePresetMeta.shortLabelEn} (${aiConfig.model})`,
                        )
                      : tr(
                          '当前通道：免费公开库（Open Food Facts + Wikipedia + 本地词典）',
                          'Channel: Free Public DBs (Open Food Facts + Wikipedia + Local Lexicon)',
                        )}
                  </Text>
                  <PressableRow
                    onPress={() => setSettingsOpen((v) => !v)}
                    className="h-7 items-center justify-center rounded-lg border border-veil/10 bg-veil/[0.03] px-2.5"
                  >
                    <Text className="text-[10px] font-semibold text-accent">
                      {settingsOpen ? tr('收起设置 ▴', 'Hide AI ▴') : tr('⚙ AI 识图设置', '⚙ AI Setup')}
                    </Text>
                  </PressableRow>
                </View>

                {/* 折叠的 AI 识图与模型配置面板（T3-3） */}
                {settingsOpen ? (
                  <View className="mt-2 gap-3 rounded-xl border border-accent/25 bg-bg p-3">
                    <Text className="text-[11px] font-bold text-ink">
                      {tr('配置识酒大模型与联网参数', 'Configure Vision LLM & Lookup Settings')}
                    </Text>
                    <Text className="text-[10px] leading-4 text-muted">
                      {secretMode === 'secure_store'
                        ? tr(
                            'API Key 由设备安全存储（Android Keystore）独立加密保护，与普通配置隔离，绝不随配方库分享或上传。',
                            'API key is encrypted in Android Keystore, isolated from app settings, and never exported.',
                          )
                        : tr(
                            '当前为 Web / 预览模式：API Key 仅保存在当前页面内存（不写入浏览器本地存储），刷新页面后需重新输入；绝不随配方库分享或上传。',
                            'Web preview: API key is kept in memory only (not written to browser storage) and never exported.',
                          )}
                    </Text>

                    <View className="flex-row flex-wrap gap-1.5">
                      {AI_PRESET_LIST.map((p) => (
                        <Pill
                          key={p.id}
                          label={isEn ? p.shortLabelEn : p.shortLabel}
                          active={aiConfig.preset === p.id}
                          onPress={() => handleSelectPreset(p.id)}
                        />
                      ))}
                    </View>

                    <Text className="text-[10px] leading-4 text-dim">
                      {isEn ? activePresetMeta.hintEn : activePresetMeta.hint}
                    </Text>

                    {aiConfig.preset !== 'free_only' ? (
                      <View className="gap-2.5">
                        <View className="gap-1">
                          <Text className="text-[10px] text-dim">
                            {activePresetMeta.requiresApiKey
                              ? tr('API Key（必填）', 'API Key (Required)')
                              : tr('API Key（可选 · 本地免 Key 可留空）', 'API Key (Optional for local Ollama)')}
                          </Text>
                          <TextInput
                            value={aiConfig.apiKey}
                            onChangeText={(apiKey) => {
                              setAiConfig((s) => ({ ...s, apiKey }));
                              setProbeResult(null);
                            }}
                            placeholder={
                              activePresetMeta.requiresApiKey
                                ? tr('填入 API Key（如智谱 / Gemini / 百炼 / OpenAI Key）', 'Enter API Key (Gemini / OpenAI / GLM / Qwen)')
                                : tr('本地 Ollama 通常无需填写，可留空', 'Leave blank for local Ollama')
                            }
                            placeholderTextColor={c.faint}
                            selectionColor={c.accent}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            className="h-11 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[13px] text-ink"
                          />
                        </View>

                        <View className="flex-row gap-2">
                          <View className="flex-1 gap-1">
                            <Text className="text-[10px] text-dim">{tr('模型名称 (Model)', 'Model')}</Text>
                            <TextInput
                              value={aiConfig.model}
                              onChangeText={(model) => {
                                setAiConfig((s) => ({ ...s, model }));
                                setProbeResult(null);
                              }}
                              placeholder={activePresetMeta.defaultModel || 'gpt-4o-mini'}
                              placeholderTextColor={c.faint}
                              selectionColor={c.accent}
                              autoCapitalize="none"
                              autoCorrect={false}
                              className="h-11 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[12px] text-ink"
                            />
                          </View>

                          <View className="flex-1 gap-1">
                            <Text className="text-[10px] text-dim">{tr('接口地址 (Base URL)', 'Base URL')}</Text>
                            <TextInput
                              value={aiConfig.baseUrl}
                              onChangeText={(baseUrl) => {
                                setAiConfig((s) => ({ ...s, baseUrl }));
                                setProbeResult(null);
                              }}
                              placeholder={
                                activePresetMeta.baseUrl || 'https://api.openai.com/v1'
                              }
                              placeholderTextColor={c.faint}
                              selectionColor={c.accent}
                              autoCapitalize="none"
                              autoCorrect={false}
                              className="h-11 rounded-xl border border-veil/10 bg-veil/[0.03] px-3 text-[12px] text-ink"
                            />
                          </View>
                        </View>

                        {baseUrlValidation && !baseUrlValidation.valid && baseUrlValidation.error ? (
                          <Text className="text-[10px] leading-4 text-too-sour">
                            ⚠ {baseUrlValidation.error}
                          </Text>
                        ) : null}

                        {baseUrlValidation?.warning ? (
                          <Text className="text-[10px] leading-4 text-too-sweet">
                            △ {baseUrlValidation.warning}
                          </Text>
                        ) : null}

                        {/* 高级参数折叠开关 */}
                        <PressableRow
                          onPress={() => setAdvancedOpen((v) => !v)}
                          accessibilityRole="button"
                          className="min-h-[44px] flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.02] px-3 py-2"
                        >
                          <Text className="text-[11px] font-semibold text-soft">
                            {tr(
                              '高级推理参数（超时 / 识图开关 / 清晰度 / 提示词）',
                              'Advanced Parameters (Timeout / Vision / Detail / Prompt)',
                            )}
                          </Text>
                          <Text className="text-[11px] font-semibold text-accent">
                            {advancedOpen ? tr('收起 ▴', 'Hide ▴') : tr('展开 ▾', 'Show ▾')}
                          </Text>
                        </PressableRow>

                        {advancedOpen ? (
                          <View className="gap-3 rounded-xl border border-veil/10 bg-surface/60 p-3">
                            {/* 多模态识图开关 */}
                            <PressableRow
                              onPress={() =>
                                setAiConfig((s) => ({ ...s, supportsVision: !s.supportsVision }))
                              }
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: aiConfig.supportsVision }}
                              className="min-h-[44px] flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.02] px-3 py-2"
                            >
                              <Text className="flex-1 text-[11px] text-soft">
                                {tr('启用多模态拍照识标（传图给当前模型）', 'Enable Vision Bottle Recognition')}
                              </Text>
                              <Text
                                className={cx(
                                  'ml-2 text-[11px] font-bold',
                                  aiConfig.supportsVision ? 'text-balanced' : 'text-dim',
                                )}
                              >
                                {aiConfig.supportsVision ? tr('已开启', 'On') : tr('仅文本', 'Text Only')}
                              </Text>
                            </PressableRow>

                            {/* 超时时间档位 */}
                            <View className="gap-1.5">
                              <Text className="text-[10px] text-dim">
                                {tr(
                                  `请求超时（当前 ${Math.round(aiConfig.timeoutMs / 1000)} 秒）`,
                                  `Request Timeout (${Math.round(aiConfig.timeoutMs / 1000)}s)`,
                                )}
                              </Text>
                              <View className="flex-row flex-wrap gap-1.5">
                                {([15000, 25000, 45000, 60000] as const).map((ms) => (
                                  <Pill
                                    key={ms}
                                    label={`${ms / 1000}s`}
                                    active={aiConfig.timeoutMs === ms}
                                    onPress={() => setAiConfig((s) => ({ ...s, timeoutMs: ms }))}
                                  />
                                ))}
                              </View>
                            </View>

                            {/* 识图清晰度 */}
                            <View className="gap-1.5">
                              <Text className="text-[10px] text-dim">
                                {tr('图片清晰度（Vision Detail）', 'Vision Detail')}
                              </Text>
                              <View className="flex-row flex-wrap gap-1.5">
                                {(
                                  [
                                    { id: 'auto', label: tr('自动 Auto', 'Auto') },
                                    { id: 'low', label: tr('省流 Low', 'Low') },
                                    { id: 'high', label: tr('高清 High', 'High') },
                                  ] as readonly { id: AiVisionDetail; label: string }[]
                                ).map((opt) => (
                                  <Pill
                                    key={opt.id}
                                    label={opt.label}
                                    active={aiConfig.visionDetail === opt.id}
                                    onPress={() =>
                                      setAiConfig((s) => ({ ...s, visionDetail: opt.id }))
                                    }
                                  />
                                ))}
                              </View>
                            </View>

                            {/* 温度与 Max Tokens */}
                            <View className="gap-1.5">
                              <Text className="text-[10px] text-dim">
                                {tr(
                                  `采样温度（当前 ${aiConfig.temperature.toFixed(1)}） · 最大输出 ${aiConfig.maxTokens} tokens`,
                                  `Temperature (${aiConfig.temperature.toFixed(1)}) · Max ${aiConfig.maxTokens} tokens`,
                                )}
                              </Text>
                              <View className="flex-row flex-wrap gap-1.5">
                                {([0, 0.2, 0.5] as const).map((temp) => (
                                  <Pill
                                    key={`t-${temp}`}
                                    label={`T=${temp.toFixed(1)}`}
                                    active={Math.abs(aiConfig.temperature - temp) < 0.01}
                                    onPress={() =>
                                      setAiConfig((s) => ({ ...s, temperature: temp }))
                                    }
                                  />
                                ))}
                                {([600, 900, 1500] as const).map((tok) => (
                                  <Pill
                                    key={`m-${tok}`}
                                    label={`${tok} tok`}
                                    active={aiConfig.maxTokens === tok}
                                    onPress={() =>
                                      setAiConfig((s) => ({ ...s, maxTokens: tok }))
                                    }
                                  />
                                ))}
                              </View>
                            </View>

                            {/* 吧台自定义提示词补充 */}
                            <View className="gap-1">
                              <Text className="text-[10px] text-dim">
                                {tr(
                                  '自定义品鉴偏好提示（可选，限 300 字）',
                                  'Custom Tasting Prompt Hint (optional, max 300 chars)',
                                )}
                              </Text>
                              <TextInput
                                value={aiConfig.extraPromptHint}
                                onChangeText={(extraPromptHint) =>
                                  setAiConfig((s) => ({
                                    ...s,
                                    extraPromptHint: extraPromptHint.slice(0, 300),
                                  }))
                                }
                                placeholder={tr(
                                  '如：优先采用中国大陆酒吧常用译名，重点关注泥煤与桶陈风味',
                                  'e.g. Emphasize peat, barrel finish, and botanicals',
                                )}
                                placeholderTextColor={c.faint}
                                selectionColor={c.accent}
                                multiline
                                className="min-h-[56px] rounded-xl border border-veil/10 bg-veil/[0.03] px-3 py-2 text-[12px] text-ink"
                              />
                            </View>
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    <PressableRow
                      onPress={() =>
                        setAiConfig((s) => ({
                          ...s,
                          enablePublicFallback: !s.enablePublicFallback,
                        }))
                      }
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: aiConfig.enablePublicFallback }}
                      className="min-h-[44px] flex-row items-center justify-between rounded-xl border border-veil/10 bg-veil/[0.02] px-3 py-2"
                    >
                      <Text className="flex-1 text-[11px] text-soft">
                        {tr(
                          'AI 未配置或超时时自动用公开库（Open Food Facts + Wikipedia）兜底',
                          'Fall back to public DBs (Open Food Facts + Wikipedia) if AI is unavailable',
                        )}
                      </Text>
                      <Text
                        className={cx(
                          'ml-2 text-[11px] font-bold',
                          aiConfig.enablePublicFallback ? 'text-balanced' : 'text-dim',
                        )}
                      >
                        {aiConfig.enablePublicFallback ? tr('已开启', 'On') : tr('已关闭', 'Off')}
                      </Text>
                    </PressableRow>

                    {/* 连通性测试结果回显 */}
                    {probeResult ? (
                      <View
                        className={cx(
                          'gap-1 rounded-xl border px-3 py-2.5',
                          probeResult.ok
                            ? 'border-balanced/45 bg-balanced/[0.10]'
                            : 'border-too-sour/45 bg-too-sour/[0.10]',
                        )}
                      >
                        <Text
                          className={cx(
                            'text-[11px] font-semibold leading-4',
                            probeResult.ok ? 'text-balanced' : 'text-too-sour',
                          )}
                        >
                          {probeResult.ok ? '✓ ' : '✗ '}
                          {probeResult.message}
                        </Text>
                        {probeResult.suggestion ? (
                          <Text className="text-[10px] leading-4 text-muted">
                            {probeResult.suggestion}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}

                    <View className="flex-row gap-2 pt-1">
                      {aiConfig.preset !== 'free_only' ? (
                        <PressableRow
                          onPress={() => void handleTestConnection()}
                          disabled={testingLlm || busy}
                          testID="llm-test-connection"
                          accessibilityRole="button"
                          className={cx(
                            'h-12 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-3',
                            (testingLlm || busy) && 'opacity-50',
                          )}
                        >
                          <Text className="text-[12px] font-bold text-accent">
                            {testingLlm ? tr('测试中…', 'Testing…') : tr('⚡ 测试连通', '⚡ Test')}
                          </Text>
                        </PressableRow>
                      ) : null}

                      <PressableRow
                        onPress={() => void handleSaveConfig()}
                        disabled={testingLlm}
                        testID="llm-save-config"
                        accessibilityRole="button"
                        className="h-12 flex-1 items-center justify-center rounded-xl bg-accent"
                      >
                        <Text className="text-[12px] font-bold text-on-accent">
                          {tr('保存配置', 'Save Config')}
                        </Text>
                      </PressableRow>

                      <PressableRow
                        onPress={() => void handleClearConfig()}
                        disabled={testingLlm}
                        accessibilityRole="button"
                        className="h-12 items-center justify-center rounded-xl border border-veil/10 px-3"
                      >
                        <Text className="text-[11px] text-muted">{tr('重置', 'Reset')}</Text>
                      </PressableRow>
                    </View>
                  </View>
                ) : null}

                {configNote ? (
                  <Text className="text-[10px] text-balanced">{configNote}</Text>
                ) : null}
              </View>

              {/* 加载中指示 */}
              {lookingUp ? (
                <View className="flex-row items-center justify-center gap-2.5 rounded-2xl border border-accent/30 bg-accent/[0.06] p-4">
                  <ActivityIndicator color={c.accent} size="small" />
                  <Text className="text-[12px] font-semibold text-accent">
                    {tr(
                      '正在识别酒款并解构香气分子与理化参数…',
                      'Analyzing bottle, aroma molecules & physicochemical specs…',
                    )}
                  </Text>
                </View>
              ) : null}

              {/* 成功横幅 */}
              {savedBanner ? (
                <View className="rounded-2xl border border-balanced/45 bg-balanced/[0.10] p-3.5">
                  <Text className="text-[12px] font-semibold leading-5 text-balanced">
                    ✓ {savedBanner}
                  </Text>
                </View>
              ) : null}

              {/* 提示与错误 */}
              {notice ? (
                <View className="rounded-2xl border border-too-sweet/35 bg-too-sweet/[0.08] p-3">
                  <Text className="text-[11px] leading-4 text-too-sweet">{notice}</Text>
                </View>
              ) : null}

              {error ? (
                <View className="rounded-2xl border border-too-sour/40 bg-too-sour/[0.10] p-3">
                  <Text className="text-[11px] leading-4 text-too-sour">{error}</Text>
                </View>
              ) : null}

              {/* 2. 本地已有库命中（防重复建档，支持一键上架） */}
              {localMatches.length > 0 ? (
                <View className="gap-2.5 rounded-2xl border border-balanced/35 bg-surface/90 p-4">
                  <View className="flex-row items-center justify-between">
                    <Eyebrow>
                      {tr('本地原料库已有匹配 · 无需重复建档', 'Matched in Local Library')}
                    </Eyebrow>
                    <Mono className="text-[10px] text-balanced">
                      {tr(`${localMatches.length} 条`, `${localMatches.length} match${localMatches.length === 1 ? '' : 'es'}`)}
                    </Mono>
                  </View>
                  <Text className="text-[10px] leading-4 text-muted">
                    {tr(
                      '本地 249+ 酒款库中已包含以下酒款及完整风味分子参数，可直接上架到「我的酒架」：',
                      'Already in your local ingredient library with complete specs — add directly to My Shelf:',
                    )}
                  </Text>

                  {localMatches.map((m) => {
                    const onShelf = shelfSet.has(m.ingredient.id);
                    return (
                      <View
                        key={m.ingredient.id}
                        className="flex-row items-center justify-between gap-3 rounded-xl border border-veil/10 bg-veil/[0.03] p-3"
                      >
                        <View className="flex-1 gap-0.5">
                          <View className="flex-row items-center gap-1.5">
                            <Text className="text-[14px] font-bold text-ink">
                              {getIngredientName(m.ingredient, locale)}
                            </Text>
                            {m.exact ? (
                              <View className="rounded-full border border-balanced/50 bg-balanced/15 px-1.5 py-0.5">
                                <Text className="text-[9px] font-bold text-balanced">
                                  {tr('精确同名', 'Exact')}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          {!isEn && m.ingredient.nameEn ? (
                            <Text className="text-[11px] text-dim">{m.ingredient.nameEn}</Text>
                          ) : null}
                          <Mono className="text-[10px] text-muted">
                            {formatCatPath(m.ingredient)} · {m.ingredient.abv}% ABV · Brix{' '}
                            {m.ingredient.brix} ·{' '}
                            {tr(
                              `${m.ingredient.aromaTags.length} 个风味分子`,
                              `${m.ingredient.aromaTags.length} aroma tags`,
                            )}
                          </Mono>
                        </View>

                        <PressableRow
                          onPress={() => void handleActivateExisting(m.ingredient)}
                          disabled={onShelf || busy}
                          className={cx(
                            'h-9 items-center justify-center rounded-xl border px-3',
                            onShelf
                              ? 'border-balanced/45 bg-balanced/[0.10]'
                              : 'border-accent/55 bg-accent/15',
                          )}
                        >
                          <Text
                            className={cx(
                              'text-[11px] font-bold',
                              onShelf ? 'text-balanced' : 'text-accent',
                            )}
                          >
                            {onShelf ? tr('✓ 已在酒架', '✓ On Shelf') : tr('＋ 直接上架', '＋ Add')}
                          </Text>
                        </PressableRow>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {/* 3. 联网识别与风味物质分类预览卡片 */}
              {enriched ? (
                <View className="gap-4 rounded-2xl border border-accent/40 bg-surface/90 p-4">
                  <View className="flex-row items-start justify-between gap-2">
                    <View className="flex-1 gap-1">
                      <Eyebrow>{tr('识别与风味解构结果', 'Scan & Flavor Breakdown')}</Eyebrow>
                      <Text className="text-[20px] font-bold text-ink">
                        {getIngredientName(enriched.draft, locale)}
                      </Text>
                      {!isEn && enriched.draft.nameEn ? (
                        <Text className="text-[12px] text-dim">{enriched.draft.nameEn}</Text>
                      ) : null}
                    </View>
                    <View className="rounded-full border border-accent/45 bg-accent/10 px-2.5 py-1">
                      <Text className="text-[10px] font-bold text-accent">
                        {formatCatPath(enriched.draft)}
                      </Text>
                    </View>
                  </View>

                  {channelLabel ? (
                    <Text className="text-[10px] text-dim">
                      {tr('数据来源：', 'Source: ')}
                      {channelLabel} · {tr('置信度', 'Confidence')}{' '}
                      {Math.round((enriched.draft.provenance?.confidence ?? 0.75) * 100)}%
                    </Text>
                  ) : null}

                  {/* 理化参数四格 */}
                  <View className="flex-row flex-wrap gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
                    <MetricCell label={tr('ABV 酒精度', 'ABV')} value={`${enriched.draft.abv}%`} accent />
                    <MetricCell label={tr('Brix 糖度', 'Brix')} value={`${enriched.draft.brix}%`} />
                    <MetricCell label={tr('TA 总酸', 'TA')} value={`${enriched.draft.ta}%`} />
                    <MetricCell label={tr('ρ 密度', 'Density')} value={`${enriched.draft.density}`} />
                    {enriched.draft.bitterness ? (
                      <MetricCell label={tr('苦度', 'Bitter')} value={`${enriched.draft.bitterness}`} />
                    ) : null}
                  </View>

                  {/* 风味物质分类（按 10 大风味家族聚合） */}
                  <View className="gap-2.5">
                    <Eyebrow>{tr('风味物质分类（按香气家族归类）', 'Aroma Molecules by Family')}</Eyebrow>
                    {enriched.familyGroups.length === 0 ? (
                      <Text className="text-[11px] text-dim">
                        {tr(
                          '未提取到特定香气分子，可点下方「带入编辑表单微调」手动勾选标签。',
                          'No specific aroma molecules extracted. Tap "Edit in Form" below to add tags manually.',
                        )}
                      </Text>
                    ) : (
                      enriched.familyGroups.map((group) => {
                        const tone = familyColor(group.family);
                        return (
                          <View
                            key={group.family}
                            className="gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] p-3"
                          >
                            <View className="flex-row items-center gap-2">
                              <View
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: tone }}
                              />
                              <Text className="text-[12px] font-bold" style={{ color: tone }}>
                                {isEn ? group.familyEn : group.familyZh}
                              </Text>
                              {!isEn ? (
                                <Text className="text-[10px] text-dim">{group.familyEn}</Text>
                              ) : null}
                            </View>

                            <View className="flex-row flex-wrap gap-1.5">
                              {group.builtinTags.map((tag: AromaTagDefinition) => (
                                <View
                                  key={tag.id}
                                  className="rounded-full border px-2.5 py-1"
                                  style={{
                                    borderColor: `${tone}55`,
                                    backgroundColor: `${tone}15`,
                                  }}
                                >
                                  <Text
                                    className="text-[11px] font-semibold"
                                    style={{ color: tone }}
                                  >
                                    {isEn ? (
                                      tag.en
                                    ) : (
                                      <>
                                        {tag.zh} <Text className="text-[10px] text-dim">{tag.en}</Text>
                                      </>
                                    )}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          </View>
                        );
                      })
                    )}

                    {/* AI 建议新增的稀有风味标签（可点按勾选是否纳入自定义标签库） */}
                    {enriched.suggestedCustomTags.length > 0 ? (
                      <View className="gap-2 rounded-xl border border-spirit-forward/35 bg-spirit-forward/[0.07] p-3">
                        <Text className="text-[11px] font-bold text-spirit-forward">
                          {tr(
                            '✨ 发现内置库未收录的特征风味分子（点按可选择是否一并建入标签库）：',
                            '✨ Suggested new aroma tags (tap to toggle adoption):',
                          )}
                        </Text>
                        <View className="flex-row flex-wrap gap-1.5">
                          {enriched.suggestedCustomTags.map((tag) => {
                            const selected = adoptedNewTagIds.has(tag.id);
                            const famColor = familyColor(tag.family);
                            return (
                              <PressableRow
                                key={tag.id}
                                onPress={() => toggleSuggestedTag(tag.id)}
                                className={cx(
                                  'rounded-full border px-2.5 py-1',
                                  selected ? 'bg-spirit-forward/20' : 'opacity-45',
                                )}
                              >
                                <Text className="text-[11px] font-semibold text-ink">
                                  {selected ? '✓ ' : '+ '}
                                  {isEn ? tag.en : `${tag.zh} (${tag.en})`} ·{' '}
                                  <Text style={{ color: famColor }}>
                                    {getAromaFamilyLabel(tag.family, locale)}
                                  </Text>
                                </Text>
                              </PressableRow>
                            );
                          })}
                        </View>
                      </View>
                    ) : null}
                  </View>

                  {/* 品鉴笔记与物理推导说明 */}
                  {enriched.draft.notes ? (
                    <View className="gap-1 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
                      <Text className="text-[10px] font-semibold text-dim">
                        {tr('品鉴与推导备注', 'Tasting & Estimation Notes')}
                      </Text>
                      <Text className="text-[11px] leading-4 text-muted">
                        {enriched.draft.notes}
                      </Text>
                    </View>
                  ) : null}

                  <DashedLine />

                  {/* 入库动作按钮 */}
                  <View className="gap-2.5">
                    <View style={glow(c.accent, 16, 0.32)}>
                      <PressableRow
                        onPress={() => void handleSaveAndShelf()}
                        disabled={busy}
                        testID="scan-save-and-shelf"
                        accessibilityRole="button"
                        className={cx(
                          'h-12 items-center justify-center rounded-2xl bg-accent',
                          busy && 'opacity-50',
                        )}
                      >
                        <Text className="text-[14px] font-bold text-on-accent">
                          {saving
                            ? tr('正在入库上架…', 'Saving…')
                            : tr('✓ 保存新原料并直接上架到我的酒架', '✓ Save & Add to My Shelf')}
                        </Text>
                      </PressableRow>
                    </View>

                    {onOpenInForm ? (
                      <PressableRow
                        onPress={() => void handleOpenInForm()}
                        disabled={busy}
                        testID="scan-open-in-form"
                        accessibilityRole="button"
                        className={cx(
                          'h-11 items-center justify-center rounded-2xl border border-accent/45 bg-accent/[0.08]',
                          busy && 'opacity-50',
                        )}
                      >
                        <Text className="text-[12px] font-bold text-accent">
                          {tr('✎ 带入编辑表单微调参数后再存', '✎ Fine-Tune in Editor Form')}
                        </Text>
                      </PressableRow>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function MetricCell({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}): React.JSX.Element {
  return (
    <View className="min-w-[68px] flex-1 gap-0.5">
      <Text className="text-[10px] text-dim">{label}</Text>
      <Mono className={cx('text-[14px] font-bold', accent ? 'text-accent' : 'text-ink')}>
        {value}
      </Mono>
    </View>
  );
}
