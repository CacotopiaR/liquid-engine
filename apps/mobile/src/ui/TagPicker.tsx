/**
 * 风味标签选择器 —— 中英双语，支持用户自建标签。
 *
 * 设计取舍：
 *   - 标签按**家族**分组折叠，不一次性倒出 80 个（吧台屏幕上滚不完）
 *   - 每个标签中英并排显示：`柠檬烯 Limonene`
 *     因为调酒师看中文，而配方交流 / 进口原料标签常是英文
 *   - 已选标签永远置顶，方便核对
 *   - 找不到想要的 → 直接在同一个面板里新建，不跳页
 */

import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { AromaFamily, AromaTagDefinition } from '@liquid/types';
import { AROMA_FAMILY_ORDER, createCustomTag, tagsByFamily, validateCustomTag } from '@liquid/core';
import { makePalette, radius, spacing, typography } from '../theme/tokens';
import { usePalette } from '../theme/ThemeProvider';
import { getAromaFamilyLabel, getAromaTagNote, useI18n } from '../i18n';
import { useFamilyColor } from './FlavorWeb';

interface ChipOption<T extends string> {
  value: T;
  label: string;
}

export function TagPicker({
  /** 已选中的标签 id */
  selected,
  onChange,
  /** 内置 + 自定义的合并注册表 */
  registry,
  /** 用户已自定义的标签（用于查重与「我的标签」分组） */
  customTags,
  onAddCustomTag,
  onDeleteCustomTag,
  /** 折叠还是展开：原料编辑页默认展开分组 */
  compact = false,
  /** 受控的新建标签表单展开态（供外层拦截安卓返回键先收起新建面板） */
  creating: controlledCreating,
  onCreatingChange,
}: {
  selected: readonly string[];
  onChange: (next: string[]) => void;
  registry: ReadonlyMap<string, AromaTagDefinition>;
  customTags: readonly AromaTagDefinition[];
  onAddCustomTag: (tag: AromaTagDefinition) => void;
  onDeleteCustomTag?: (id: string) => void;
  compact?: boolean;
  creating?: boolean;
  onCreatingChange?: (creating: boolean) => void;
}): React.JSX.Element {
  const styles = useStyles();
  const palette = usePalette();
  const familyColor = useFamilyColor();
  const { locale, tr } = useI18n();
  const [expandedFamily, setExpandedFamily] = useState<AromaFamily | null>(
    compact ? null : 'citrus',
  );
  const [internalCreating, setInternalCreating] = useState(false);
  const creating = controlledCreating ?? internalCreating;
  const setCreating = (next: boolean): void => {
    setInternalCreating(next);
    onCreatingChange?.(next);
  };

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const grouped = useMemo(() => tagsByFamily(registry), [registry]);

  const toggle = (id: string): void => {
    if (selectedSet.has(id)) {
      onChange(selected.filter((t) => t !== id));
    } else {
      onChange([...selected, id]);
    }
  };

  const selectedDefs = selected
    .map((id) => registry.get(id))
    .filter((t): t is AromaTagDefinition => t !== undefined);

  return (
    <View style={styles.root}>
      {/* —— 已选 —— */}
      <View style={styles.section}>
        <Text style={[styles.caption, styles.sectionLabel]}>
          {tr('已选', 'Selected')} {selected.length > 0 ? `(${selected.length})` : ''}
        </Text>
        {selectedDefs.length === 0 ? (
          <Text style={[styles.caption, styles.emptyHint]}>
            {tr('还没有选择任何风味标签', 'No aroma tags selected yet')}
          </Text>
        ) : (
          <View style={styles.wrap}>
            {selectedDefs.map((tag) => (
              <TagChip key={tag.id} tag={tag} active onPress={() => toggle(tag.id)} />
            ))}
          </View>
        )}
      </View>

      {/* —— 我的标签 —— */}
      {customTags.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.caption, styles.sectionLabel]}>
            {tr(`我的标签 (${customTags.length})`, `My Tags (${customTags.length})`)}
          </Text>
          <View style={styles.wrap}>
            {customTags.map((tag) => (
              <TagChip
                key={tag.id}
                tag={tag}
                active={selectedSet.has(tag.id)}
                onPress={() => toggle(tag.id)}
                onLongPress={onDeleteCustomTag ? () => onDeleteCustomTag(tag.id) : undefined}
                custom
              />
            ))}
          </View>
          {onDeleteCustomTag ? (
            <Text style={[styles.caption, styles.hint]}>
              {tr(
                '长按自定义标签可删除（会同时从所有原料上摘掉）',
                'Long-press a custom tag to delete it (also removes it from ingredients)',
              )}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.divider} />

      {/* —— 内置标签，按家族折叠 —— */}
      <View style={styles.section}>
        <Text style={[styles.caption, styles.sectionLabel]}>
          {tr('风味分子库 · 按家族浏览', 'Aroma Lexicon · Browse by Family')}
        </Text>
        <View style={styles.familyTabs}>
          {AROMA_FAMILY_ORDER.map((family) => {
            const color = familyColor(family);
            const active = expandedFamily === family;
            const count = grouped.get(family)?.length ?? 0;
            return (
              <Pressable
                key={family}
                onPress={() => setExpandedFamily(active ? null : family)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.familyTab,
                  active && { borderColor: color, backgroundColor: palette.surfaceRaised },
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.familyDot, { backgroundColor: color }]} />
                <Text style={[styles.familyLabel, active && { color }]}>
                  {getAromaFamilyLabel(family, locale)}
                </Text>
                <Text style={styles.familyCount}>{count}</Text>
              </Pressable>
            );
          })}
        </View>

        {expandedFamily ? (
          <View style={styles.wrap}>
            {(grouped.get(expandedFamily) ?? []).map((tag) => (
              <TagChip
                key={tag.id}
                tag={tag}
                active={selectedSet.has(tag.id)}
                onPress={() => toggle(tag.id)}
                showNote
              />
            ))}
          </View>
        ) : (
          <Text style={[styles.caption, styles.emptyHint]}>
            {tr('点上面的家族展开', 'Tap a family above to expand')}
          </Text>
        )}
      </View>

      <View style={styles.divider} />

      {/* —— 自建标签 —— */}
      {creating ? (
        <NewTagForm
          existingCustom={customTags}
          onCancel={() => setCreating(false)}
          onCreate={(tag) => {
            onAddCustomTag(tag);
            if (!selectedSet.has(tag.id)) onChange([...selected, tag.id]);
            setCreating(false);
          }}
        />
      ) : (
        <LocalButton
          label={tr('＋ 新建风味标签', '＋ New Aroma Tag')}
          variant="secondary"
          onPress={() => setCreating(true)}
        />
      )}
    </View>
  );
}

