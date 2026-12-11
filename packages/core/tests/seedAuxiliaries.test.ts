/**
 * 静态辅料与添加剂种子数据校验测试。
 *
 * 锁定以下工程与理化安全边界：
 *   1. 覆盖用户所需高频基础辅料（糖类、果皮、香料、水与调饮液、食品添加剂、乳制品、果酱、果泥）
 *   2. ID / 类别 / 理化参数 / 风味标签合法且无价格字段
 *   3. 归类在 `dairy`（乳制品 / 辅料）的非乳制品辅料严禁误触发高酸絮凝预警
 *   4. 未澄清乳制品与高蛋白植物奶必须准确触发絮凝预警，并在奶洗澄清时放行
 *   5. 辅料接入风味原型知识库，零算法改动即获得经典配对推荐
 */

import { describe, expect, it } from '@jest/globals';
import { isComponentCategory, type Recipe } from '@liquid/types';
import { BUILTIN_TAG_MAP } from '../src/data/aromaTags';
import { SEED_INGREDIENTS } from '../src/data/seed';
import { SEED_AUXILIARY_INGREDIENTS } from '../src/data/seedAuxiliaries';
import { pairAffinity } from '../src/flavor/graph';
import { buildIndex, calculateRecipe } from '../src/physics/calculate';
import { detectCurdlingRisk, isUnclarifiedDairyIngredient } from '../src/physics/curdling';

const index = buildIndex(SEED_INGREDIENTS);

