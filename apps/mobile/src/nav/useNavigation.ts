/**
 * 页面栈 —— 三页底部主导航 + 可嵌套返回的配方详情栈。
 *
 * —— P1 交互收敛 ——
 *   1. 底部主导航收敛为「配方 / 图谱 / 原料」3 个一级入口，取消独立的「编辑」与「备料」Tab。
 *   2. 配方详情（detail）、配方编辑 / SOP 编辑（editor）、Pre-batch 备料面板（batch）
 *      统一作为二级详情栈挂在主导航之上，彻底消除「未选配方」的孤立空态路由与冗余跳转。
 */

import { useCallback, useMemo, useState } from 'react';
import type { LegalDocumentId, ResolvedLocale } from '@liquid/types';

export type Tab = 'list' | 'graph' | 'library';

export type DetailScreen =
  | 'detail'
  | 'editor'
  | 'batch'
  | 'compare'
  | 'feedback'
  | 'settings'
  | 'legal';

export const TAB_LABELS: Readonly<Record<Tab, string>> = {
  list: '配方',
  graph: '图谱',
  library: '原料',
};

export const TAB_LABELS_EN: Readonly<Record<Tab, string>> = {
  list: 'Recipes',
  graph: 'Graph',
  library: 'Library',
};

export function getTabLabels(locale: ResolvedLocale): Readonly<Record<Tab, string>> {
  return locale === 'en' ? TAB_LABELS_EN : TAB_LABELS;
}

export const TAB_ORDER: readonly Tab[] = ['list', 'graph', 'library'];

const DETAIL_BACK_LABELS: Readonly<Record<DetailScreen, string>> = {
  detail: '返回配方详情',
  editor: '返回配方编辑',
  batch: '返回备料单',
  compare: '返回版本对比',
  feedback: '返回反馈',
  settings: '返回设置',
  legal: '返回协议与许可',
};

const DETAIL_BACK_LABELS_EN: Readonly<Record<DetailScreen, string>> = {
  detail: 'Back to Recipe',
  editor: 'Back to Editor',
  batch: 'Back to Batch',
  compare: 'Back to Compare',
  feedback: 'Back to Feedback',
  settings: 'Back to Settings',
  legal: 'Back to Legal',
};

export type ReturnIngredientMode = 'detail' | 'edit';

export interface DetailOptions {
  /** 从原料详情/编辑页跳去查看配方或编辑 SOP 时，记住当前原料 id，返回时恢复对应视图 */
  returnIngredientId?: string;
  /** 返回原料库时恢复的视图模式（默认 'detail'） */
  returnIngredientMode?: ReturnIngredientMode;
  /** 进入版本对比页时预设的基准配方 ID */
  compareBaseId?: string;
  /** 进入版本对比页时预设的目标配方 ID */
  compareTargetId?: string;
  /** 进入协议与开源许可页时默认打开的文档 ID */
  legalDocId?: LegalDocumentId;
}

interface DetailEntry {
  screen: DetailScreen;
  returnIngredientId?: string;
  returnIngredientMode?: ReturnIngredientMode;
  compareBaseId?: string;
  compareTargetId?: string;
  legalDocId?: LegalDocumentId;
}

export interface NavState {
  /** 当前底部 Tab */
  tab: Tab;
  /** 当前栈顶详情页；null 表示处于一级 Tab 根层 */
  detail: DetailScreen | null;
  /** 是否处在详情层 */
  inDetail: boolean;
  /** 详情页顶部返回键提示文案 */
  backLabel: string;
  /** 返回到 library 时需要恢复的原料 id */
  returnIngredientId: string | null;
  /** 返回到 library 时需要恢复的模式（detail 或 edit） */
  returnIngredientMode: ReturnIngredientMode;
  /** 当前对比页的基准版本 ID */
  compareBaseId: string | null;
  /** 当前对比页的目标版本 ID */
  compareTargetId: string | null;
  /** 当前协议与许可页展示的文档 ID */
  legalDocId: LegalDocumentId;
  /** 切换底部 Tab（清空详情栈） */
  go: (tab: Tab) => void;
  /** 压入详情页 */
  pushDetail: (screen: DetailScreen, options?: DetailOptions) => void;
  /** 返回上一级 */
  goBack: () => void;
  /** 清空详情栈，回到当前 Tab 根层（如删除配方后） */
  resetDetail: () => void;
  /** 消费并清空待恢复的原料 id */
  clearReturnIngredient: () => void;
}

