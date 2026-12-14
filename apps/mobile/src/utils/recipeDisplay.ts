/**
 * 配方列表卡片展示辅助工具（纯 UI 呈现映射，严禁包含任何理化计算公式）。
 *
 * 职责：
 *   1. 解析双语酒名（中英文混排、括号副名）为「中文主名 + 英文副名」以便高信噪比首行展示；
 *   2. 查找主基酒显示名（按原料分类与用量排序查找，不做 ABV/Brix 运算）；
 *   3. 聚合细粒度风味标签与关联自制备料 SOP 依赖列表。
 */

import type {
  AromaFamily,
  AromaTagDefinition,
  IngredientIndex,
  Recipe,
  ResolvedLocale,
} from '@liquid/types';
import { getIngredientName, getSeedSopName } from '../i18n/display';

export interface BilingualTitle {
  primary: string;
  secondary: string | null;
}

export interface RecipeFlavorBadge {
  id: string;
  label: string;
  family?: AromaFamily;
}

export interface LinkedPrepSop {
  key: string;
  label: string;
  sopRecipeId?: string;
  kind: 'process' | 'ingredient';
}

const CJK_RE = /[\u3400-\u9fff]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;
const UNIT_ONLY_RE = /^(?:ml|cl|oz|kg|g|l|bx|abv|ta|ph|sop|v\d+)$/i;

function isMeaningfulEnglishSubtitle(text: string): boolean {
  const trimmed = text.trim();
  if (!LATIN_WORD_RE.test(trimmed)) return false;
  if (CJK_RE.test(trimmed)) return false;
  const tokens = trimmed.split(/[\s/&·\-–—]+/).filter(Boolean);
  return tokens.some((tok) => LATIN_WORD_RE.test(tok) && !UNIT_ONLY_RE.test(tok));
}

/**
 * 将「Daiquiri 大吉利」「Peninsula（香茅大吉利）」「尼格罗尼 (Negroni)」等命名
 * 按当前语言拆分为主名与副名；纯中文或纯英文则保持原样不强拆。
 *
 * - 中文模式（'zh'）：中文主名 + 英文副名
 * - 英文模式（'en'）：英文主名（去除冗余中文副名；内置 SOP 自动映射到自然英文标题）
 */