// ———————————————————— 单个标签 ————————————————————

function TagChip({
  tag,
  active,
  onPress,
  onLongPress,
  custom = false,
  showNote = false,
}: {
  tag: AromaTagDefinition;
  active: boolean;
  onPress: () => void;
  onLongPress?: (() => void) | undefined;
  custom?: boolean;
  showNote?: boolean;
}): React.JSX.Element {
  const styles = useStyles();
  const palette = usePalette();
  const resolveFamilyColor = useFamilyColor();
  const { locale, tr } = useI18n();
  const familyColor = resolveFamilyColor(tag.family);
  const note = getAromaTagNote(tag, locale);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={600}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active }}
      accessibilityLabel={locale === 'en' ? tag.en : `${tag.zh} ${tag.en}`}
      style={({ pressed }) => [
        styles.tag,
        showNote ? styles.tagWide : null,
        active && { borderColor: familyColor, backgroundColor: palette.surfaceRaised },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.tagHead}>
        <View style={[styles.tagDot, { backgroundColor: familyColor }]} />
        <Text style={[styles.tagZh, active && { color: palette.text }]} numberOfLines={1}>
          {locale === 'en' ? tag.en : tag.zh}
        </Text>
        {locale !== 'en' ? (
          <Text style={styles.tagEn} numberOfLines={1}>
            {tag.en}
          </Text>
        ) : null}
        {custom ? <Text style={styles.customMark}>{tr('自建', 'Custom')}</Text> : null}
      </View>
      {showNote && note ? (
        <Text style={styles.tagNote} numberOfLines={2}>
          {note}
        </Text>
      ) : null}
    </Pressable>
  );
}

// ———————————————————— 新建标签表单 ————————————————————

