/**
 * App 外壳 —— 三页底部主导航（「配方 / 图谱 / 原料」）+ 详情路由栈，无冗余 Tab。
 *
 * —— P1 收敛 ——
 *   1. 取消独立的「编辑」与「备料」底部 Tab，将其收拢到配方详情页（RecipeDetail）与操作面板中。
 *   2. 底层持久化初始化统一收拢到 `storage/localStorage`（`bootstrapLocalLibrary`），
 *      App 外壳不直接引用底层存储适配器或数据库实现。
 */

import React, { useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Platform,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useLiquidStore } from '@liquid/state';
import { bootstrapLocalLibrary, hasPersistentStorage } from './storage/localStorage';
import { RecipeList } from './screens/RecipeList';
import { RecipeDetail } from './screens/RecipeDetail';
import { RecipeEditor } from './screens/RecipeEditor';
import { BatchGenerator } from './screens/BatchGenerator';
import { RecipeCompareScreen } from './screens/RecipeCompareScreen';
import { FlavorGraphScreen } from './screens/FlavorGraphScreen';
import { IngredientLibrary } from './screens/IngredientLibrary';
import { FeedbackScreen } from './screens/FeedbackScreen';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { InsetsProvider, useAppInsets } from './ui/safeArea';
import { cx, PressableRow } from './ui/liquid';
import { TAB_LABELS, TAB_ORDER, useNavigation, type Tab } from './nav/useNavigation';
import { palette, typography, warnWash } from './theme/tokens';
import { ThemeProvider, usePalette, useTheme } from './theme/ThemeProvider';

