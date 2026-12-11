/**
 * 页面栈 —— 五页导航 + 可返回的详情层。
 *
 * 为什么手写：只有五个 Tab，引 react-navigation 会带进
 * react-native-screens / react-native-gesture-handler 两个原生模块，
 * Expo Go 里能跑但打包体积翻倍。
 *
 * 这里比原来多了一层「历史栈」：从列表点进某个配方 / 原料后，
 * 顶部会出现返回键，回到进入前的那个 Tab 和它的筛选状态
 * —— 主人要的是「点进条目后能返回上级菜单」。
 */

import { useCallback, useMemo, useState } from 'react';

export type Tab = 'list' | 'editor' | 'batch' | 'graph' | 'library';

export const TAB_LABELS: Readonly<Record<Tab, string>> = {
  list: '配方',
  editor: '编辑',
  batch: '备料',
  graph: '图谱',
  library: '原料',
};

export const TAB_ORDER: readonly Tab[] = ['list', 'editor', 'batch', 'graph', 'library'];

export interface DetailOptions {
  /** 从原料编辑页跳去编辑 SOP 时，记住正在编辑的原料 id，返回时恢复到该原料编辑页 */
  returnIngredientId?: string;
}

export interface NavState {
  /** 当前 Tab */
  tab: Tab;
  /** 是否处在「详情」层：从列表点进来的，需要返回 */
  inDetail: boolean;
  /** 返回键要回到的 Tab */
  backTo: Tab;
  /** 返回到 library 时需要恢复编辑态的原料 id */
  returnIngredientId: string | null;
  go: (tab: Tab) => void;
  /** 进入详情层（点进某个配方 / 原料） */
  enterDetail: (tab: Tab, options?: DetailOptions) => void;
  /** 返回上一级 */
  goBack: () => void;
  /** 消费并清空待恢复的原料 id */
  clearReturnIngredient: () => void;
}

/**
 * 导航状态。
 *
 * 规则很简单，但每条都有原因：
 *   - 点底部 Tab = 回到该 Tab 的根层，不保留详情状态（否则返回键会指向错的层级）
 *   - 点条目进详情 = 记住现在的 Tab 作为 backTo；若从原料编辑页跳 SOP，同时记住 returnIngredientId
 *   - 返回 = 回到 backTo，并清掉 inDetail
 *
 * 不存整个历史数组：这个 App 只有一层详情，多级栈反而会让「返回」
 * 的行为变得不可预测（尤其是从图谱跳到配方再跳到原料的时候）。
 */
export function useNavigation(initial: Tab = 'list'): NavState {
  const [tab, setTab] = useState<Tab>(initial);
  const [inDetail, setInDetail] = useState(false);
  const [backTo, setBackTo] = useState<Tab>(initial);
  const [returnIngredientId, setReturnIngredientId] = useState<string | null>(null);

  const go = useCallback((next: Tab) => {
    setTab(next);
    setInDetail(false);
    setBackTo(next);
    setReturnIngredientId(null);
  }, []);

  const enterDetail = useCallback(
    (next: Tab, options?: DetailOptions) => {
      setBackTo(tab);
      setTab(next);
      setInDetail(true);
      setReturnIngredientId(options?.returnIngredientId ?? null);
    },
    [tab],
  );

  const goBack = useCallback(() => {
    setTab(backTo);
    setInDetail(false);
  }, [backTo]);

  const clearReturnIngredient = useCallback(() => {
    setReturnIngredientId(null);
  }, []);

  return useMemo(
    () => ({
      tab,
      inDetail,
      backTo,
      returnIngredientId,
      go,
      enterDetail,
      goBack,
      clearReturnIngredient,
    }),
    [tab, inDetail, backTo, returnIngredientId, go, enterDetail, goBack, clearReturnIngredient],
  );
}