function NewTagForm({
  existingCustom,
  onCreate,
  onCancel,
}: {
  existingCustom: readonly AromaTagDefinition[];
  onCreate: (tag: AromaTagDefinition) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const styles = useStyles();
  const { locale, tr } = useI18n();
  const [zh, setZh] = useState('');
  const [en, setEn] = useState('');
  const [family, setFamily] = useState<AromaFamily>('citrus');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const familyOptions = useMemo<readonly ChipOption<AromaFamily>[]>(
    () =>
      AROMA_FAMILY_ORDER.map((f) => ({
        value: f,
        label: getAromaFamilyLabel(f, locale),
      })),
    [locale],
  );

  const submit = (): void => {
    const input =
      locale === 'en'
        ? { zh: zh.trim() || en.trim(), en, family, noteEn: note, noteZh: note }
        : { zh, en, family, noteZh: note };
    const problems = validateCustomTag(input, existingCustom, locale);
    if (problems.length > 0) {
      setErrors(problems);
      return;
    }
    setErrors([]);
    onCreate(createCustomTag(input));
  };

  return (
    <View style={styles.form}>
      <Text style={styles.formTitle}>{tr('新建风味标签', 'New Aroma Tag')}</Text>
      {locale === 'en' ? (
        <>
          <LocalTextField
            label="English Name *"
            value={en}
            onChangeText={setEn}
            placeholder="e.g. Yuzu Peel"
            hint="Automatically slugified into the tag ID for flavor graph links"
          />
          <LocalTextField
            label="Chinese Name (optional)"
            value={zh}
            onChangeText={setZh}
            placeholder="e.g. 柚子皮"
          />
        </>
      ) : (
        <>
          <LocalTextField
            label="中文名 *"
            value={zh}
            onChangeText={setZh}
            placeholder="例如：柚子皮"
            error={errors.find((e) => e.includes('中文名'))}
          />
          <LocalTextField
            label="英文名 *"
            value={en}
            onChangeText={setEn}
            placeholder="例如：Yuzu Peel"
            hint="英文名会自动转成标签 ID，用于图谱连线"
            error={errors.find((e) => e.includes('英文名'))}
          />
        </>
      )}
      <LocalChipGroup
        label={tr('风味家族 *', 'Aroma Family *')}
        options={familyOptions}
        value={family}
        onChange={setFamily}
      />
      <LocalTextField
        label={tr('闻起来像什么（可选）', 'Tasting / Aroma Note (optional)')}
        value={note}
        onChangeText={setNote}
        placeholder={tr('例如：清苦的柑橘皮、微带花香', 'e.g. Bright bitter citrus zest with floral lift')}
      />
      {errors.length > 0 ? (
        <View style={styles.errorBox}>
          {errors.map((e) => (
            <Text key={e} style={styles.errorText}>
              · {e}
            </Text>
          ))}
        </View>
      ) : null}
      <View style={styles.formActions}>
        <LocalButton label={tr('取消', 'Cancel')} variant="ghost" onPress={onCancel} style={styles.formButton} />
        <LocalButton label={tr('创建标签', 'Create Tag')} onPress={submit} style={styles.formButton} />
      </View>
    </View>
  );
}

function LocalButton({
  label,
  onPress,
  variant = 'primary',
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.btnBase,
        variant === 'primary' && styles.btnPrimary,
        variant === 'secondary' && styles.btnSecondary,
        variant === 'ghost' && styles.btnGhost,
        pressed && styles.pressed,
        style,
      ]}
    >
      <Text
        style={[
          styles.btnText,
          variant === 'primary' ? styles.btnTextPrimary : styles.btnTextMuted,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function LocalTextField({
  label,
  value,
  onChangeText,
  placeholder,
  hint,
  error,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string;
}): React.JSX.Element {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={styles.field}>
      <Text style={[styles.caption, styles.fieldLabel]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.textDim}
        selectionColor={palette.accent}
        style={[styles.input, error ? styles.inputError : null]}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      {!error && hint ? <Text style={[styles.caption, styles.hint]}>{hint}</Text> : null}
    </View>
  );
}

function LocalChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  onChange: (next: T) => void;
}): React.JSX.Element {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={[styles.caption, styles.fieldLabel]}>{label}</Text>
      <View style={styles.wrap}>
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => onChange(opt.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.chip,
                active && styles.chipActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function buildStyles(palette: ReturnType<typeof makePalette>) {
  return StyleSheet.create({
  root: { gap: spacing.md },
  section: { gap: spacing.sm },
  caption: { color: palette.textMuted, fontSize: typography.caption },
  divider: { height: 1, backgroundColor: palette.border },
  sectionLabel: { color: palette.textMuted, fontWeight: '700' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  hint: { color: palette.textDim, fontSize: typography.caption },
  emptyHint: { color: palette.textDim, fontSize: typography.caption },
  pressed: { opacity: 0.75 },
  field: { gap: spacing.xs },
  fieldLabel: { color: palette.textMuted, fontWeight: '600' },
  input: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surfaceRaised,
    color: palette.text,
    fontSize: typography.body,
  },
  inputError: { borderColor: palette.tooSweet },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surfaceRaised,
    justifyContent: 'center',
  },
  chipActive: { borderColor: palette.accent, backgroundColor: palette.surface },
  chipText: { color: palette.textMuted, fontSize: typography.caption, fontWeight: '600' },
  chipTextActive: { color: palette.accent },
  btnBase: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: { backgroundColor: palette.accent },
  btnSecondary: {
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surfaceRaised,
  },
  btnGhost: { backgroundColor: 'transparent' },
  btnText: { fontSize: typography.body, fontWeight: '700' },
  btnTextPrimary: { color: palette.onAccent },
  btnTextMuted: { color: palette.text },
  tag: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
    justifyContent: 'center',
    maxWidth: '100%',
  },
  tagWide: { width: '100%' },
  tagHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tagDot: { width: 7, height: 7, borderRadius: 4 },
  tagZh: { color: palette.textMuted, fontSize: typography.caption, fontWeight: '600' },
  tagEn: { color: palette.textDim, fontSize: typography.caption, flexShrink: 1 },
  customMark: {
    color: palette.accent,
    // 原来是 caption - 3（11pt），全仓库最小字，还在青色上，暗光下最糊。
    // 角标要小就缩外边距，字号不该低于 caption。
    fontSize: typography.caption,
    fontWeight: '700',
    marginLeft: spacing.xs,
  },
  tagNote: { color: palette.textDim, fontSize: typography.caption, marginTop: 3, lineHeight: 17 },
  familyTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  familyTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
  },
  familyDot: { width: 8, height: 8, borderRadius: 4 },
  familyLabel: { color: palette.textMuted, fontSize: typography.caption, fontWeight: '600' },
  familyCount: { color: palette.textDim, fontSize: typography.caption },
  form: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: palette.accentDim,
    backgroundColor: palette.surface,
  },
  formTitle: { color: palette.text, fontSize: typography.body, fontWeight: '700' },
  formActions: { flexDirection: 'row', gap: spacing.md },
  formButton: { flex: 1 },
  errorBox: { gap: 2 },
  errorText: { color: palette.tooSweet, fontSize: typography.caption },
  });
}

function useStyles() {
  const palette = usePalette();
  return useMemo(() => buildStyles(palette), [palette]);
}

/** 供外部渲染标签列表用（只读展示） */
export function TagPill({ tag }: { tag: AromaTagDefinition }): React.JSX.Element {
  const styles = useStyles();
  const resolveFamilyColor = useFamilyColor();
  const locale = useI18n().locale;
  const color = resolveFamilyColor(tag.family);
  return (
    <View style={[styles.tag, { borderColor: color }]}>
      <Text style={[styles.tagZh, { color }]}>
        {locale === 'en' ? (
          tag.en
        ) : (
          <>
            {tag.zh} <Text style={styles.tagEn}>{tag.en}</Text>
          </>
        )}
      </Text>
    </View>
  );
}

/** 空状态占位 */
export function NoTags(): React.JSX.Element {
  const styles = useStyles();
  const tr = useI18n().tr;
  return <Text style={[styles.caption, styles.emptyHint]}>{tr('暂无风味标签', 'No aroma tags')}</Text>;
}

/** 横向滚动容器，用于标签云 */
export function TagScroller({ children }: { children: React.ReactNode }): React.JSX.Element {
  const styles = useStyles();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wrap}>
      {children}
    </ScrollView>
  );
}