const TAB_ICONS: Readonly<Record<Tab, string>> = {
  list: '◈',
  graph: '◎',
  library: '❖',
};

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <InsetsProvider>
          <AppShell />
        </InsetsProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function AppShell(): React.JSX.Element {
  const nav = useNavigation('list');
  const insets = useAppInsets();
  const ready = useLiquidStore((s) => s.ready);
  const lastError = useLiquidStore((s) => s.lastError);
  const c = usePalette();
  const { mode, toggle: toggleTheme } = useTheme();
  const lastBackPress = useRef(0);
  const navRef = useRef(nav);
  navRef.current = nav;
  const screenBackRef = useRef<(() => boolean) | null>(null);

  const registerBackHandler = useCallback((handler: (() => boolean) | null) => {
    screenBackRef.current = handler;
  }, []);

  useEffect(() => {
    lastBackPress.current = 0;
  }, [nav.tab, nav.detail]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        lastBackPress.current = 0;
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screenBackRef.current?.() === true) {
        lastBackPress.current = 0;
        return true;
      }
      const current = navRef.current;
      if (current.inDetail) {
        lastBackPress.current = 0;
        current.goBack();
        return true;
      }
      if (current.tab !== 'list') {
        lastBackPress.current = 0;
        current.go('list');
        return true;
      }
      const now = Date.now();
      if (now - lastBackPress.current <= 2000) {
        BackHandler.exitApp();
        return true;
      }
      lastBackPress.current = now;
      ToastAndroid.show('再按一次返回键退出', ToastAndroid.SHORT);
      return true;
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    void bootstrapLocalLibrary().catch(() => undefined);
  }, []);

  if (!ready) {
    return (
      <View
        className="flex-1 items-center justify-center gap-3 bg-bg"
        style={{ paddingTop: insets.top }}
      >
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <ActivityIndicator color={c.accent} size="large" />
        <Text className="text-muted" style={{ fontSize: typography.body }}>
          正在载入原料库…
        </Text>
      </View>
    );
  }

  const routeKey = nav.detail ? `${nav.tab}:${nav.detail}` : nav.tab;

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />

      {!hasPersistentStorage() ? (
        <View
          style={{
            backgroundColor: warnWash,
            paddingHorizontal: 16,
            paddingVertical: 8,
            borderBottomWidth: 1,
            borderBottomColor: 'rgba(255, 176, 32, 0.35)',
          }}
        >
          <Text style={{ color: palette.tooSweet, fontSize: typography.caption, lineHeight: 20 }}>
            未安装持久化存储 —— 当前改动只存在内存里，刷新或重启就会丢失。
          </Text>
        </View>
      ) : null}

      <View className="flex-1">
        <ErrorBoundary key={routeKey} resetKey={routeKey}>
          {nav.detail === 'detail' ? (
            <RecipeDetail
              backLabel={nav.backLabel}
              onBack={nav.goBack}
              onOpenEditor={() => nav.pushDetail('editor')}
              onOpenBatch={() => nav.pushDetail('batch')}
              onOpenCompare={(baseId, targetId) =>
                nav.pushDetail('compare', {
                  ...(baseId ? { compareBaseId: baseId } : {}),
                  ...(targetId ? { compareTargetId: targetId } : {}),
                })
              }
              onDeleted={nav.resetDetail}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.detail === 'compare' ? (
            <RecipeCompareScreen
              backLabel={nav.backLabel}
              onBack={nav.goBack}
              initialBaseId={nav.compareBaseId}
              initialTargetId={nav.compareTargetId}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.detail === 'editor' ? (
            <RecipeEditor
              backLabel={nav.backLabel}
              onBack={nav.goBack}
              onOpenBatch={() => nav.pushDetail('batch')}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.detail === 'batch' ? (
            <BatchGenerator
              backLabel={nav.backLabel}
              onBack={nav.goBack}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.detail === 'feedback' ? (
            <FeedbackScreen
              backLabel={nav.backLabel}
              onBack={nav.goBack}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.tab === 'list' ? (
            <RecipeList
              onOpenDetail={() => nav.pushDetail('detail')}
              onOpenEditor={() => nav.pushDetail('editor')}
              onOpenBatch={() => nav.pushDetail('batch')}
              onOpenCompare={(baseId, targetId) =>
                nav.pushDetail('compare', {
                  ...(baseId ? { compareBaseId: baseId } : {}),
                  ...(targetId ? { compareTargetId: targetId } : {}),
                })
              }
              onOpenFeedback={() => nav.pushDetail('feedback')}
              onRegisterBack={registerBackHandler}
            />
          ) : nav.tab === 'graph' ? (
            <FlavorGraphScreen onRegisterBack={registerBackHandler} />
          ) : (
            <IngredientLibrary
              onOpenRecipe={(ingredientId, returnMode = 'edit') =>
                nav.pushDetail(
                  'editor',
                  ingredientId !== undefined
                    ? { returnIngredientId: ingredientId, returnIngredientMode: returnMode }
                    : undefined,
                )
              }
              onOpenRecipeDetail={(ingredientId) =>
                nav.pushDetail(
                  'detail',
                  ingredientId !== undefined
                    ? { returnIngredientId: ingredientId, returnIngredientMode: 'detail' }
                    : undefined,
                )
              }
              initialReturnId={nav.returnIngredientId}
              initialReturnMode={nav.returnIngredientMode}
              onConsumeInitialReturn={nav.clearReturnIngredient}
              onRegisterBack={registerBackHandler}
            />
          )}
        </ErrorBoundary>
      </View>

      {lastError ? (
        <View className="max-h-[72px] border-t border-veil/10">
          <Text
            style={{
              color: palette.tooSweet,
              fontSize: typography.caption,
              paddingVertical: 8,
              paddingHorizontal: 24,
              textAlign: 'center',
            }}
          >
            {lastError}
          </Text>
        </View>
      ) : null}

      {/* 底部主导航：收敛为「配方 / 图谱 / 原料」+ 主题切换 */}
      <View
        className="flex-row items-center border-t border-line bg-surface px-1.5 pt-1"
        style={{ paddingBottom: Math.max(insets.bottom, 6) }}
      >
        {TAB_ORDER.map((key: Tab) => {
          const active = nav.tab === key;
          return (
            <PressableRow
              key={key}
              onPress={() => nav.go(key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className={cx(
                'min-h-[54px] min-w-0 flex-1 items-center justify-center rounded-xl py-1',
                active ? 'border border-accent/25 bg-accent/[0.10]' : 'border border-transparent bg-transparent',
              )}
            >
              <Text
                className={cx(
                  'text-[13px] leading-4',
                  active ? 'text-accent' : 'text-dim',
                )}
              >
                {TAB_ICONS[key]}
              </Text>
              <Text
                numberOfLines={1}
                className={cx(
                  'mt-0.5 text-[11px] font-semibold',
                  active ? 'text-accent' : 'text-dim',
                )}
              >
                {TAB_LABELS[key]}
              </Text>
            </PressableRow>
          );
        })}

        <PressableRow
          onPress={toggleTheme}
          accessibilityRole="button"
          accessibilityLabel={mode === 'dark' ? '切换到亮色主题' : '切换到暗色主题'}
          testID="toggle-theme"
          className="ml-1 h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2"
        >
          <Text className="text-[14px] text-soft">{mode === 'dark' ? '☀' : '☾'}</Text>
          <Text numberOfLines={1} className="text-[9px] font-medium text-dim">
            {mode === 'dark' ? '亮色' : '暗色'}
          </Text>
        </PressableRow>
      </View>
    </View>
  );
}