export function splitBilingualRecipeName(
  rawName: string,
  locale: ResolvedLocale = 'zh',
): BilingualTitle {
  const name = rawName.trim();
  if (!name) {
    return { primary: locale === 'en' ? 'Untitled Recipe' : '未命名配方', secondary: null };
  }

  if (locale === 'en') {
    const seedSop = getSeedSopName(name, 'en');
    if (seedSop !== name) {
      return { primary: seedSop, secondary: null };
    }
  }

  if (!CJK_RE.test(name) || !LATIN_WORD_RE.test(name)) {
    return { primary: name, secondary: null };
  }

  // 1. 括号模式：例如 "Peninsula（香茅大吉利）" 或 "尼格罗尼 (Negroni)"
  const parenMatch = name.match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (parenMatch) {
    const outer = parenMatch[1]!.trim();
    const inner = parenMatch[2]!.trim();
    if (CJK_RE.test(inner) && isMeaningfulEnglishSubtitle(outer)) {
      return locale === 'en'
        ? { primary: outer, secondary: null }
        : { primary: inner, secondary: outer };
    }
    if (CJK_RE.test(outer) && isMeaningfulEnglishSubtitle(inner)) {
      return locale === 'en'
        ? { primary: inner, secondary: null }
        : { primary: outer, secondary: inner };
    }
  }

  // 2. 英文在前 + 中文在后：例如 "Daiquiri 大吉利" / "Old Fashioned 古典"
  const enFirstMatch = name.match(
    /^([A-Za-z][A-Za-z0-9\s'&.\-–—/]*?)\s+([\u3400-\u9fff].+)$/,
  );
  if (enFirstMatch) {
    const enPart = enFirstMatch[1]!.trim();
    const zhPart = enFirstMatch[2]!.trim();
    if (isMeaningfulEnglishSubtitle(enPart) && CJK_RE.test(zhPart)) {
      return locale === 'en'
        ? { primary: enPart, secondary: null }
        : { primary: zhPart, secondary: enPart };
    }
  }

  // 3. 中文在前 + 英文在后：例如 "大吉利 Daiquiri" / "曼哈顿 Manhattan"
  const zhFirstMatch = name.match(
    /^([\u3400-\u9fff].*?)\s+([A-Za-z][A-Za-z0-9\s'&.\-–—/]*)$/,
  );
  if (zhFirstMatch) {
    const zhPart = zhFirstMatch[1]!.trim();
    const enPart = zhFirstMatch[2]!.trim();
    if (CJK_RE.test(zhPart) && isMeaningfulEnglishSubtitle(enPart)) {
      return locale === 'en'
        ? { primary: enPart, secondary: null }
        : { primary: zhPart, secondary: enPart };
    }
  }

  return { primary: name, secondary: null };
}

/**
 * 提取配方核心基酒短名（纯元数据查找，不含理化算式）。
 * 优先取 `category === 'spirit'` 中用量最大项，其次取含酒精原料用量最大项，最后回退首行原料或无酒精提示。
 */
export function extractBaseSpiritLabel(
  recipe: Recipe,
  ingredientById: IngredientIndex,
  locale: ResolvedLocale = 'zh',
): string {
  if (recipe.lines.length === 0) return locale === 'en' ? 'No ingredients' : '待投料';

  let bestSpirit: { name: string; volume: number } | null = null;
  let bestAlcoholic: { name: string; volume: number } | null = null;
  let firstResolved: string | null = null;

  for (const line of recipe.lines) {
    const ing = ingredientById.get(line.ingredientId);
    if (!ing) continue;
    const rawName = getIngredientName(ing, locale);
    const shortName = rawName.split(/[（(]/)[0]?.trim() || rawName;
    if (firstResolved === null) firstResolved = shortName;

    if (ing.category === 'spirit') {
      if (bestSpirit === null || line.volumeMl > bestSpirit.volume) {
        bestSpirit = { name: shortName, volume: line.volumeMl };
      }
    }
    if (ing.abv > 0) {
      if (bestAlcoholic === null || line.volumeMl > bestAlcoholic.volume) {
        bestAlcoholic = { name: shortName, volume: line.volumeMl };
      }
    }
  }

  return (
    bestSpirit?.name ??
    bestAlcoholic?.name ??
    firstResolved ??
    (locale === 'en' ? 'Non-alcoholic' : '无酒精')
  );
}

/**
 * 汇总配方的细粒度风味标签（优先配方自身标注，再补齐投料原料香气标签，去重）。
 */
export function collectRecipeFlavorTags(
  recipe: Recipe,
  ingredientById: IngredientIndex,
  tagRegistry: ReadonlyMap<string, AromaTagDefinition>,
  locale: ResolvedLocale = 'zh',
): RecipeFlavorBadge[] {
  const seen = new Set<string>();
  const out: RecipeFlavorBadge[] = [];

  const pushTag = (rawId: string): void => {
    const id = rawId.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const def = tagRegistry.get(id);
    out.push({
      id,
      label: locale === 'en' ? (def?.en ?? def?.zh ?? id) : (def?.zh ?? id),
      family: def?.family,
    });
  };

  for (const tag of recipe.aromaTags ?? []) {
    pushTag(tag);
  }
  for (const line of recipe.lines) {
    const ing = ingredientById.get(line.ingredientId);
    if (!ing) continue;
    for (const tag of ing.aromaTags ?? []) {
      pushTag(tag);
    }
  }

  return out;
}

/**
 * 收集配方依赖的自制备料与关联工艺 SOP（用于列表微胶囊状态徽章与依赖展开预览）。
 */
export function collectLinkedPrepSops(
  recipe: Recipe,
  ingredientById: IngredientIndex,
  recipeIndex: ReadonlyMap<string, Recipe>,
  locale: ResolvedLocale = 'zh',
): LinkedPrepSop[] {
  const seen = new Set<string>();
  const out: LinkedPrepSop[] = [];

  if (recipe.sopId) {
    const sop = recipeIndex.get(recipe.sopId);
    const key = `sop:${recipe.sopId}`;
    seen.add(key);
    out.push({
      key,
      label: sop
        ? getSeedSopName(sop.name, locale)
        : locale === 'en'
          ? 'Linked Process SOP'
          : '关联工艺 SOP',
      sopRecipeId: sop?.id,
      kind: 'process',
    });
  }

  for (const line of recipe.lines) {
    const ing = ingredientById.get(line.ingredientId);
    if (!ing || (!ing.recipeId && !ing.isHomemade)) continue;
    const linkedSop = ing.recipeId ? recipeIndex.get(ing.recipeId) : undefined;
    const key = linkedSop ? `sop:${linkedSop.id}` : `ing:${ing.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: getIngredientName(ing, locale),
      sopRecipeId: linkedSop?.id,
      kind: 'ingredient',
    });
  }

  return out;
}
