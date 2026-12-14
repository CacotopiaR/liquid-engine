/**
 * 错误边界 —— 让「一个页面崩了」不等于「整个 App 卡死」
 *
 * 为什么必须要有（真实踩过的坑）：
 *   之前编辑器里有一个 hook 顺序错误，React 一抛异常就卸载了整棵组件树。
 *   App 外壳和底部导航也在那棵树里，于是一起没了 —— 用户看到的是
 *   「界面卡住、点哪个 Tab 都没反应、连添加原料都不响应」，只能杀掉重开。
 *
 *   把每个页面的内容包进错误边界之后，出错只影响内容区：
 *   底部导航还活着，用户能切走；错误信息也看得见，而不是一片死寂。
 *
 * 注意边界的能力范围：
 *   ✅ 能接住渲染期、生命周期、构造函数里抛出的异常
 *   ❌ 接不住事件回调里的异常（那些不会让组件树崩）
 *   ❌ 接不住死循环（比如 selector 每次返回新对象导致的无限重渲染）
 *      —— 那种情况 JS 线程被打满，边界根本没机会执行。防它要靠
 *         「selector 引用必须稳定」那条约束（见 state 包的 selectors 测试）。
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ResolvedLocale } from '@liquid/types';
import { makePalette, radius, spacing, typography } from '../theme/tokens';

/**
 * 兜底样式用静态暗色，**故意不跟主题**。
 *
 * 理由：ErrorBoundary 是整棵树崩掉时的最后一层，
 * 此时 ThemeProvider 本身可能就是崩的那个；去取主题会有二次崩溃风险。
 * 暗色底在亮色主题下虽然突兀，但「突兀但能看见错误」远好过「白屏」。
 */
const palette = makePalette({
  bg: '#09090B', surface: '#121215', surface2: '#18181D', line: '#24242A',
  ink: '#F4F4F6', soft: '#C4C4CC', muted: '#9494A1', dim: '#71717E', faint: '#52525E',
  accent: '#E5A83B', accentSoft: '#F2C66D', accentDeep: '#A8751E', onAccent: '#0D0B07',
  balanced: '#34C78B', tooSour: '#E05D6F', tooSweet: '#E0863B',
  spiritForward: '#A78BFA', watery: '#6898E8', veil: '#FFFFFF',
} as never);

interface Props {
  children: React.ReactNode;
  /** 这个值变化时自动清掉错误状态（例如切换 Tab 后重来） */
  resetKey?: string;
  /** 可选语言（缺省保持 'zh' 以兼容无 Provider 渲染验收） */
  locale?: ResolvedLocale;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  public state: State = { error: null };

  public static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  public componentDidUpdate(prev: Props): void {
    // 换了 Tab / 换了配方，就当作一次新的开始
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  public render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isEn = this.props.locale === 'en';

    return (
      <View style={styles.root}>
        <View style={styles.card}>
          <Text style={styles.title}>{isEn ? 'Something went wrong on this screen' : '这一页出错了'}</Text>
          <Text style={styles.hint}>
            {isEn
              ? 'Other tabs still work normally — tap Retry below or switch to another tab.'
              : '其他页面还能正常用 —— 点下面的「重试」，或者直接切到别的底部导航。'}
          </Text>

          <View style={styles.msgBox}>
            <Text style={styles.msg} numberOfLines={8}>
              {error.message || String(error)}
            </Text>
          </View>

          <Pressable
            onPress={this.reset}
            style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
            accessibilityRole="button"
            accessibilityLabel={isEn ? 'Retry' : '重试'}
          >
            <Text style={styles.buttonText}>{isEn ? 'Retry' : '重试'}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    padding: spacing.lg,
    justifyContent: 'center',
    backgroundColor: palette.bg,
  },
  card: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: radius.lg,
    backgroundColor: palette.surface,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    color: palette.tooSweet,
    fontSize: typography.subtitle,
    fontWeight: '700',
  },
  hint: {
    color: palette.textMuted,
    fontSize: typography.caption,
    lineHeight: 20,
  },
  msgBox: {
    backgroundColor: palette.bg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    padding: spacing.md,
  },
  msg: {
    color: palette.textDim,
    fontSize: typography.caption,
    lineHeight: 18,
  },
  button: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: palette.accent,
  },
  buttonPressed: {
    opacity: 0.75,
  },
  buttonText: {
    color: palette.bg,
    fontSize: typography.body,
    fontWeight: '700',
  },
});