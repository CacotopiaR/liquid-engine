/**
 * ForkRecipeModal —— 一键派生新版本抽屉弹窗（OLED 暗光规范）。
 *
 * 交互：
 *   1. 支持自定义 `versionLabel` 与选择 `variantType`（classic / house / experiment / batch）。
 *   2. 可选修改派生后的酒款显示名（默认沿用父版本名称，同家族内靠 versionLabel 区分）。
 *   3. 所有按钮热区 >= 48dp、间距 >= 8dp，Modal 内显式注入 `vars(theme.vars)`。
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { vars } from 'nativewind';
import type { ForkRecipeInput, Recipe, RecipeVariantType } from '@liquid/types';
import { RECIPE_VARIANT_TYPES } from '@liquid/types';
import { resolveVersionLabel, suggestNextVersionLabel } from '@liquid/core';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';
import { getVariantTypeLabel, useI18n } from '../i18n';
import { splitBilingualRecipeName } from '../utils/recipeDisplay';
import { useAppInsets } from './safeArea';
import { cx, PressableRow } from './liquid';

export interface ForkRecipeModalProps {
  parentRecipe: Recipe | null;
  familyVariants: readonly Recipe[];
  visible: boolean;
  onClose: () => void;
  onConfirm: (input: ForkRecipeInput) => Promise<void>;
}

const VARIANT_HINTS: Readonly<Record<RecipeVariantType, { zh: string; en: string }>> = {
  classic: { zh: '标准基准', en: 'Benchmark' },
  house: { zh: '店内出品', en: 'House pour' },
  experiment: { zh: '研发试错', en: 'R&D trial' },
  batch: { zh: '预调装瓶', en: 'Pre-batch' },
};

export function ForkRecipeModal({
  parentRecipe,
  familyVariants,
  visible,
  onClose,
  onConfirm,
}: ForkRecipeModalProps): React.JSX.Element {
  const { theme } = useTheme();
  const c = useThemeColors();
  const { locale, tr } = useI18n();
  const insets = useAppInsets();

  const [variantType, setVariantType] = useState<RecipeVariantType>('house');
  const [versionLabel, setVersionLabel] = useState('');
  const [labelEdited, setLabelEdited] = useState(false);
  const [recipeName, setRecipeName] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !parentRecipe) return;
    const initialType: RecipeVariantType = 'house';
    setVariantType(initialType);
    setVersionLabel(suggestNextVersionLabel(familyVariants, initialType, locale));
    setLabelEdited(false);
    setRecipeName(parentRecipe.name);
    setBusy(false);
    setErrorText(null);
  }, [visible, parentRecipe, familyVariants, locale]);

  if (!parentRecipe) {
    return <></>;
  }

  const parentTitle = splitBilingualRecipeName(parentRecipe.name, locale).primary;

  const handleSelectType = (nextType: RecipeVariantType): void => {
    setVariantType(nextType);
    if (!labelEdited) {
      setVersionLabel(suggestNextVersionLabel(familyVariants, nextType, locale));
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (busy) return;
    const cleanLabel = versionLabel.trim();
    if (cleanLabel.length === 0) {
      setErrorText(
        tr(
          '请填写新版本标签（例如 House v2 或 奶洗实验）',
          'Please enter a version label (e.g. House v2 or Milk Wash Trial)',
        ),
      );
      return;
    }
    setBusy(true);
    setErrorText(null);
    try {
      await onConfirm({
        versionLabel: cleanLabel,
        variantType,
        name: recipeName.trim() || parentRecipe.name,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : tr('派生失败，请重试', 'Fork failed. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View style={vars(theme.vars)} className="flex-1 justify-end bg-black/75">
        <Pressable
          className="flex-1"
          onPress={() => {
            if (!busy) onClose();
          }}
          accessibilityLabel={tr('关闭派生弹窗', 'Close fork modal')}
        />

        <View
          className="gap-4 rounded-t-3xl border-t border-veil/15 bg-surface px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom + 12, 24) }}
        >
          <View className="h-1 w-10 self-center rounded-full bg-veil/20" />

          <View className="gap-1">
            <Text className="text-[10px] font-semibold uppercase tracking-[2px] text-accent/80">
              Fork New Variant
            </Text>
            <Text className="text-[20px] font-bold text-ink">
              {tr('Fork 派生新版本', 'Fork New Variant')}
            </Text>
            <Text className="text-[12px] text-muted">
              {tr(
                `基于「${parentTitle} · ${resolveVersionLabel(parentRecipe, locale)}」创建同家族子版本，创建后将立即进入编辑页。`,
                `Create a child variant in the same family from "${parentTitle} · ${resolveVersionLabel(parentRecipe, locale)}" and open the editor.`,
              )}
            </Text>
          </View>

          <View className="gap-2">
            <Text className="text-[11px] font-semibold text-soft">
              {tr('版本类型（variantType）', 'Variant Type')}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {RECIPE_VARIANT_TYPES.map((vt) => {
                const active = variantType === vt;
                return (
                  <PressableRow
                    key={vt}
                    onPress={() => handleSelectType(vt)}
                    testID={`fork-type-${vt}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className={cx(
                      'min-h-[48px] min-w-[46%] flex-1 items-center justify-center rounded-xl border px-3 py-2',
                      active
                        ? 'border-accent/70 bg-accent/15'
                        : 'border-veil/10 bg-veil/[0.03]',
                    )}
                  >
                    <Text
                      className={cx(
                        'text-[13px] font-bold',
                        active ? 'text-accent' : 'text-ink',
                      )}
                    >
                      {getVariantTypeLabel(vt, locale)}
                    </Text>
                    <Text className={cx('text-[10px]', active ? 'text-accent/80' : 'text-dim')}>
                      {tr(VARIANT_HINTS[vt].zh, VARIANT_HINTS[vt].en)}
                    </Text>
                  </PressableRow>
                );
              })}
            </View>
          </View>

          <View className="gap-1.5">
            <Text className="text-[11px] font-semibold text-soft">
              {tr('版本标签（versionLabel）', 'Version Label')}
            </Text>
            <TextInput
              value={versionLabel}
              onChangeText={(text) => {
                setVersionLabel(text);
                setLabelEdited(true);
                if (errorText) setErrorText(null);
              }}
              placeholder={tr('如 House v2、烟熏实验、5L 预调', 'e.g. House v2, Smoked Trial, 5L Batch')}
              placeholderTextColor={c.faint}
              selectionColor={c.accent}
              testID="fork-version-label-input"
              className="h-12 rounded-xl border border-veil/15 bg-veil/[0.03] px-3.5 text-[14px] text-ink"
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-[11px] font-semibold text-soft">
              {tr('酒款名称（可选，默认沿用父版本）', 'Recipe Name (optional, defaults to parent)')}
            </Text>
            <TextInput
              value={recipeName}
              onChangeText={setRecipeName}
              placeholder={parentTitle}
              placeholderTextColor={c.faint}
              selectionColor={c.accent}
              testID="fork-recipe-name-input"
              className="h-12 rounded-xl border border-veil/10 bg-veil/[0.03] px-3.5 text-[14px] text-ink"
            />
          </View>

          {errorText ? (
            <Text className="text-[12px] font-semibold text-too-sour">{errorText}</Text>
          ) : null}

          <View className="mt-1 flex-row gap-2.5">
            <PressableRow
              onPress={onClose}
              disabled={busy}
              testID="fork-cancel"
              accessibilityRole="button"
              className={cx(
                'min-h-[52px] min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3',
                busy && 'opacity-45',
              )}
            >
              <Text className="text-[14px] font-semibold text-muted" numberOfLines={1}>
                {tr('取消', 'Cancel')}
              </Text>
            </PressableRow>

            <PressableRow
              onPress={() => void handleSubmit()}
              disabled={busy}
              testID="fork-confirm"
              accessibilityRole="button"
              className={cx(
                'min-h-[52px] min-w-0 flex-[1.6] flex-row items-center justify-center gap-2 rounded-xl bg-accent px-3',
                busy && 'opacity-60',
              )}
            >
              {busy ? <ActivityIndicator size="small" color={c.onAccent} /> : null}
              <Text className="text-[13px] font-bold text-on-accent" numberOfLines={1}>
                {busy
                  ? tr('正在派生…', 'Forking…')
                  : tr('⑂ 创建子版本并编辑', '⑂ Fork & Edit')}
              </Text>
            </PressableRow>
          </View>
        </View>
      </View>
    </Modal>
  );
}
