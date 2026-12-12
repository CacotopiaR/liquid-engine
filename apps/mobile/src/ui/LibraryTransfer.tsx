/**
 * 「分享我的库 / 导入别人的库」两个按钮 + 导入确认弹窗。
 *
 * 设计原则：**用户不该做决定**。
 *   - 按钮只有两个，文案是动作不是功能名（「分享我的库」而不是「导出 JSON」）
 *   - 导入前弹一次确认，把「会新增几个、跳过几个」写清楚
 *   - 冲突默认「都留下」，所以确认框里不需要让用户选策略
 *   - 结果用一句话告诉他发生了什么，不显示 id、不显示字段名
 */

import React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { vars } from 'nativewind';
import { previewLines, type useLibraryTransfer } from './useLibraryTransfer';
import { cx, PressableRow } from './liquid';
import { useTheme, useThemeColors } from '../theme/ThemeProvider';

/**
 * 传入 hook 的返回值，**不要在组件内部自己调 useLibraryTransfer()**。
 *
 * 两个按钮和弹窗必须共享同一个 hook 实例，否则会是两份独立 state：
 * 点「导入」时弹窗那个实例永远是 null，永远不弹。
 */
export function LibraryTransferButtons({
  transfer,
  className,
}: {
  transfer: ReturnType<typeof useLibraryTransfer>;
  className?: string;
}): React.JSX.Element {
  const t = transfer;
  const c = useThemeColors();
  const { theme } = useTheme();
  const accentColor = c.accent;
  const busy = t.status === 'exporting' || t.status === 'picking' || t.status === 'importing';

  return (
    <View className={className}>
      <View className="flex-row gap-2">
        <PressableRow
          onPress={() => void t.shareLibrary()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="分享我的配方库"
          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-accent/45 bg-accent/10 px-2.5"
        >
          <Text className="text-[12px] font-bold text-accent" numberOfLines={1}>
            ↗ 分享我的库
          </Text>
        </PressableRow>

        <PressableRow
          onPress={() => void t.pickAndPreview()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="导入别人的配方库"
          className="h-12 min-w-0 flex-1 items-center justify-center rounded-xl border border-line bg-surface px-2.5"
        >
          <Text className="text-[12px] font-bold text-soft" numberOfLines={1}>
            ↙ 导入别人的库
          </Text>
        </PressableRow>
      </View>

      <PressableRow
        onPress={() => void t.backupToDownloads()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="备份 JSON 和 CSV 到本地下载目录"
        className="mt-2 h-12 items-center justify-center rounded-xl border border-balanced/35 bg-balanced/[0.08] px-3"
      >
        <Text className="text-[12px] font-semibold text-balanced" numberOfLines={1}>
          ↓ 备份至 Downloads/LiquidEngine (JSON/CSV)
        </Text>
      </PressableRow>

      {/* 进行中 */}
      {busy ? (
        <View className="mt-2 flex-row items-center gap-2 px-1">
          <ActivityIndicator size="small" color={accentColor} />
          <Text className="text-[11px] text-muted">
            {t.status === 'exporting' ? '正在打包…' : t.status === 'importing' ? '正在写入…' : '请选择文件…'}
          </Text>
        </View>
      ) : null}

      {/* 结果 / 错误 —— 点一下消失 */}
      {!busy && t.message !== null ? (
        <Pressable onPress={t.dismiss} accessibilityRole="button">
          <View
            className={
              t.status === 'error'
                ? 'mt-2 rounded-xl border border-too-sour/40 bg-too-sour/[0.08] px-3 py-2'
                : 'mt-2 rounded-xl border border-balanced/40 bg-balanced/[0.08] px-3 py-2'
            }
          >
            <Text
              className={
                t.status === 'error'
                  ? 'text-[11px] leading-4 text-too-sour'
                  : 'text-[11px] leading-4 text-balanced'
              }
            >
              {t.message}
            </Text>
          </View>
        </Pressable>
      ) : null}

      {/* 导入确认 */}
      <Modal
        visible={t.pending !== null}
        transparent
        animationType="fade"
        /*
         * 写入中不给返回键关闭的机会。
         *
         * 安卓物理返回键会走 onRequestClose；如果此时允许关闭，
         * 弹窗消失但写库还在跑，用户以为取消了 —— 之后数据突然出现，
         * 或者写到一半他退出 App，库处于半新半旧状态。
         * 写入是不可中断的，那就别给假的「取消」按钮。
         */
        onRequestClose={() => {
          if (!busy) t.cancelImport();
        }}
      >
        <View className="flex-1 items-center justify-center bg-black/70 px-6">
          {/*
            这里必须再注入一次 vars()。
            
            Modal 在 RN 里不是普通子树——它被挂到独立的原生视图根
            （web 上是 React portal，实测 cardInRoot=false），
            拿不到外层那个注入变量的 View。实测症状：
              dark  卡片背景 transparent / 标题 color rgb(0,0,0)
              light 同上
            也就是变量没继承，className 全部解析失败，透明底 + 黑字。

            在 Modal 的最外层再铺一次同一份 theme.vars 就恢复正常，
            且不依赖 Provider 的实现方式。
          */}
          <View style={vars(theme.vars)} className="w-full items-center justify-center">
            <View className="w-full max-w-[420px] gap-4 rounded-2xl border border-veil/10 bg-surface p-5">
              <Text className="text-[17px] font-bold text-ink">导入这份库？</Text>

              <Text className="text-[11px] leading-4 text-muted">
                文件里有这些内容。导入只会**新增**，不会改动你现有的配方和原料。
              </Text>

              <View className="gap-2 rounded-xl border border-veil/10 bg-veil/[0.02] p-3">
              {t.pending === null
                ? null
                : previewLines(t.pending).map((row) => (
                    <View key={row.label} className="flex-row justify-between">
                      <Text className="text-[11px] text-dim">{row.label}</Text>
                      <Text className="text-[11px] font-semibold text-ink">{row.value}</Text>
                    </View>
                  ))}
            </View>

            {t.pending !== null && t.pending.summary.danglingRefs.length > 0 ? (
              <ScrollView className="max-h-24 rounded-xl border border-too-sweet/30 bg-too-sweet/[0.06] p-3">
                <Text className="text-[10px] leading-4 text-too-sweet">
                  这些引用对方没有一起发来，导入后会显示为缺失：
                </Text>
                {t.pending.summary.danglingRefs.slice(0, 8).map((d) => (
                  <Text key={d} className="mt-1 text-[10px] leading-4 text-too-sweet/80">
                    · {d}
                  </Text>
                ))}
                {t.pending.summary.danglingRefs.length > 8 ? (
                  <Text className="mt-1 text-[10px] text-too-sweet/60">
                    还有 {t.pending.summary.danglingRefs.length - 8} 条…
                  </Text>
                ) : null}
              </ScrollView>
            ) : null}

            {/*
              写入中：两个按钮都禁用且文案换成「写入中…」。
              这比只禁用更明确 —— 用户需要知道「它还在跑」，
              否则看到灰掉的按钮会以为卡死了，转头去按物理返回键。
            */}
            <View className="flex-row gap-2">
              <PressableRow
                onPress={t.cancelImport}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                className={cx(
                  'h-11 flex-1 items-center justify-center rounded-xl border border-veil/10',
                  busy && 'opacity-40',
                )}
              >
                <Text className="text-[12px] font-semibold text-muted">取消</Text>
              </PressableRow>
              <PressableRow
                onPress={() => void t.confirmImport()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                className={cx(
                  'h-11 flex-1 items-center justify-center rounded-xl bg-accent',
                  busy && 'opacity-60',
                )}
              >
                <Text className="text-[12px] font-bold text-on-accent">
                  {busy ? '写入中…' : '确认导入'}
                </Text>
              </PressableRow>
            </View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