export function useNavigation(
  initial: Tab = 'list',
  locale: ResolvedLocale = 'zh',
): NavState {
  const [tab, setTab] = useState<Tab>(initial);
  const [stack, setStack] = useState<readonly DetailEntry[]>([]);
  const [returnIngredientId, setReturnIngredientId] = useState<string | null>(null);
  const [returnIngredientMode, setReturnIngredientMode] = useState<ReturnIngredientMode>('detail');

  const go = useCallback((next: Tab) => {
    setTab(next);
    setStack([]);
    setReturnIngredientId(null);
    setReturnIngredientMode('detail');
  }, []);

  const pushDetail = useCallback((screen: DetailScreen, options?: DetailOptions) => {
    if (options?.returnIngredientId !== undefined) {
      setReturnIngredientId(options.returnIngredientId);
      setReturnIngredientMode(options.returnIngredientMode ?? 'detail');
    }
    setStack((prev) => {
      const top = prev[prev.length - 1];
      if (top?.screen === screen) return prev;
      return [
        ...prev,
        {
          screen,
          ...(options?.returnIngredientId ? { returnIngredientId: options.returnIngredientId } : {}),
          ...(options?.returnIngredientMode
            ? { returnIngredientMode: options.returnIngredientMode }
            : {}),
          ...(options?.compareBaseId ? { compareBaseId: options.compareBaseId } : {}),
          ...(options?.compareTargetId ? { compareTargetId: options.compareTargetId } : {}),
          ...(options?.legalDocId ? { legalDocId: options.legalDocId } : {}),
        },
      ];
    });
  }, []);

  const goBack = useCallback(() => {
    setStack((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
  }, []);

  const resetDetail = useCallback(() => {
    setStack([]);
  }, []);

  const clearReturnIngredient = useCallback(() => {
    setReturnIngredientId(null);
    setReturnIngredientMode('detail');
  }, []);

  const topEntry = stack.length > 0 ? stack[stack.length - 1]! : null;
  const detail = topEntry ? topEntry.screen : null;
  const inDetail = detail !== null;
  const compareBaseId = topEntry?.compareBaseId ?? null;
  const compareTargetId = topEntry?.compareTargetId ?? null;
  const legalDocId: LegalDocumentId = topEntry?.legalDocId ?? 'terms';

  const backLabel = useMemo(() => {
    if (stack.length === 0) return '';
    const isEn = locale === 'en';
    if (stack.length === 1) {
      const only = stack[0]!;
      if (tab === 'library' && only.returnIngredientId) {
        if (isEn) {
          return only.returnIngredientMode === 'edit' ? 'Back to Edit' : 'Back to Ingredient';
        }
        return only.returnIngredientMode === 'edit' ? '返回原料编辑' : '返回原料详情';
      }
      if (isEn) {
        return tab === 'list' ? 'Recipes' : TAB_LABELS_EN[tab];
      }
      return tab === 'list' ? '返回配方库' : `返回${TAB_LABELS[tab]}`;
    }
    const prev = stack[stack.length - 2]!;
    return isEn ? DETAIL_BACK_LABELS_EN[prev.screen] : DETAIL_BACK_LABELS[prev.screen];
  }, [stack, tab, locale]);

  return useMemo(
    () => ({
      tab,
      detail,
      inDetail,
      backLabel,
      returnIngredientId,
      returnIngredientMode,
      compareBaseId,
      compareTargetId,
      legalDocId,
      go,
      pushDetail,
      goBack,
      resetDetail,
      clearReturnIngredient,
    }),
    [
      tab,
      detail,
      inDetail,
      backLabel,
      returnIngredientId,
      returnIngredientMode,
      compareBaseId,
      compareTargetId,
      legalDocId,
      go,
      pushDetail,
      goBack,
      resetDetail,
      clearReturnIngredient,
    ],
  );
}