describe('SEED_AUXILIARY_INGREDIENTS —— 静态辅料扩充', () => {
  it('全部辅料已合入 SEED_INGREDIENTS 且无重复 id 或 brand_ 前缀', () => {
    expect(SEED_AUXILIARY_INGREDIENTS.length).toBeGreaterThanOrEqual(70);

    const allIds = SEED_INGREDIENTS.map((i) => i.id);
    expect(new Set(allIds).size).toBe(allIds.length);

    for (const aux of SEED_AUXILIARY_INGREDIENTS) {
      expect(index.has(aux.id)).toBe(true);
      expect(aux.id.startsWith('brand_')).toBe(false);
    }
  });

  it('覆盖糖类、黄糖、果皮、香料、水、食品添加剂、果酱、果泥与乳制品核心条目', () => {
    const requiredIds = [
      // 糖类（细砂糖已在基础种子中）
      'prep-sugar-white',
      'prep-sugar-demerara',
      'prep-sugar-brown',
      'prep-sugar-fructose',
      'prep-honey-raw',
      'prep-maple-syrup',
      // 水与基础调饮液
      'prep-water',
      'prep-water-mineral',
      'prep-soda-water',
      'prep-ginger-beer',
      'prep-water-orange-blossom',
      // 果皮
      'prep-peel-lemon',
      'prep-peel-lime',
      'prep-peel-orange',
      'prep-peel-grapefruit',
      'prep-peel-yuzu',
      // 香料与草本
      'prep-spice-cinnamon',
      'prep-spice-clove',
      'prep-spice-star-anise',
      'prep-spice-cardamom',
      'prep-spice-vanilla-bean',
      'prep-spice-ginger-fresh',
      'prep-spice-mint',
      'prep-spice-rosemary',
      'prep-spice-basil',
      // 常用食品添加剂
      'prep-additive-citric-acid',
      'prep-additive-malic-acid',
      'prep-additive-tartaric-acid',
      'prep-additive-ascorbic-acid',
      'prep-additive-salt-sea',
      'prep-additive-msg',
      'prep-additive-agar',
      'prep-additive-xanthan',
      'prep-additive-gum-arabic',
      'prep-additive-pectinex',
      'prep-additive-lecithin',
      // 乳制品与发泡辅料
      'dairy-whole-milk',
      'dairy-heavy-cream',
      'dairy-coconut-cream',
      'dairy-oat-milk',
      'dairy-egg-white',
      'dairy-aquafaba',
      // 果酱
      'prep-jam-orange-marmalade',
      'prep-jam-strawberry',
      'prep-jam-raspberry',
      'prep-jam-apricot',
      // 果泥
      'prep-puree-mango',
      'prep-puree-passionfruit',
      'prep-puree-peach',
      'prep-puree-strawberry',
      'prep-puree-yuzu',
    ];

    for (const id of requiredIds) {
      expect(index.has(id)).toBe(true);
    }
  });

  it('理化参数、标签、双语命名均合法，且不含成本/价格字段', () => {
    const forbiddenKeys = ['cost', 'costPerMl', 'price', 'pricePerMl', 'totalCost'];

    for (const ing of SEED_AUXILIARY_INGREDIENTS) {
      expect(isComponentCategory(ing.category)).toBe(true);
      expect(ing.name.trim().length).toBeGreaterThan(0);
      expect((ing.nameEn ?? '').trim().length).toBeGreaterThan(0);

      expect(ing.abv).toBe(0);
      expect(ing.brix).toBeGreaterThanOrEqual(0);
      expect(ing.brix).toBeLessThanOrEqual(100);
      expect(ing.ta).toBeGreaterThanOrEqual(0);
      expect(ing.ta).toBeLessThanOrEqual(100);
      expect(ing.density).toBeGreaterThan(0.2);
      expect(ing.density).toBeLessThanOrEqual(2.5);
      if (ing.ph !== undefined) {
        expect(ing.ph).toBeGreaterThan(0);
        expect(ing.ph).toBeLessThan(14);
      }

      for (const tag of ing.aromaTags) {
        expect(BUILTIN_TAG_MAP.has(tag)).toBe(true);
      }

      const keys = Object.keys(ing);
      for (const forbidden of forbiddenKeys) {
        expect(keys).not.toContain(forbidden);
      }
    }
  });

  it('絮凝安全边界：非乳制品辅料不误报，未澄清乳制品/植物奶精确拦截', () => {
    const expectedUnclarifiedDairy = new Set([
      'dairy-whole-milk',
      'dairy-heavy-cream',
      'dairy-coconut-cream',
      'dairy-oat-milk',
    ]);

    for (const ing of SEED_AUXILIARY_INGREDIENTS) {
      const flagged = isUnclarifiedDairyIngredient(ing);
      expect(flagged).toBe(expectedUnclarifiedDairy.has(ing.id));
    }

    // 蛋清 / 芒果果泥 / 大豆卵磷脂 + 鲜柠檬汁：不能误报絮凝
    const sourWithAux: Recipe = {
      id: 'test-sour-aux',
      name: '芒果酸酒（蛋清+果泥+卵磷脂）',
      technique: 'shaken',
      lines: [
        { ingredientId: 'spirit-white-rum', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 20 },
        { ingredientId: 'prep-puree-mango', volumeMl: 20 },
        { ingredientId: 'dairy-egg-white', volumeMl: 15 },
        { ingredientId: 'prep-additive-lecithin', volumeMl: 0.5 },
      ],
    };
    expect(calculateRecipe(sourWithAux, index).liquid.curdlingRisk).toBe(false);

    // 全脂牛奶 + 鲜柠檬汁：必须触发絮凝预警，标注奶洗后放行
    const milkAcid: Recipe = {
      id: 'test-milk-acid',
      name: '未澄清牛奶酸饮',
      technique: 'shaken',
      lines: [
        { ingredientId: 'spirit-white-rum', volumeMl: 45 },
        { ingredientId: 'acid-lemon-juice', volumeMl: 25 },
        { ingredientId: 'dairy-whole-milk', volumeMl: 30 },
      ],
    };
    expect(detectCurdlingRisk(milkAcid, index).curdlingRisk).toBe(true);
    expect(
      detectCurdlingRisk({ ...milkAcid, clarificationMethod: 'clarification_milk' }, index)
        .curdlingRisk,
    ).toBe(false);
  });

  it('新增香料、果皮、果泥已接入风味配对知识库', () => {
    expect(pairAffinity('acid-lime-juice', 'prep-spice-mint', index).verdict).toBe('classic_pairing');
    expect(pairAffinity('prep-puree-lychee', 'prep-spice-rose-petals', index).verdict).toBe(
      'classic_pairing',
    );
    expect(pairAffinity('prep-peel-orange', 'prep-spice-clove', index).verdict).toBe(
      'classic_pairing',
    );
    expect(pairAffinity('prep-puree-passionfruit', 'prep-spice-vanilla-bean', index).verdict).toBe(
      'classic_pairing',
    );
  });
});
