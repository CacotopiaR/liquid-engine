/**
 * 导入导出测试。
 *
 * 重点不是「能不能 parse」，而是三个会静默出错的点：
 *   1. id 撞车 → 会不会覆盖掉本地配方（必须不覆盖，两条都留）
 *   2. 引用重建 → 撞车后新条目的 lines / prepComponents / recipeId 是否指向**新 id**
 *   3. 坏数据 → 对方没一起发来的原料，是否被报出来而不是悄悄丢掉
 *
 * 这三种错误都不会抛异常，只会让用户某天点开某条配方时发现「原料是空的」。
 */

import type { AromaTagDefinition, Ingredient, Recipe, RecipeCategory } from '@liquid/types';
import {
  AROMA_TAG_ALLOWED_KEYS,
  buildExportPayload,
  categoryFingerprint,
  exportFileName,
  INGREDIENT_ALLOWED_KEYS,
  ingredientFingerprint,
  mergeImport,
  parseTransfer,
  PREP_COMPONENT_ALLOWED_KEYS,
  PROVENANCE_ALLOWED_KEYS,
  RECIPE_ALLOWED_KEYS,
  RECIPE_CATEGORY_ALLOWED_KEYS,
  RECIPE_LINE_ALLOWED_KEYS,
  recipeFingerprint,
  SOP_CRITICAL_PARAMS_ALLOWED_KEYS,
  SOP_STEP_ALLOWED_KEYS,
  summarizeImport,
  TRANSFER_ENVELOPE_ALLOWED_KEYS,
  TRANSFER_FORMAT,
  TRANSFER_VERSION,
  TransferFormatError,
  VISUAL_LIQUID_LAYER_ALLOWED_KEYS,
  VISUAL_OVERRIDE_ALLOWED_KEYS,
  type TransferPayload,
} from '../src/transfer/transfer';

// ———————————————————— 造数据 ————————————————————

function ing(over: Partial<Ingredient> & { id: string; name: string }): Ingredient {
  return {
    category: 'spirit',
    abv: 40,
    brix: 0,
    ta: 0,
    density: 0.95,
    aromaTags: [],
    isHomemade: false,
    ...over,
  };
}

function rec(over: Partial<Recipe> & { id: string; name: string }): Recipe {
  return { technique: 'shaken', lines: [], ...over };
}

function cat(over: Partial<RecipeCategory> & { id: string; name: string }): RecipeCategory {
  return { order: 10, kind: 'drink', ...over };
}

function empty() {
  return {
    ingredients: [] as Ingredient[],
    recipes: [] as Recipe[],
    recipeCategories: [] as RecipeCategory[],
    aromaTags: [] as AromaTagDefinition[],
  };
}

function payload(over: Partial<TransferPayload> = {}): TransferPayload {
  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: '2026-11-03T00:00:00.000Z',
    ingredients: [],
    recipes: [],
    recipeCategories: [],
    aromaTags: [],
    ...over,
  };
}

// ———————————————————— 解析 ————————————————————

