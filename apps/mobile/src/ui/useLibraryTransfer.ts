/**
 * 配方库 / 原料库的**文件导入导出**。
 *
 * 用户视角只有两件事：
 *   「分享我的库」→ 弹系统分享面板 → 发微信 / 存文件 / 发邮件
 *   「导入别人的库」→ 选文件 → 看一句确认 → 完成
 *
 * 中间的写临时文件、算 MIME、处理取消、把错误翻译成人话，全在这里。
 * 上层组件拿到的只有 `status` 和 `message`，不用知道 FileSystem 的存在。
 */

import { useCallback, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  buildIndex,
  exportFileName,
  formatIngredientsCsv,
  formatRecipesCsv,
  TransferFormatError,
} from '@liquid/core';
import {
  AtomicCommitUnsupportedError,
  ImportBusyError,
  StalePreviewError,
  useLiquidStore,
} from '@liquid/state';
import type { ImportResult, ImportSummary } from '@liquid/core';
import type { ResolvedLocale } from '@liquid/types';
import { saveBackupToDownloads, triggerHaptic } from '../native/barNative';
import { useI18n } from '../i18n';

type Status = 'idle' | 'exporting' | 'picking' | 'previewing' | 'importing' | 'done' | 'error';

export interface TransferState {
  status: Status;
  message: string | null;
  /** 导入前的预览结果；非 null 时 UI 弹确认框 */
  pending: ImportResult | null;
}

export interface TransferActions {
  /** 导出并唤起系统分享面板 */
  shareLibrary: () => Promise<void>;
  /** 一键备份 JSON + CSV 至安卓本地 Downloads/LiquidEngine/ 目录 */
  backupToDownloads: () => Promise<void>;
  /** 选文件 → 解析 → 出预览（不落库） */
  pickAndPreview: () => Promise<void>;
  /** 确认预览，真正落库 */
  confirmImport: () => Promise<void>;
  /** 取消预览 */
  cancelImport: () => void;
  /** 清掉提示 */
  dismiss: () => void;
}

/**
 * 把异常翻译成用户能看懂的话。
 *
 * 原则：**按错误类型判断，不靠猜关键字。**
 *
 * 之前这里是 `raw.includes('storage')` 就报「存储空间不足」——
 * 结果任何带 storage 字样的错误（连内存不足、键名里带 storage 的）都被
 * 说成磁盘满，用户跑去清照片，其实根本不是那回事。
 *
 * 现在分三层：
 *   1. 我们自己定义的错误类型 → 用它自带的中文 message（本来就写给用户看）
 *   2. 系统级错误 → 按**错误码**判断（ENOSPC / EACCES），不看 message
 *   3. 其他 → 给一句通用的话，不把英文原文糊到用户脸上
 */
function toUserMessage(err: unknown, locale: ResolvedLocale = 'zh'): string {
  const isEn = locale === 'en';
  // —— 1. 自家错误：message 就是人话 ——
  if (
    err instanceof TransferFormatError ||
    err instanceof StalePreviewError ||
    err instanceof ImportBusyError ||
    err instanceof AtomicCommitUnsupportedError
  ) {
    if (!isEn) return err.message;
    if (err instanceof TransferFormatError) {
      return 'Invalid backup file format. Please choose a Liquid Engine JSON export.';
    }
    if (err instanceof StalePreviewError) {
      return 'Library data changed after preview. Please select the file again.';
    }
    if (err instanceof ImportBusyError) {
      return 'Another import is already in progress. Please wait.';
    }
    return 'Atomic storage commit is unavailable in this runtime.';
  }

  // —— 2. 系统错误：看 code，不看 message ——
  const code = (err as { code?: unknown })?.code;
  if (code === 'ENOSPC') {
    return isEn ? 'Not enough storage space. Free up space and retry.' : '手机存储空间不足，先清一点再来。';
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return isEn
      ? 'File permission denied. Grant storage permission in system settings and retry.'
      : '没有文件访问权限。到系统设置里给本应用开启存储权限后再试。';
  }
  if (code === 'ENOENT') {
    return isEn
      ? 'File not found — it may have been moved or deleted.'
      : '这个文件找不到了，可能已经被移动或删除。';
  }

  const raw = err instanceof Error ? err.message : String(err);

  // 用户主动取消 —— 不是错误，别吓他
  if (/did not share|user cancel|cancell?ed/i.test(raw)) {
    return isEn ? 'Cancelled.' : '已取消。';
  }

  return isEn
    ? 'Import/export did not complete. Please retry or restart the app.'
    : '导入导出没成功，请再试一次。如果一直不行，重启应用后再试。';
}

