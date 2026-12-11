/**
 * App 外壳 —— 五页导航，没有引 react-navigation。
 *
 * 为什么手写：只有五个页面，引 navigation 会带进 react-native-screens /
 * react-native-gesture-handler 两个原生模块，Expo Go 里能跑但打包体积翻倍。
 * 吧台只需要「配方 / 编辑 / 备料 / 图谱 / 原料」五个 Tab，一个 state 足够。
 *
 * —— 2026-11 改版 ——
 * 1. 安全区：改用 safe-area-context 的 inset（原来的 SafeAreaView 在 Android
 *    不处理状态栏，就是主人说的「顶部字嵌进状态栏」）。
 * 2. 导航：加了一层详情层 + 返回，点进配方/原料后能回上级菜单。
 * 3. 配色：底部导航从暖橙统一到电光青。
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
import { KeyValueDatabase, useLiquidStore } from '@liquid/state';
import { AsyncStorageAdapter, hasPersistentStorage } from './storage/AsyncStorageAdapter';
import { RecipeList } from './screens/RecipeList';
import { RecipeEditor } from './screens/RecipeEditor';
import { BatchGenerator } from './screens/BatchGenerator';
import { FlavorGraphScreen } from './screens/FlavorGraphScreen';
import { IngredientLibrary } from './screens/IngredientLibrary';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { InsetsProvider, useAppInsets } from './ui/safeArea';
import { cx, glow, PressableRow } from './ui/liquid';
import { TAB_LABELS, TAB_ORDER, useNavigation, type Tab } from './nav/useNavigation';
import { palette, typography, warnWash } from './theme/tokens';
import { ThemeProvider, usePalette, useTheme } from './theme/ThemeProvider';

const TAB_ICONS: Readonly<Record<Tab, string>> = {
  list: '◈',
  editor: '✦',
  batch: '⊞',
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
  const bootstrap = useLiquidStore((s) => s.bootstrap);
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
  }, [nav.tab, nav.inDetail]);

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
    // 装了 AsyncStorage 就是真持久化；没装则退回内存，界面必须如实相告
    void bootstrap(new KeyValueDatabase(new AsyncStorageAdapter()));
  }, [bootstrap]);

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

  const tab = nav.tab;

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
          {/* 这是错误提示条，读不清等于没提示：caption + 行高 20 */}
          <Text style={{ color: palette.tooSweet, fontSize: typography.caption, lineHeight: 20 }}>
            未安装持久化存储 —— 当前改动只存在内存里，刷新或重启就会丢失。
          </Text>
        </View>
      ) : null}

      {/* 内容区单独包一层错误边界：某一页崩了不影响底部导航，
          用户能切走、也能点重试，而不是整屏卡死只能杀进程。
          key={tab} 让切页时自动清掉错误状态，重新开始。 */}
      <View className="flex-1">
        <ErrorBoundary key={tab} resetKey={tab}>
          {tab === 'list' ? (
            <RecipeList
              onOpenEditor={() => nav.enterDetail('editor')}
              onOpenBatch={() => nav.enterDetail('batch')}
              onRegisterBack={registerBackHandler}
            />
          ) : tab === 'editor' ? (
            <RecipeEditor
              {...(nav.inDetail
                ? {
                    backLabel:
                      nav.backTo === 'library' && nav.returnIngredientId !== null
                        ? '返回原料编辑'
                        : `返回${TAB_LABELS[nav.backTo]}`,
                    onBack: nav.goBack,
                  }
                : {})}
              onOpenBatch={() => nav.enterDetail('batch')}
              onLeave={() => nav.go('list')}
              onRegisterBack={registerBackHandler}
            />
          ) : tab === 'batch' ? (
            <BatchGenerator
              {...(nav.inDetail ? { backLabel: `返回${TAB_LABELS[nav.backTo]}`, onBack: nav.goBack } : {})}
              onLeave={() => nav.go('list')}
              onRegisterBack={registerBackHandler}
            />
          ) : tab === 'graph' ? (
            <FlavorGraphScreen onRegisterBack={registerBackHandler} />
          ) : (
            <IngredientLibrary
              onOpenRecipe={(ingredientId) =>
                nav.enterDetail(
                  'editor',
                  ingredientId !== undefined ? { returnIngredientId: ingredientId } : undefined,
                )
              }
              initialEditId={nav.returnIngredientId}
              onConsumeInitialEditId={nav.clearReturnIngredient}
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

      {/* 底部导航 */}
      <View
        className="flex-row items-center border-t border-veil/10 bg-surface px-1.5 pt-1"
        style={{ paddingBottom: Math.max(insets.bottom, 6) }}
      >
        {TAB_ORDER.map((key: Tab) => {
          const active = tab === key;
          return (
            <PressableRow
              key={key}
              onPress={() => nav.go(key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className={cx(
                'min-h-[54px] flex-1 items-center justify-center rounded-xl py-1',
                active ? 'bg-accent/[0.10]' : 'bg-transparent',
              )}
            >
              <Text
                className={cx(
                  'text-[13px] leading-4',
                  active ? 'text-accent' : 'text-dim',
                )}
                style={active ? glow(c.accent, 8, 0.5) : undefined}
              >
                {TAB_ICONS[key]}
              </Text>
              <Text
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

        {/*
          主题切换放在导航最右侧，而不是塞进设置页：
          吧台光线会变（白天亮、夜里暗），切主题得像开灯一样快 ——
          埋进两层菜单，等于逼用户在刺眼光线下先找一遍路。
        */}
        <PressableRow
          onPress={toggleTheme}
          accessibilityRole="button"
          accessibilityLabel={mode === 'dark' ? '切换到亮色主题' : '切换到暗色主题'}
          testID="toggle-theme"
          className="ml-1 h-12 w-12 items-center justify-center rounded-xl border border-veil/10 bg-veil/[0.03]"
        >
          <Text className="text-[14px] text-soft">{mode === 'dark' ? '☀' : '☾'}</Text>
          <Text className="text-[9px] font-medium text-dim">
            {mode === 'dark' ? '亮色' : '暗色'}
          </Text>
        </PressableRow>
      </View>
    </View>
  );
}