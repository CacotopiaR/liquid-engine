/**
 * LegalDocumentScreen —— 使用协议、隐私政策与开源许可离线展示页。
 *
 * 特点：
 *   - 全部条款与 MIT 许可均离线打包，断网状态下秒开完整阅读；
 *   - 支持三文档顶部一键切换、全文一键复制与安全跳转 GitHub 开源仓库；
 *   - 全部触控控件热区严格 >= 48px，响应 HMI 显示密度与字号缩放。
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { LegalDocumentId } from '@liquid/types';
import {
  copyTextToClipboard,
  openExternalUrl,
  triggerHaptic,
} from '../native/barNative';
import { legalDocumentService } from '../services/settings';
import { useI18n } from '../i18n';
import {
  useHmiMetrics,
  useSpacing,
  useTypography,
} from '../theme/ThemeProvider';
import { BackBar } from '../ui/BackBar';
import { cx, DashedLine, Eyebrow, GlassCard, Mono, PressableRow } from '../ui/liquid';

export function LegalDocumentScreen({
  initialDocId = 'terms',
  backLabel,
  onBack,
  onRegisterBack,
}: {
  initialDocId?: LegalDocumentId;
  backLabel: string;
  onBack: () => void;
  onRegisterBack?: (handler: (() => boolean) | null) => void;
}): React.JSX.Element {
  const { locale, tr } = useI18n();
  const hmi = useHmiMetrics();
  const type = useTypography();
  const sp = useSpacing();

  const [docId, setDocId] = useState<LegalDocumentId>(initialDocId);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setDocId(initialDocId);
    setStatusMessage(null);
  }, [initialDocId]);

  useEffect(() => {
    if (!onRegisterBack) return;
    onRegisterBack(() => false);
    return () => onRegisterBack(null);
  }, [onRegisterBack]);

  const docs = useMemo(() => legalDocumentService.listDocuments(locale), [locale]);
  const activeDoc = useMemo(() => legalDocumentService.getDocument(docId, locale), [docId, locale]);
  const ossNotices = useMemo(() => legalDocumentService.getOpenSourceNotices(locale), [locale]);

  const handleCopyDoc = useCallback(async () => {
    const plainText = legalDocumentService.formatDocumentPlainText(docId, locale);
    const copied = await copyTextToClipboard(plainText);
    if (copied) {
      triggerHaptic('step_done');
      setStatusMessage(
        tr(
          `已复制「${activeDoc.title}」全文至剪贴板。`,
          `Copied "${activeDoc.title}" to clipboard.`,
        ),
      );
    } else {
      triggerHaptic('warning');
      setStatusMessage(
        tr(
          '当前环境无法直接写入剪贴板，请长按正文手动选择复制。',
          'Clipboard unavailable in this runtime. Long-press the text to copy manually.',
        ),
      );
    }
  }, [activeDoc.title, docId, locale, tr]);

  const handleOpenExternal = useCallback(
    async (url: string) => {
      triggerHaptic('tap');
      const ok = await openExternalUrl(url);
      if (!ok) {
        setStatusMessage(
          tr(`未能拉起浏览器，请手动访问：${url}`, `Could not open browser. Visit: ${url}`),
        );
      }
    },
    [tr],
  );

  return (
    <ScrollView
      className="flex-1 bg-bg"
      contentContainerStyle={{
        paddingHorizontal: sp.lg,
        paddingTop: sp.lg,
        paddingBottom: 56,
        gap: sp.md + 2,
      }}
    >
      <BackBar label={backLabel || tr('返回设置', 'Back to Settings')} title={activeDoc.title} onBack={onBack} />

      {/* 三文档快速切换标签 */}
      <View className="flex-row gap-2">
        {docs.map((doc) => {
          const active = doc.id === docId;
          return (
            <PressableRow
              key={doc.id}
              onPress={() => {
                setDocId(doc.id);
                setStatusMessage(null);
                triggerHaptic('tap');
              }}
              testID={`legal-tab-${doc.id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={{ minHeight: hmi.minTouchTargetPx }}
              className={cx(
                'min-w-0 flex-1 items-center justify-center rounded-xl border px-2',
                active ? 'border-accent bg-accent/15' : 'border-line bg-surface',
              )}
            >
              <Text
                className={cx('font-semibold', active ? 'text-accent' : 'text-soft')}
                style={{ fontSize: type.caption }}
                numberOfLines={1}
              >
                {doc.id === 'license' ? tr('开源许可', 'License') : doc.title}
              </Text>
            </PressableRow>
          );
        })}
      </View>

      {statusMessage ? (
        <View
          className="rounded-xl border border-accent/40 bg-accent/10"
          style={{ paddingHorizontal: sp.md, paddingVertical: sp.sm + 2 }}
        >
          <Text className="text-ink" style={{ fontSize: type.caption, lineHeight: type.caption + 6 }}>
            {statusMessage}
          </Text>
        </View>
      ) : null}

      {/* 文档主体 */}
      <GlassCard>
        <View className="gap-3">
          <View className="gap-1">
            <Eyebrow>Offline Legal Document</Eyebrow>
            <Text className="font-bold text-ink" style={{ fontSize: type.title }}>
              {activeDoc.title}
            </Text>
            <Text className="text-muted" style={{ fontSize: type.caption, lineHeight: type.caption + 5 }}>
              {activeDoc.subtitle}
            </Text>
            <Mono className="mt-1 text-dim" style={{ fontSize: type.caption - 1 }}>
              {tr(
                `版本 ${activeDoc.version} · 更新日期 ${activeDoc.effectiveDate}`,
                `Version ${activeDoc.version} · Effective ${activeDoc.effectiveDate}`,
              )}
            </Mono>
          </View>

          <DashedLine />

          <View className="gap-4">
            {activeDoc.sections.map((section) => (
              <View key={section.heading} className="gap-1.5">
                <Text className="font-bold text-ink" style={{ fontSize: type.subtitle - 1 }}>
                  {section.heading}
                </Text>
                {section.paragraphs.map((paragraph, index) => (
                  <Text
                    key={`${section.heading}-${index}`}
                    selectable
                    className="text-soft"
                    style={{ fontSize: type.body - 1, lineHeight: type.body + 7 }}
                  >
                    {paragraph}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </View>
      </GlassCard>

      {/* 开源许可页专属：核心第三方组件归属清单 */}
      {docId === 'license' ? (
        <GlassCard>
          <View className="gap-3">
            <View className="gap-0.5">
              <Eyebrow>Third-Party Notices</Eyebrow>
              <Text className="font-bold text-ink" style={{ fontSize: type.subtitle }}>
                {tr('核心第三方开源组件声明', 'Core Third-Party Open-Source Notices')}
              </Text>
            </View>

            <View className="gap-2">
              {ossNotices.thirdPartyNotices.map((item) => (
                <View
                  key={item.name}
                  className="gap-2 rounded-xl border border-line bg-surface-2"
                  style={{ padding: sp.md }}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <Text
                      className="min-w-0 flex-1 font-semibold text-ink"
                      style={{ fontSize: type.body - 1 }}
                    >
                      {item.name}
                    </Text>
                    <View className="rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5">
                      <Mono className="font-semibold text-accent" style={{ fontSize: type.caption - 2 }}>
                        {item.license}
                      </Mono>
                    </View>
                  </View>
                  <Text className="text-muted" style={{ fontSize: type.caption }}>
                    {item.purpose}
                  </Text>
                  <PressableRow
                    onPress={() => void handleOpenExternal(item.repositoryUrl)}
                    accessibilityRole="link"
                    style={{ minHeight: hmi.minTouchTargetPx }}
                    className="items-center justify-center rounded-lg border border-line bg-surface px-3"
                  >
                    <Text className="font-semibold text-soft" style={{ fontSize: type.caption - 1 }}>
                      {tr('查看开源仓库 ↗', 'Open Repository ↗')}
                    </Text>
                  </PressableRow>
                </View>
              ))}
            </View>
          </View>
        </GlassCard>
      ) : null}

      {/* 底部操作：复制全文 + GitHub 仓库 */}
      <View className="flex-row gap-2">
        <PressableRow
          onPress={() => void handleCopyDoc()}
          testID="legal-copy-text"
          accessibilityRole="button"
          style={{ minHeight: hmi.minTouchTargetPx }}
          className="min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-3"
        >
          <Text className="font-semibold text-ink" style={{ fontSize: type.body - 1 }}>
            {tr('复制全文', 'Copy Full Text')}
          </Text>
        </PressableRow>
        {activeDoc.externalUrl ? (
          <PressableRow
            onPress={() => void handleOpenExternal(activeDoc.externalUrl!)}
            testID="legal-open-repo"
            accessibilityRole="link"
            style={{ minHeight: hmi.minTouchTargetPx }}
            className="min-w-0 flex-1 items-center justify-center rounded-xl bg-accent px-3"
          >
            <Text className="font-bold text-on-accent" style={{ fontSize: type.body - 1 }}>
              {tr('GitHub 仓库 ↗', 'GitHub Repo ↗')}
            </Text>
          </PressableRow>
        ) : null}
      </View>
    </ScrollView>
  );
}