export function useLibraryTransfer(): TransferState & TransferActions {
  const { locale, tr } = useI18n();
  const [state, setState] = useState<TransferState>({
    status: 'idle',
    message: null,
    pending: null,
  });

  /**
   * 同步门闩 —— 防并发调用。
   *
   * 为什么用 ref 而不是看 `state.status`：
   * `setState` 是异步的，两次快速点击（或安卓连点）都会读到**旧的**
   * `status === 'idle'`，于是两次都放行。UI 层的 disabled 按钮
   * 也拦不住「确认」被程序调用两次的情况。
   *
   * ref 是同步写入的，第一次进来立刻置 true，第二次必然看到 true。
   */
  const busyRef = useRef(false);

  const dismiss = useCallback(() => {
    setState({ status: 'idle', message: null, pending: null });
  }, []);

  const shareLibrary = useCallback(async () => {
    // 同步门闩：连点两次会写两个临时文件、弹两次分享面板
    if (busyRef.current) return;
    busyRef.current = true;

    setState({ status: 'exporting', message: null, pending: null });
    let uri: string | null = null;
    let shared = false;
    try {
      const json = useLiquidStore.getState().exportLibrary();

      // 写到缓存目录再分享：Sharing 只接受 file:// URI，不接受字符串。
      // 用 cacheDirectory 而不是 documentDirectory —— 这是临时中转物，
      // 分享完就没用了，不该占用户的持久空间。
      uri = `${FileSystem.cacheDirectory}${exportFileName(new Date(), locale)}`;
      await FileSystem.writeAsStringAsync(uri, json, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (!(await Sharing.isAvailableAsync())) {
        setState({
          status: 'error',
          message: tr(
            '这台设备不支持系统分享。可以让对方用「导入」直接读文件。',
            'System sharing is unavailable on this device. Share the exported JSON file directly.',
          ),
          pending: null,
        });
        return;
      }

      await Sharing.shareAsync(uri, {
        mimeType: 'application/json',
        dialogTitle: tr('把配方库发给对方', 'Share Liquid Engine Library'),
        UTI: 'public.json',
      });
      shared = true;
      await useLiquidStore.getState().recordExternalBackup();

      setState({
        status: 'done',
        message: tr('已导出。选微信 / 邮件发给对方就行。', 'Exported! Send via Messages, AirDrop, or Email.'),
        pending: null,
      });
    } catch (err) {
      setState({ status: 'error', message: toUserMessage(err, locale), pending: null });
    } finally {
      busyRef.current = false;
      if (uri !== null && !shared) {
        void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      }
    }
  }, [locale, tr]);

  const backupToDownloads = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setState({ status: 'exporting', message: null, pending: null });
    try {
      const store = useLiquidStore.getState();
      const json = store.exportLibrary();
      const jsonFile = exportFileName(new Date(), locale);
      const csvFile = jsonFile.replace(/\.json$/i, '.csv');
      const ingredientsCsvFile = jsonFile.replace(/\.json$/i, '-ingredients.csv');
      const csv = formatRecipesCsv(store.recipes, buildIndex(store.ingredients), locale);
      const ingredientsCsv = formatIngredientsCsv(store.ingredients);

      const jsonRes = await saveBackupToDownloads(jsonFile, json, 'application/json');
      if (jsonRes.fallbackNeeded) {
        // 非 Android 原生环境（如 Web 预览）平滑回退到分享面板
        busyRef.current = false;
        await shareLibrary();
        return;
      }

      const csvRes = await saveBackupToDownloads(csvFile, csv, 'text/csv');
      await saveBackupToDownloads(ingredientsCsvFile, ingredientsCsv, 'text/csv');
      await useLiquidStore.getState().recordExternalBackup();
      triggerHaptic('step_done');
      const summary = csvRes.savedPath
        ? tr(
            `已备份至 ${jsonRes.savedPath}（同步导出配方与原料 CSV）`,
            `Backed up to ${jsonRes.savedPath} (with recipe & ingredient CSVs)`,
          )
        : tr(`已备份至 ${jsonRes.savedPath}`, `Backed up to ${jsonRes.savedPath}`);
      setState({ status: 'done', message: summary, pending: null });
    } catch (err) {
      setState({ status: 'error', message: toUserMessage(err, locale), pending: null });
    } finally {
      busyRef.current = false;
    }
  }, [shareLibrary, locale, tr]);

  const pickAndPreview = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;

    setState({ status: 'picking', message: null, pending: null });
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        // 只让选 json，减少用户选错的机会；但 Android 上这个过滤不一定生效，
        // 所以 parseTransfer 里还有一层格式校验兜底。
        type: ['application/json', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (picked.canceled || picked.assets.length === 0) {
        setState({ status: 'idle', message: null, pending: null });
        return;
      }

      const file = picked.assets[0]!;
      const text = await FileSystem.readAsStringAsync(file.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      // 预演：不落库，只算统计。格式错误在这里就会抛出人话。
      const merged = useLiquidStore.getState().previewImport(text);

      setState({
        status: 'previewing',
        message: null,
        pending: merged,
      });
    } catch (err) {
      setState({ status: 'error', message: toUserMessage(err, locale), pending: null });
    } finally {
      // 只释放「选文件」这段。预览还在等用户确认，
      // 但那时应该允许他去点别的（比如取消），所以锁在这里放开。
      busyRef.current = false;
    }
  }, [locale]);

  const confirmImport = useCallback(async () => {
    const merged = state.pending;
    if (!merged) return;

    if (busyRef.current) return;
    busyRef.current = true;

    setState({ status: 'importing', message: null, pending: merged });
    try {
      const summary: ImportSummary = await useLiquidStore.getState().applyImport(merged);
      const { summarizeImport } = await import('@liquid/core');
      setState({ status: 'done', message: summarizeImport(summary, locale), pending: null });
    } catch (err) {
      setState({ status: 'error', message: toUserMessage(err, locale), pending: null });
    } finally {
      busyRef.current = false;
    }
  }, [state.pending, locale]);

  const cancelImport = useCallback(() => {
    setState({ status: 'idle', message: null, pending: null });
  }, []);

  return {
    ...state,
    shareLibrary,
    backupToDownloads,
    pickAndPreview,
    confirmImport,
    cancelImport,
    dismiss,
  };
}