describe('parseTransfer 的拒收路径', () => {
  it('不是 JSON', () => {
    expect(() => parseTransfer('随便一段文字')).toThrow(TransferFormatError);
  });

  it('是 JSON 但不是对象', () => {
    expect(() => parseTransfer('[1,2,3]')).toThrow(TransferFormatError);
  });

  it('不是本 app 的文件', () => {
    expect(() => parseTransfer(JSON.stringify({ hello: 'world' }))).toThrow(/不是 LiquidEngine/);
  });

  it('版本号比本机新 → 拒收并让人升级', () => {
    const p = payload({ version: 99 });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(/请先升级/);
  });

  it('缺版本号 → 拒收', () => {
    const p = { ...payload(), version: undefined };
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('空导出（没有配方也没有原料）→ 拒收', () => {
    expect(() => parseTransfer(JSON.stringify(payload()))).toThrow(/没有配方也没有原料/);
  });

  // 策略变更：以前是「过滤垃圾、其余照收」，现在是「整批拒绝」。
  //
  // 为什么改了：静默过滤会让用户少导了几条却毫不知情 —— 这本身就是数据丢失。
  // 宁可让他重新导出一份，也不能给他一个「看起来成功、其实少了东西」的库。
  it('数组里混了垃圾条目 → 整批拒绝，不静默丢弃', () => {
    const p = payload({
      ingredients: [
        { id: 'a', name: '好的', category: 'spirit', abv: 40, brix: 0, ta: 0, density: 1, aromaTags: [], isHomemade: false },
        { name: '缺 id' } as never,
      ],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('数组里有 null 条目 → 整批拒绝', () => {
    const p = payload({
      ingredients: [
        { id: 'a', name: '好的', category: 'spirit', abv: 40, brix: 0, ta: 0, density: 1, aromaTags: [], isHomemade: false },
        null as never,
      ],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('合法文件能完整读回', () => {
    const p = payload({
      ingredients: [ing({ id: 'i1', name: '金酒' })],
      recipes: [rec({ id: 'r1', name: '马天尼' })],
      recipeCategories: [cat({ id: 'c1', name: '经典' })],
      exportedBy: '阿鲸',
    });
    const parsed = parseTransfer(JSON.stringify(p));
    expect(parsed.ingredients).toHaveLength(1);
    expect(parsed.recipes).toHaveLength(1);
    expect(parsed.recipeCategories).toHaveLength(1);
    expect(parsed.exportedBy).toBe('阿鲸');
  });
});

// ———————————————————— 导出 ————————————————————

describe('导出', () => {
  it('只导自定义标签，内置的不导', () => {
    const p = buildExportPayload({
      ...empty(),
      aromaTags: [
        { id: 'limonene', en: 'Limonene', zh: '柠檬烯', family: 'citrus' },
        { id: 'my-tag', en: 'Mine', zh: '自定义', family: 'citrus', isCustom: true },
      ],
    });
    expect(p.aromaTags).toHaveLength(1);
    expect(p.aromaTags![0]!.id).toBe('my-tag');
  });

  it('不导出历史/酒架（格式里根本没有这两个字段）', () => {
    const p = buildExportPayload(empty());
    expect(Object.keys(p).sort()).toEqual(
      ['aromaTags', 'exportedAt', 'format', 'ingredients', 'recipeCategories', 'recipes', 'version'].sort(),
    );
  });

  it('是深拷贝：改导出结果不影响原数据', () => {
    const source = { ...empty(), ingredients: [ing({ id: 'i1', name: '金酒' })] };
    const p = buildExportPayload(source);
    p.ingredients[0]!.name = '改过了';
    expect(source.ingredients[0]!.name).toBe('金酒');
  });

  it('文件名带日期，一眼看出是什么时候的', () => {
    const name = exportFileName(new Date(2026, 10, 3, 23, 5));
    expect(name).toBe('液剂引擎-配方库-20261103-2305.json');
  });

  it('导出的东西能被自己读回来（往返一致）', () => {
    const source = {
      ...empty(),
      ingredients: [ing({ id: 'i1', name: '金酒' })],
      recipes: [rec({ id: 'r1', name: '马天尼', lines: [{ ingredientId: 'i1', volumeMl: 60 }] })],
      recipeCategories: [cat({ id: 'c1', name: '经典' })],
    };
    const p = buildExportPayload(source);
    const back = parseTransfer(JSON.stringify(p));
    expect(back.ingredients).toHaveLength(1);
    expect(back.recipes[0]!.lines[0]!.volumeMl).toBe(60);
  });
});

// ———————————————————— 合并：无冲突 ————————————————————

describe('合并到空库', () => {
  it('全部新增', () => {
    const r = mergeImport(empty(), payload({
      ingredients: [ing({ id: 'i1', name: '金酒' })],
      recipes: [rec({ id: 'r1', name: '马天尼' })],
      recipeCategories: [cat({ id: 'c1', name: '经典' })],
    }));
    expect(r.ingredients).toHaveLength(1);
    expect(r.recipes).toHaveLength(1);
    expect(r.recipeCategories).toHaveLength(1);
    expect(r.summary.ingredients.added).toBe(1);
    expect(r.summary.idRemaps).toHaveLength(0);
  });

  it('导入的原料被标为自定义（不是内置）', () => {
    const r = mergeImport(empty(), payload({
      ingredients: [ing({ id: 'i1', name: '金酒' })],
    }));
    expect(r.ingredients[0]!.isCustom).toBe(true);
  });
});

// ———————————————————— 合并：id 冲突（核心）—————————————————————

describe('id 撞车 —— 绝不静默覆盖', () => {
  const local = {
    ...empty(),
    ingredients: [ing({ id: 'ing-1', name: '我的金酒', abv: 47 })],
    recipes: [rec({ id: 'recipe-1', name: '我的配方' })],
    recipeCategories: [cat({ id: 'cat-1', name: '我的分类' })],
  };
  const incoming = payload({
    ingredients: [ing({ id: 'ing-1', name: '他的金酒', abv: 40 })],
    recipes: [rec({ id: 'recipe-1', name: '他的配方' })],
    recipeCategories: [cat({ id: 'cat-1', name: '他的分类' })],
  });

  it('默认策略下本地原件一个字段都不变', () => {
    const r = mergeImport(local, incoming);
    const mine = r.ingredients.find((i) => i.id === 'ing-1')!;
    expect(mine.name).toBe('我的金酒');
    expect(mine.abv).toBe(47);
  });

  it('撞车的条目被另存为新 id，两条都在', () => {
    const r = mergeImport(local, incoming);
    expect(r.ingredients).toHaveLength(2);
    expect(r.recipes).toHaveLength(2);
    expect(r.recipeCategories).toHaveLength(2);
    expect(r.summary.ingredients.renamed).toBe(1);
    expect(r.summary.recipes.renamed).toBe(1);
    expect(r.summary.recipeCategories.renamed).toBe(1);
  });

  it('新条目的名字带「导入」后缀，一眼看出来源', () => {
    const r = mergeImport(local, incoming);
    const theirs = r.ingredients.find((i) => i.id !== 'ing-1')!;
    expect(theirs.name).toBe('他的金酒（导入 2）');
  });

  it('idRemaps 记录了完整的从旧到新映射', () => {
    const r = mergeImport(local, incoming);
    expect(r.summary.idRemaps).toHaveLength(3);
    const kinds = r.summary.idRemaps.map((x) => x.kind).sort();
    expect(kinds).toEqual(['category', 'ingredient', 'recipe']);
    for (const remap of r.summary.idRemaps) {
      expect(remap.from).not.toBe(remap.to);
      expect(remap.to.length).toBeGreaterThan(0);
    }
  });

  it('内容完全相同 → 跳过，不制造重复', () => {
    const same = payload({
      ingredients: [ing({ id: 'ing-1', name: '我的金酒', abv: 47 })],
    });
    const r = mergeImport(local, same);
    expect(r.ingredients).toHaveLength(1);
    expect(r.summary.ingredients.skipped).toBe(1);
    expect(r.summary.ingredients.renamed).toBe(0);
  });

  it('overwrite 策略：用对方的覆盖', () => {
    const r = mergeImport(local, incoming, { policy: 'overwrite' });
    expect(r.ingredients).toHaveLength(1);
    expect(r.ingredients[0]!.name).toBe('他的金酒');
    expect(r.summary.ingredients.updated).toBe(1);
  });

  it('skip 策略：保留本地，丢掉对方的', () => {
    const r = mergeImport(local, incoming, { policy: 'skip' });
    expect(r.ingredients).toHaveLength(1);
    expect(r.ingredients[0]!.name).toBe('我的金酒');
    expect(r.summary.ingredients.skipped).toBe(1);
  });

  it('新生成的 id 不会和已有的再撞（多条同时撞）', () => {
    const many = payload({
      ingredients: [
        ing({ id: 'ing-1', name: 'A', abv: 1 }),
        ing({ id: 'ing-1', name: 'B', abv: 2 }),
        ing({ id: 'ing-1', name: 'C', abv: 3 }),
      ],
    });
    const r = mergeImport(local, many);
    const ids = r.ingredients.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ———————————————————— 引用重建（最容易静默出错）————————————————————

describe('引用重建', () => {
  it('配方投料指向撞车后的新原料 id，而不是旧 id', () => {
    const local = { ...empty(), ingredients: [ing({ id: 'ing-1', name: '本地金酒', abv: 47 })] };
    const incoming = payload({
      ingredients: [ing({ id: 'ing-1', name: '他的金酒', abv: 40 })],
      recipes: [
        rec({
          id: 'r-new',
          name: '他的配方',
          lines: [{ ingredientId: 'ing-1', volumeMl: 60 }],
        }),
      ],
    });
    const r = mergeImport(local, incoming);

    const newIng = r.ingredients.find((i) => i.id !== 'ing-1')!;
    const newRecipe = r.recipes.find((x) => x.id === 'r-new')!;
    // 关键断言：必须指向**新**原料，否则会串到本地那瓶 47 度的金酒上
    expect(newRecipe.lines[0]!.ingredientId).toBe(newIng.id);
    expect(newRecipe.lines[0]!.ingredientId).not.toBe('ing-1');
  });

  it('SOP 的成分引用也被重建', () => {
    const local = { ...empty(), ingredients: [ing({ id: 'ing-sugar', name: '本地糖', abv: 0 })] };
    const incoming = payload({
      ingredients: [ing({ id: 'ing-sugar', name: '他的糖', abv: 0 })],
      recipes: [
        rec({
          id: 'sop-1',
          name: '糖浆',
          isHomemadeComponent: true,
          prepComponents: [{ ingredientId: 'ing-sugar', massG: 500 }],
        }),
      ],
    });
    const r = mergeImport(local, incoming);
    const newIng = r.ingredients.find((i) => i.id !== 'ing-sugar')!;
    const sop = r.recipes.find((x) => x.id === 'sop-1')!;
    expect(sop.prepComponents![0]!.ingredientId).toBe(newIng.id);
  });

  it('自制原料的 recipeId 指向撞车后的新配方 id', () => {
    const local = { ...empty(), recipes: [rec({ id: 'recipe-1', name: '本地 SOP' })] };
    const incoming = payload({
      ingredients: [
        ing({ id: 'i1', name: '糖浆', isHomemade: true, recipeId: 'recipe-1' }),
      ],
      recipes: [rec({ id: 'recipe-1', name: '他的 SOP', isHomemadeComponent: true })],
    });
    const r = mergeImport(local, incoming);
    const newRecipe = r.recipes.find((x) => x.id !== 'recipe-1')!;
    const newIng = r.ingredients.find((i) => i.id === 'i1')!;
    // 原料要指向**新**那条 SOP，否则会串到本地那条上
    expect(newIng.recipeId).toBe(newRecipe.id);
  });

  it('配方的 categoryId 指向撞车后的新分类 id', () => {
    const local = { ...empty(), recipeCategories: [cat({ id: 'cat-1', name: '本地分类' })] };
    const incoming = payload({
      recipeCategories: [cat({ id: 'cat-1', name: '他的分类' })],
      recipes: [rec({ id: 'r1', name: '配方', categoryId: 'cat-1' })],
    });
    const r = mergeImport(local, incoming);
    const newCat = r.recipeCategories.find((c) => c.id !== 'cat-1')!;
    expect(r.recipes[0]!.categoryId).toBe(newCat.id);
  });

  it('顺序颠倒也能正确重建（配方先出现在包里）', () => {
    // incoming 里 recipes 在 ingredients 之前被处理过也要对 —— 靠的是最后统一回填
    const incoming = payload({
      recipes: [rec({ id: 'r1', name: '配方', lines: [{ ingredientId: 'i1', volumeMl: 30 }] })],
      ingredients: [ing({ id: 'i1', name: '金酒' })],
    });
    const r = mergeImport(empty(), incoming);
    expect(r.recipes[0]!.lines[0]!.ingredientId).toBe('i1');
    expect(r.summary.danglingRefs).toHaveLength(0);
  });
});

// ———————————————————— 坏数据 ————————————————————

describe('坏数据要报出来，不能假装没事', () => {
  it('配方引用了包里没有的原料 → 进 danglingRefs', () => {
    const incoming = payload({
      recipes: [rec({ id: 'r1', name: '配方', lines: [{ ingredientId: 'ghost', volumeMl: 30 }] })],
      ingredients: [],
    });
    const r = mergeImport(empty(), incoming);
    expect(r.summary.danglingRefs.length).toBeGreaterThan(0);
    expect(r.summary.danglingRefs.join(' ')).toContain('ghost');
  });

  it('自制原料的 SOP 不在包里 → 报出来', () => {
    const incoming = payload({
      ingredients: [ing({ id: 'i1', name: '糖浆', isHomemade: true, recipeId: 'missing-sop' })],
    });
    const r = mergeImport(empty(), incoming);
    expect(r.summary.danglingRefs.join(' ')).toContain('missing-sop');
  });

  it('同一处坏引用只报一次（不重复刷屏）', () => {
    const incoming = payload({
      recipes: [
        rec({ id: 'r1', name: '配方A', lines: [{ ingredientId: 'ghost', volumeMl: 10 }] }),
      ],
    });
    const r = mergeImport(empty(), incoming);
    const ghostHits = r.summary.danglingRefs.filter((x) => x.includes('ghost'));
    expect(new Set(ghostHits).size).toBe(ghostHits.length);
  });

  it('坏引用不会让整个导入失败 —— 其余数据照常进来', () => {
    const incoming = payload({
      ingredients: [ing({ id: 'good', name: '好原料' })],
      recipes: [rec({ id: 'r1', name: '半坏配方', lines: [{ ingredientId: 'ghost', volumeMl: 10 }] })],
    });
    const r = mergeImport(empty(), incoming);
    expect(r.ingredients).toHaveLength(1);
    expect(r.recipes).toHaveLength(1);
  });
});

// ———————————————————— 指纹 ————————————————————

describe('内容指纹', () => {
  it('原料：改名字算不同', () => {
    expect(ingredientFingerprint(ing({ id: 'a', name: '甲' })))
      .not.toBe(ingredientFingerprint(ing({ id: 'a', name: '乙' })));
  });

  it('原料：只改 id 不算不同（id 不参与指纹）', () => {
    expect(ingredientFingerprint(ing({ id: 'a', name: '甲' })))
      .toBe(ingredientFingerprint(ing({ id: 'b', name: '甲' })));
  });

  it('配料：体积不同算不同', () => {
    const a = rec({ id: 'r', name: 'X', lines: [{ ingredientId: 'i', volumeMl: 30 }] });
    const b = rec({ id: 'r', name: 'X', lines: [{ ingredientId: 'i', volumeMl: 45 }] });
    expect(recipeFingerprint(a)).not.toBe(recipeFingerprint(b));
  });

  it('分类：只改名字算不同', () => {
    expect(categoryFingerprint(cat({ id: 'c', name: 'A' })))
      .not.toBe(categoryFingerprint(cat({ id: 'c', name: 'B' })));
  });
});

// ———————————————————— 用户提示文案 ————————————————————

describe('导入结果的人话总结', () => {
  it('全新增', () => {
    const r = mergeImport(empty(), payload({
      ingredients: [ing({ id: 'i1', name: '金酒' })],
      recipes: [rec({ id: 'r1', name: '马天尼' })],
    }));
    const msg = summarizeImport(r.summary);
    expect(msg).toContain('已导入');
    expect(msg).toContain('配方');
  });

  it('全是重复 → 明确说「你已经有了」', () => {
    const local = { ...empty(), ingredients: [ing({ id: 'i1', name: '金酒' })] };
    const r = mergeImport(local, payload({ ingredients: [ing({ id: 'i1', name: '金酒' })] }));
    expect(summarizeImport(r.summary)).toContain('都已经有了');
  });

  it('有冲突改名 → 说明原件没动', () => {
    const local = { ...empty(), ingredients: [ing({ id: 'i1', name: '金酒', abv: 47 })] };
    const r = mergeImport(local, payload({ ingredients: [ing({ id: 'i1', name: '金酒', abv: 40 })] }));
    expect(summarizeImport(r.summary)).toContain('原件没动');
  });

  it('有坏引用 → 告诉用户有几处', () => {
    const r = mergeImport(empty(), payload({
      recipes: [rec({ id: 'r1', name: 'X', lines: [{ ingredientId: 'ghost', volumeMl: 1 }] })],
    }));
    expect(summarizeImport(r.summary)).toContain('缺失');
  });
});

// ════════════════════════════════════════════════════════════════════
// 回归：一轮审查中发现的真实数据安全缺陷
//
// 下面每一条都对应一个**被独立复现过**的缺陷，不是假设。
// 保留它们的原因：这些错误都不会抛异常，只会静默丢数据或改错引用，
// 一旦回归，靠人工测试几乎发现不了。
// ════════════════════════════════════════════════════════════════════

describe('回归 · 本地原件不被污染（缺陷 A）', () => {
  it('本地原料的 SOP 引用不会被改到导入包里另存的同名 SOP', () => {
    // 本地：自制原料指向本地 SOP
    const localIng = ing({ id: 'ing-syrup', name: '本地糖浆', isHomemade: true, recipeId: 'recipe-sop' });
    const localSop = rec({ id: 'recipe-sop', name: '本地 SOP', isHomemadeComponent: true });
    const local = { ...empty(), ingredients: [localIng], recipes: [localSop] };

    // 导入包：同 id 但内容不同的 SOP，会撞车另存
    const incoming = payload({
      recipes: [rec({ id: 'recipe-sop', name: '他的 SOP', isHomemadeComponent: true, steps: ['不同'] })],
    });

    const r = mergeImport(local, incoming);
    const after = r.ingredients.find((i) => i.id === 'ing-syrup')!;

    // 缺陷表现：recipeId 被改成 recipe-imp…
    expect(after.recipeId).toBe('recipe-sop');
    // 而且原料本身没被新增一条
    expect(r.ingredients).toHaveLength(1);
  });

  it('多个本地原料都不受影响', () => {
    const local = {
      ...empty(),
      ingredients: [
        ing({ id: 'i1', name: '糖浆A', isHomemade: true, recipeId: 'sop-1' }),
        ing({ id: 'i2', name: '糖浆B', isHomemade: true, recipeId: 'sop-2' }),
      ],
      recipes: [
        rec({ id: 'sop-1', name: 'SOP1', isHomemadeComponent: true }),
        rec({ id: 'sop-2', name: 'SOP2', isHomemadeComponent: true }),
      ],
    };
    const incoming = payload({
      recipes: [
        rec({ id: 'sop-1', name: '别的SOP1', isHomemadeComponent: true, steps: ['x'] }),
        rec({ id: 'sop-2', name: '别的SOP2', isHomemadeComponent: true, steps: ['y'] }),
      ],
    });
    const r = mergeImport(local, incoming);
    expect(r.ingredients.find((i) => i.id === 'i1')!.recipeId).toBe('sop-1');
    expect(r.ingredients.find((i) => i.id === 'i2')!.recipeId).toBe('sop-2');
  });
});

describe('回归 · 配方不因未重映射而被误判重复（缺陷 B）', () => {
  it('原料已另存时，同字面配方也必须另存，不留孤儿原料', () => {
    const local = {
      ...empty(),
      ingredients: [ing({ id: 'ing-gin', name: '金酒', abv: 47 })],
      recipes: [rec({ id: 'recipe-x', name: '马天尼', lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }] })],
    };
    const incoming = payload({
      ingredients: [ing({ id: 'ing-gin', name: '金酒', abv: 40 })],
      recipes: [rec({ id: 'recipe-x', name: '马天尼', lines: [{ ingredientId: 'ing-gin', volumeMl: 60 }] })],
    });

    const r = mergeImport(local, incoming);
    const newIngId = r.summary.idRemaps.find((x) => x.kind === 'ingredient')?.to;

    // 新原料必须被某条配方引用，不能是孤儿
    expect(newIngId).toBeDefined();
    const referenced = r.recipes.some((x) => x.lines.some((l) => l.ingredientId === newIngId));
    expect(referenced).toBe(true);
  });
});

describe('回归 · 重复导入收敛（缺陷 C）', () => {
  const conflictLocal = {
    ...empty(),
    ingredients: [ing({ id: 'ing-1', name: '金酒', abv: 47 })],
    recipes: [rec({ id: 'r-1', name: '马天尼', lines: [{ ingredientId: 'ing-1', volumeMl: 60 }] })],
  };
  const conflictIncoming = payload({
    ingredients: [ing({ id: 'ing-1', name: '金酒', abv: 40 })],
    recipes: [rec({ id: 'r-1', name: '马天尼', lines: [{ ingredientId: 'ing-1', volumeMl: 60 }] })],
  });

  const toState = (r: ReturnType<typeof mergeImport>) => ({
    ingredients: r.ingredients,
    recipes: r.recipes,
    recipeCategories: r.recipeCategories,
    aromaTags: r.aromaTags,
  });

  it('连续导入 3 次，条目数不再增长', () => {
    const first = mergeImport(conflictLocal, conflictIncoming);
    const second = mergeImport(toState(first), conflictIncoming);
    const third = mergeImport(toState(second), conflictIncoming);

    const counts = (r: typeof first) => [r.ingredients.length, r.recipes.length];
    expect(counts(second)).toEqual(counts(first));
    expect(counts(third)).toEqual(counts(first));
  });

  it('收敛后本地原件仍然完好', () => {
    const first = mergeImport(conflictLocal, conflictIncoming);
    const second = mergeImport(toState(first), conflictIncoming);
    const third = mergeImport(toState(second), conflictIncoming);
    const original = third.ingredients.find((i) => i.id === 'ing-1')!;
    expect(original.name).toBe('金酒');
    expect(original.abv).toBe(47);
  });

  it('收敛靠的是「认出上次导入的同一份内容」，不是丢弃差异', () => {
    // 第二遍导入应报告 skipped，而不是 added/renamed
    const first = mergeImport(conflictLocal, conflictIncoming);
    const second = mergeImport(toState(first), conflictIncoming);
    expect(second.summary.ingredients.skipped).toBe(1);
    expect(second.summary.ingredients.renamed).toBe(0);
  });
});

describe('回归 · 指纹不能丢真实差异', () => {
  it('只差 density 也要判为不同', () => {
    const a = ing({ id: 'a', name: '糖浆', density: 1.2 });
    const b = ing({ id: 'a', name: '糖浆', density: 1.4 });
    expect(ingredientFingerprint(a)).not.toBe(ingredientFingerprint(b));
  });

  it('只差 SOAP 步骤也要判为不同', () => {
    const a = rec({ id: 'r', name: '糖浆', isHomemadeComponent: true, steps: ['一分钟'] });
    const b = rec({ id: 'r', name: '糖浆', isHomemadeComponent: true, steps: ['五分钟'] });
    expect(recipeFingerprint(a)).not.toBe(recipeFingerprint(b));
  });

  it('只差 customDilution 也要判为不同', () => {
    const a = rec({ id: 'r', name: 'X', customDilution: 0.1 });
    const b = rec({ id: 'r', name: 'X', customDilution: 0.3 });
    expect(recipeFingerprint(a)).not.toBe(recipeFingerprint(b));
  });

  it('provenance 是对象时不能退化成 [object Object]', () => {
    const a = ing({ id: 'a', name: 'X', provenance: { source: 'A' } as never });
    const b = ing({ id: 'a', name: 'X', provenance: { source: 'B' } as never });
    expect(ingredientFingerprint(a)).not.toBe(ingredientFingerprint(b));
    expect(ingredientFingerprint(a)).not.toContain('[object Object]');
  });

  it('对象属性顺序不影响指纹', () => {
    const a = ing({ id: 'a', name: 'X', provenance: { x: 1, y: 2 } as never });
    const b = ing({ id: 'a', name: 'X', provenance: { y: 2, x: 1 } as never });
    expect(ingredientFingerprint(a)).toBe(ingredientFingerprint(b));
  });

  it('风味标签顺序不影响指纹', () => {
    const a = ing({ id: 'a', name: 'X', aromaTags: ['b', 'a'] });
    const b = ing({ id: 'a', name: 'X', aromaTags: ['a', 'b'] });
    expect(ingredientFingerprint(a)).toBe(ingredientFingerprint(b));
  });
});

describe('回归 · 严格校验拒绝畸形结构', () => {
  it('lines 不是数组 → 拒绝', () => {
    const p = payload({ recipes: [rec({ id: 'r', name: 'X', lines: {} as never })] });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('配料缺 ingredientId → 拒绝', () => {
    const p = payload({
      recipes: [rec({ id: 'r', name: 'X', lines: [{ volumeMl: 30 } as never] })],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('配料 volumeMl 是 NaN → 拒绝', () => {
    const p = payload({
      recipes: [rec({ id: 'r', name: 'X', lines: [{ ingredientId: 'i', volumeMl: NaN }] })],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('原料缺物理字段 → 拒绝', () => {
    const p = payload({ ingredients: [{ id: 'i', name: 'X' } as never] });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('原料 abv 是字符串 → 拒绝', () => {
    const p = payload({
      ingredients: [{ id: 'i', name: 'X', abv: '40', brix: 0, ta: 0, density: 1 } as never],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('同批重复原料 id → 拒绝', () => {
    const p = payload({
      ingredients: [ing({ id: 'dup', name: 'A', abv: 40 }), ing({ id: 'dup', name: 'A', abv: 20 })],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('同批重复配方 id → 拒绝', () => {
    const p = payload({ recipes: [rec({ id: 'dup', name: 'A' }), rec({ id: 'dup', name: 'B' })] });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('prepComponents 不是数组 → 拒绝', () => {
    const p = payload({
      recipes: [rec({ id: 'r', name: 'X', prepComponents: 'bad' as never })],
    });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('steps 里混了非字符串 → 拒绝', () => {
    const p = payload({ recipes: [rec({ id: 'r', name: 'X', steps: [1, 2] as never })] });
    expect(() => parseTransfer(JSON.stringify(p))).toThrow(TransferFormatError);
  });

  it('合法文件不被误伤', () => {
    const p = payload({
      ingredients: [
        ing({
          id: 'i1',
          name: '金酒',
          provenance: {
            source: 'open_food_facts',
            sourceUrl: 'https://world.openfoodfacts.org/',
            confidence: 0.85,
            tagOrigin: 'llm',
          },
        }),
      ],
      recipes: [rec({ id: 'r1', name: '马天尼', lines: [{ ingredientId: 'i1', volumeMl: 60 }], steps: ['搅拌'] })],
      recipeCategories: [cat({ id: 'c1', name: '经典' })],
    });
    const parsed = parseTransfer(JSON.stringify(p));
    expect(parsed.ingredients).toHaveLength(1);
    expect(parsed.ingredients[0]!.provenance?.source).toBe('open_food_facts');
    expect(parsed.recipes).toHaveLength(1);
  });

  it('原料 provenance 为非法数组或非法数值时 → 拒绝', () => {
    const p1 = payload({
      ingredients: [ing({ id: 'i1', name: '金酒', provenance: [1, 2] as never })],
    });
    expect(() => parseTransfer(JSON.stringify(p1))).toThrow(TransferFormatError);

    const p2 = payload({
      ingredients: [
        ing({ id: 'i1', name: '金酒', provenance: { source: 'user', confidence: 'high' } as never }),
      ],
    });
    expect(() => parseTransfer(JSON.stringify(p2))).toThrow(TransferFormatError);
  });
});

// ════════════════════════════════════════════════════════════════════
// 安全 · 导出/导入显式字段白名单与防泄密守卫（T0-1a）
// ════════════════════════════════════════════════════════════════════

describe('安全 · 导出/导入字段白名单与防泄密', () => {
  const SENSITIVE_KEYS = [
    'apiKey',
    'APIKey',
    'token',
    'accessToken',
    'secret',
    'clientSecret',
    'password',
    'Password',
    'authorization',
    'Authorization',
  ] as const;

  const SENSITIVE_VALUES = [
    'SENTINEL_API_KEY_VAL_01',
    'SENTINEL_UPPER_APIKEY_VAL_02',
    'SENTINEL_TOKEN_VAL_03',
    'SENTINEL_ACCESS_TOKEN_VAL_04',
    'SENTINEL_SECRET_VAL_05',
    'SENTINEL_CLIENT_SECRET_VAL_06',
    'SENTINEL_PASSWORD_VAL_07',
    'SENTINEL_UPPER_PASSWORD_VAL_08',
    'SENTINEL_AUTH_HEADER_VAL_09',
    'SENTINEL_UPPER_AUTH_VAL_10',
    'SENTINEL_NESTED_AUTH_VAL_11',
    'SENTINEL_OPTION_LEAK_VAL_12',
    'SENTINEL_PROVENANCE_LEAK_13',
    'SENTINEL_LINE_LEAK_14',
    'SENTINEL_PREP_LEAK_15',
    'SENTINEL_VISUAL_LEAK_16',
    'SENTINEL_LAYER_LEAK_17',
    'SENTINEL_SOP_STEP_LEAK_18',
    'SENTINEL_SOP_PARAM_LEAK_19',
    'SENTINEL_CAT_LEAK_20',
    'SENTINEL_TAG_LEAK_21',
  ] as const;

  function collectAllKeys(node: unknown, acc = new Set<string>()): Set<string> {
    if (Array.isArray(node)) {
      for (const item of node) collectAllKeys(item, acc);
    } else if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        acc.add(k);
        collectAllKeys(v, acc);
      }
    }
    return acc;
  }

  function assertNoSensitiveLeak(serializedJson: string, parsedObj: unknown): void {
    const keys = collectAllKeys(parsedObj);
    for (const key of SENSITIVE_KEYS) {
      expect(serializedJson).not.toContain(`"${key}"`);
      expect(keys.has(key)).toBe(false);
    }
    for (const k of keys) {
      expect(k.toLowerCase()).not.toMatch(/apikey|token|secret|password|authorization/);
    }
    for (const val of SENSITIVE_VALUES) {
      expect(serializedJson).not.toContain(val);
    }
  }

  function buildFullValidFixture() {
    const fullIngredient: Ingredient = {
      id: 'ing-full-1',
      name: '伦敦干金酒',
      nameEn: 'London Dry Gin',
      category: 'spirit',
      subCategory: 'gin',
      abv: 43,
      brix: 0,
      ta: 0,
      density: 0.94,
      aromaTags: ['limonene', 'tag-custom-1'],
      isHomemade: false,
      recipeId: 'rec-sop-1',
      bitterness: 12,
      vendor: 'House Distillery',
      packSizeMl: 700,
      shelfLifeDays: 365,
      storageCondition: '常温避光',
      notes: '经典干金基酒',
      isCustom: true,
      provenance: {
        source: 'curated',
        sourceUrl: 'https://example.org/gin',
        license: 'CC-BY-SA-4.0',
        retrievedAt: '2026-11-01T00:00:00.000Z',
        confidence: 0.95,
        tagOrigin: 'manual',
      },
      barcode: '0123456789012',
      origin: 'UK, London',
      ph: 6.5,
      allergens: ['juniper'],
      isUnclarifiedDairy: false,
      colorHex: '#F4F8FA',
    };

    const fullRecipeRoot: Recipe = {
      id: 'rec-full-1',
      name: '经典马天尼',
      familyId: 'fam-martini',
      parentRecipeId: null,
      versionLabel: '经典版',
      variantType: 'classic',
      isCanonical: true,
      technique: 'stirred',
      customDilution: 0.22,
      lines: [{ ingredientId: 'ing-full-1', volumeMl: 60, note: '冰镇杯注入', optional: false }],
      glassware: 'Nick & Nora',
      glasswareMl: 150,
      iceType: '无冰',
      batchLossRate: 0.05,
      clarificationMethod: 'clarification_milk',
      sopId: 'rec-sop-1',
      visualOverride: {
        glasswareShape: 'nick_nora',
        liquidColorHex: '#F2F7FA',
        topColorHex: '#FFFFFF',
        opacity: 0.35,
        fillRatio: 0.78,
        layers: [{ colorHex: '#F2F7FA', ratio: 1, opacity: 0.35 }],
        iceVisual: 'none',
        foamLayer: false,
        garnish: 'olive',
      },
      servings: 1,
      aromaTags: ['limonene'],
      isHomemadeComponent: false,
      notes: '搅拌 20 秒出杯',
      categoryId: 'cat-full-1',
      prepComponents: [{ ingredientId: 'ing-full-1', massG: 50, volumeMl: 53, note: '浸泡基底' }],
      steps: ['加冰搅拌', '滤冰入杯'],
      structuredSteps: [
        {
          stepOrder: 1,
          title: '低温澄清静置',
          techniqueType: 'clarification_milk',
          criticalParams: {
            temperatureCelsius: 4,
            durationSeconds: 3600,
            pressureBar: 1.5,
            rpm: 3000,
          },
          filtrationSpec: '咖啡滤纸精滤',
          notes: '缓慢滴滤保持清澈',
        },
      ],
      yieldMl: 100,
      shelfLifeDays: 14,
      storageCondition: '2-4℃ 密封冷藏',
    };

    const fullRecipeChild: Recipe = {
      id: 'rec-sop-1',
      name: '自制澄清基液',
      familyId: 'fam-martini',
      parentRecipeId: 'rec-full-1',
      versionLabel: 'SOP v1',
      variantType: 'house',
      isCanonical: false,
      technique: 'built',
      lines: [{ ingredientId: 'ing-full-1', volumeMl: 30 }],
      isHomemadeComponent: true,
    };

    const fullCategory: RecipeCategory = {
      id: 'cat-full-1',
      name: '招牌经典',
      order: 1,
      kind: 'drink',
      color: '#FFB020',
    };

    const customTag: AromaTagDefinition = {
      id: 'tag-custom-1',
      en: 'Yuzu Zest',
      zh: '柚子皮',
      family: 'citrus',
      noteZh: '清新柑橘皮油香气',
      noteEn: 'Bright citrus peel oil',
      isCustom: true,
    };

    return {
      ingredients: [fullIngredient],
      recipes: [fullRecipeRoot, fullRecipeChild],
      recipeCategories: [fullCategory],
      aromaTags: [customTag],
    };
  }

  function buildPoisonedState() {
    const valid = buildFullValidFixture();
    const poisonedIngredient = {
      ...valid.ingredients[0]!,
      apiKey: SENSITIVE_VALUES[0],
      APIKey: SENSITIVE_VALUES[1],
      token: SENSITIVE_VALUES[2],
      accessToken: SENSITIVE_VALUES[3],
      secret: SENSITIVE_VALUES[4],
      password: SENSITIVE_VALUES[6],
      authorization: SENSITIVE_VALUES[8],
      credentials: {
        apiKey: SENSITIVE_VALUES[0],
        accessToken: SENSITIVE_VALUES[3],
        nested: { Authorization: SENSITIVE_VALUES[9], clientSecret: SENSITIVE_VALUES[5] },
      },
      provenance: {
        ...valid.ingredients[0]!.provenance!,
        apiKey: SENSITIVE_VALUES[12],
        token: SENSITIVE_VALUES[2],
      },
    };

    const poisonedRecipe = {
      ...valid.recipes[0]!,
      apiKey: SENSITIVE_VALUES[0],
      accessToken: SENSITIVE_VALUES[3],
      secret: SENSITIVE_VALUES[4],
      Password: SENSITIVE_VALUES[7],
      Authorization: SENSITIVE_VALUES[9],
      authContext: { bearerToken: SENSITIVE_VALUES[10], secret: SENSITIVE_VALUES[4] },
      lines: [
        {
          ...valid.recipes[0]!.lines[0]!,
          token: SENSITIVE_VALUES[13],
          apiKey: SENSITIVE_VALUES[0],
        },
      ],
      prepComponents: [
        {
          ...valid.recipes[0]!.prepComponents![0]!,
          secret: SENSITIVE_VALUES[14],
          password: SENSITIVE_VALUES[6],
        },
      ],
      visualOverride: {
        ...valid.recipes[0]!.visualOverride!,
        authorization: SENSITIVE_VALUES[15],
        layers: [
          {
            ...valid.recipes[0]!.visualOverride!.layers![0]!,
            APIKey: SENSITIVE_VALUES[16],
          },
        ],
      },
      structuredSteps: [
        {
          ...valid.recipes[0]!.structuredSteps![0]!,
          accessToken: SENSITIVE_VALUES[17],
          criticalParams: {
            ...valid.recipes[0]!.structuredSteps![0]!.criticalParams!,
            password: SENSITIVE_VALUES[18],
            secret: SENSITIVE_VALUES[4],
          },
        },
      ],
    };

    const poisonedCategory = {
      ...valid.recipeCategories[0]!,
      apiKey: SENSITIVE_VALUES[19],
      authorization: SENSITIVE_VALUES[8],
    };

    const poisonedTag = {
      ...valid.aromaTags[0]!,
      token: SENSITIVE_VALUES[20],
      clientSecret: SENSITIVE_VALUES[5],
    };

    const poisonedState = {
      ingredients: [poisonedIngredient] as unknown as Ingredient[],
      recipes: [poisonedRecipe, valid.recipes[1]!] as unknown as Recipe[],
      recipeCategories: [poisonedCategory] as unknown as RecipeCategory[],
      aromaTags: [poisonedTag] as unknown as AromaTagDefinition[],
      // 模拟把整个 store state（含敏感键/本机配置）直接传入 buildExportPayload
      apiKey: SENSITIVE_VALUES[0],
      APIKey: SENSITIVE_VALUES[1],
      token: SENSITIVE_VALUES[2],
      accessToken: SENSITIVE_VALUES[3],
      secret: SENSITIVE_VALUES[4],
      password: SENSITIVE_VALUES[6],
      authorization: SENSITIVE_VALUES[8],
      llmConfig: {
        apiKey: SENSITIVE_VALUES[0],
        Authorization: SENSITIVE_VALUES[9],
      },
      history: [{ id: 'h1', secret: SENSITIVE_VALUES[4] }],
      cabinet: ['ing-full-1'],
    };

    return { valid, poisonedState };
  }

  it('buildExportPayload 严格按白名单导出：剥离所有顶层/实体/嵌套敏感键及其值', () => {
    const { valid, poisonedState } = buildPoisonedState();
    const poisonedOptions = {
      exportedBy: '调酒师A',
      now: new Date('2026-11-05T12:00:00.000Z'),
      apiKey: SENSITIVE_VALUES[11],
      accessToken: SENSITIVE_VALUES[3],
      authorization: SENSITIVE_VALUES[8],
    } as unknown as { exportedBy?: string; now?: Date };

    const exported = buildExportPayload(poisonedState, poisonedOptions);
    const json = JSON.stringify(exported);

    assertNoSensitiveLeak(json, exported);
    expect(Object.keys(exported).sort()).toEqual([...TRANSFER_ENVELOPE_ALLOWED_KEYS].sort());
    expect(exported.exportedBy).toBe('调酒师A');

    // 正常业务字段完整保留，往返解析一致
    const roundTripped = parseTransfer(json);
    expect(roundTripped.ingredients).toEqual(valid.ingredients);
    expect(roundTripped.recipes).toEqual(valid.recipes);
    expect(roundTripped.recipeCategories).toEqual(valid.recipeCategories);
    expect(roundTripped.aromaTags).toEqual(valid.aromaTags);
    expect(roundTripped.recipes[0]!.parentRecipeId).toBeNull();
    expect(roundTripped.recipes[1]!.parentRecipeId).toBe('rec-full-1');
  });

  it('buildExportPayload 对嵌套对象与数组做深拷贝，修改导出结果不影响原状态', () => {
    const valid = buildFullValidFixture();
    const exported = buildExportPayload(valid);

    exported.ingredients[0]!.aromaTags.push('mutated');
    exported.ingredients[0]!.provenance!.license = 'MUTATED';
    exported.recipes[0]!.lines[0]!.volumeMl = 999;
    exported.recipes[0]!.visualOverride!.garnish = 'cherry';
    exported.recipes[0]!.structuredSteps![0]!.criticalParams!.rpm = 9999;

    expect(valid.ingredients[0]!.aromaTags).toEqual(['limonene', 'tag-custom-1']);
    expect(valid.ingredients[0]!.provenance!.license).toBe('CC-BY-SA-4.0');
    expect(valid.recipes[0]!.lines[0]!.volumeMl).toBe(60);
    expect(valid.recipes[0]!.visualOverride!.garnish).toBe('olive');
    expect(valid.recipes[0]!.structuredSteps![0]!.criticalParams!.rpm).toBe(3000);
  });

  it('buildExportPayload 阻止嵌套对象借壳原始类型字段或字符串数组透传', () => {
    const disguised = {
      ...empty(),
      ingredients: [
        {
          ...ing({ id: 'i-disguised', name: '金酒' }),
          notes: { apiKey: SENSITIVE_VALUES[0], token: SENSITIVE_VALUES[2] } as unknown as string,
          aromaTags: ['limonene', { secret: SENSITIVE_VALUES[4] }] as unknown as string[],
        },
      ],
    };
    const exported = buildExportPayload(disguised, {
      exportedBy: { authorization: SENSITIVE_VALUES[8] } as unknown as string,
    });
    const json = JSON.stringify(exported);

    assertNoSensitiveLeak(json, exported);
    expect(exported.exportedBy).toBeUndefined();
    expect(exported.ingredients[0]!.notes).toBeUndefined();
    expect(exported.ingredients[0]!.aromaTags).toEqual(['limonene']);
  });

  it('parseTransfer 导入路径同样按白名单清洗，不将敏感键带入解析结果', () => {
    const { valid, poisonedState } = buildPoisonedState();
    const poisonedEnvelope = {
      format: TRANSFER_FORMAT,
      version: TRANSFER_VERSION,
      exportedAt: '2026-11-05T12:00:00.000Z',
      exportedBy: '外部来源',
      apiKey: SENSITIVE_VALUES[0],
      APIKey: SENSITIVE_VALUES[1],
      token: SENSITIVE_VALUES[2],
      accessToken: SENSITIVE_VALUES[3],
      secret: SENSITIVE_VALUES[4],
      password: SENSITIVE_VALUES[6],
      authorization: SENSITIVE_VALUES[8],
      nestedAuth: { Authorization: SENSITIVE_VALUES[9], clientSecret: SENSITIVE_VALUES[5] },
      ingredients: poisonedState.ingredients,
      recipes: poisonedState.recipes,
      recipeCategories: poisonedState.recipeCategories,
      aromaTags: poisonedState.aromaTags,
    };

    const parsed = parseTransfer(JSON.stringify(poisonedEnvelope));
    const parsedJson = JSON.stringify(parsed);

    assertNoSensitiveLeak(parsedJson, parsed);
    expect(parsed.ingredients).toEqual(valid.ingredients);
    expect(parsed.recipes).toEqual(valid.recipes);
    expect(parsed.recipeCategories).toEqual(valid.recipeCategories);
    expect(parsed.aromaTags).toEqual(valid.aromaTags);
  });

  it('mergeImport 即使绕过 parseTransfer 直接接收含敏感键的 payload，也不得将敏感键带入状态', () => {
    const { valid, poisonedState } = buildPoisonedState();
    const rawIncoming = {
      format: TRANSFER_FORMAT,
      version: TRANSFER_VERSION,
      exportedAt: '2026-11-05T12:00:00.000Z',
      apiKey: SENSITIVE_VALUES[0],
      token: SENSITIVE_VALUES[2],
      ingredients: poisonedState.ingredients,
      recipes: poisonedState.recipes,
      recipeCategories: poisonedState.recipeCategories,
      aromaTags: poisonedState.aromaTags,
    } as unknown as TransferPayload;

    const merged = mergeImport(empty(), rawIncoming);
    const mergedJson = JSON.stringify(merged);

    assertNoSensitiveLeak(mergedJson, merged);
    expect(merged.ingredients).toEqual(valid.ingredients);
    expect(merged.recipes).toEqual(valid.recipes);
    expect(merged.recipeCategories).toEqual(valid.recipeCategories);
    expect(merged.aromaTags).toEqual(valid.aromaTags);
  });

  it('导出的白名单键集合完整覆盖实体合法字段且不含任何敏感键名', () => {
    const allAllowedKeyLists = [
      TRANSFER_ENVELOPE_ALLOWED_KEYS,
      INGREDIENT_ALLOWED_KEYS,
      PROVENANCE_ALLOWED_KEYS,
      RECIPE_ALLOWED_KEYS,
      RECIPE_LINE_ALLOWED_KEYS,
      PREP_COMPONENT_ALLOWED_KEYS,
      VISUAL_OVERRIDE_ALLOWED_KEYS,
      VISUAL_LIQUID_LAYER_ALLOWED_KEYS,
      SOP_STEP_ALLOWED_KEYS,
      SOP_CRITICAL_PARAMS_ALLOWED_KEYS,
      RECIPE_CATEGORY_ALLOWED_KEYS,
      AROMA_TAG_ALLOWED_KEYS,
    ];

    for (const list of allAllowedKeyLists) {
      expect(list.length).toBeGreaterThan(0);
      for (const k of list) {
        expect(String(k).toLowerCase()).not.toMatch(/apikey|token|secret|password|authorization/);
      }
    }
  });
});