/** 给确认弹窗用：把预览结果压成几行给用户看的数字 */
export function previewLines(
  merged: ImportResult,
  locale: ResolvedLocale = 'zh',
): { label: string; value: string }[] {
  const isEn = locale === 'en';
  const s = merged.summary;
  const rows: { label: string; value: string }[] = [];

  const ingAdd = s.ingredients.added + s.ingredients.renamed;
  const recAdd = s.recipes.added + s.recipes.renamed;

  if (recAdd > 0) {
    rows.push({
      label: isEn ? 'Recipes' : '配方',
      value: isEn ? `+${recAdd} new` : `新增 ${recAdd} 个`,
    });
  }
  if (ingAdd > 0) {
    rows.push({
      label: isEn ? 'Ingredients' : '原料',
      value: isEn ? `+${ingAdd} new` : `新增 ${ingAdd} 种`,
    });
  }
  if (s.recipeCategories.added > 0) {
    rows.push({
      label: isEn ? 'Categories' : '分类',
      value: isEn ? `+${s.recipeCategories.added} new` : `新增 ${s.recipeCategories.added} 个`,
    });
  }

  const skipped = s.ingredients.skipped + s.recipes.skipped;
  if (skipped > 0) {
    rows.push({
      label: isEn ? 'Skipped Duplicates' : '重复跳过',
      value: isEn ? `${skipped} (already in library)` : `${skipped} 条（你已经有了）`,
    });
  }

  const renamed = s.ingredients.renamed + s.recipes.renamed;
  if (renamed > 0) {
    rows.push({
      label: isEn ? 'Saved as Copies' : '冲突另存',
      value: isEn ? `${renamed} (originals kept)` : `${renamed} 条（原件不变）`,
    });
  }
  if (s.danglingRefs.length > 0) {
    rows.push({
      label: isEn ? 'Missing Refs' : '引用缺失',
      value: isEn ? `${s.danglingRefs.length}` : `${s.danglingRefs.length} 处`,
    });
  }

  return rows;
}
