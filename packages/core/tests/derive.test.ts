/**
 * 衍生数值估算测试
 *
 * 重点不是「算出某个数」，而是：
 *   1. 模型在已知真值点上对得上（水、纯烈酒、65 Brix 糖浆）；
 *   2. 缺值走估算、有值优先用值，两条路径都对；
 *   3. 边界值不会算出物理上不可能的密度。
 */

import {
  DENSITY_MODEL,
  DENSITY_ERROR_BAND,
  STYLE_RULES,
  deriveNumbers,
  estimateDensity,
  estimateStyle,
} from '../src/data/derive';

/** 与真值比较，允许 tol 的绝对误差 */
function closeTo(actual: number, expected: number, tol: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

describe('密度模型对已知真值点', () => {
  it('纯水（ABV 0, Brix 0）≈ 0.9982', () => {
    closeTo(estimateDensity(0, 0), DENSITY_MODEL.waterDensity, 0.001);
  });

  it('65 °Brix 蔗糖溶液 ≈ 1.316（实测约 1.3163）', () => {
    closeTo(estimateDensity(0, 65), 1.3163, 0.002);
  });

  it('40 % v/v 乙醇水溶液 ≈ 0.948（实测约 0.9480）', () => {
    closeTo(estimateDensity(40, 0), 0.948, 0.002);
  });

  it('20.2 % v/v 乙醇水溶液 ≈ 0.9734（Lange 表值 0.97336）', () => {
    // 注意口径：20 % 体积分数 ≈ 16.4 % 质量分数。
    // 之前这里误用了 20 % 质量分数的密度，差得挺远。
    closeTo(estimateDensity(20.2, 0), 0.97336, 0.002);
  });

  it('模型在整个乙醇水区间都不超过声明的误差带', () => {
    // 真值取自 Lange 1967 表（20 °C）：
    //  12.4 % v/v → 0.98187 ；15.0 % v/v → 0.97910 ；20.2 % v/v → 0.97336
    const table: ReadonlyArray<readonly [number, number]> = [
      [0, 0.99823],
      [12.4, 0.98187],
      [15.0, 0.97910],
      [20.2, 0.97336],
    ];
    for (const [abv, truth] of table) {
      const err = Math.abs(estimateDensity(abv, 0) - truth);
      expect(err).toBeLessThanOrEqual(DENSITY_ERROR_BAND);
    }
  });

  it('1:1 简单糖浆（48 Brix）落在 1.20–1.25', () => {
    const d = estimateDensity(0, 48);
    expect(d).toBeGreaterThan(1.2);
    expect(d).toBeLessThan(1.25);
  });

  it('糖度越高密度越大（同酒精度）', () => {
    expect(estimateDensity(20, 40)).toBeGreaterThan(estimateDensity(20, 10));
  });

  it('酒精度越高密度越小（同糖度）', () => {
    expect(estimateDensity(40, 20)).toBeLessThan(estimateDensity(10, 20));
  });

  it('君度类（40 % ABV + 28 Brix）落在 1.05–1.10', () => {
    const d = estimateDensity(40, 28);
    expect(d).toBeGreaterThan(1.05);
    expect(d).toBeLessThan(1.1);
  });

  it('误差带被明确声明', () => {
    expect(DENSITY_ERROR_BAND).toBeGreaterThan(0);
    expect(DENSITY_ERROR_BAND).toBeLessThan(0.05);
  });
});

describe('密度边界防护', () => {
  it('负酒精度按 0 处理', () => {
    expect(estimateDensity(-10, 0)).toBe(estimateDensity(0, 0));
  });

  it('超过 100 的酒精度按 100 处理', () => {
    expect(estimateDensity(150, 0)).toBe(estimateDensity(100, 0));
  });

  it('永不返回低于纯乙醇的密度', () => {
    expect(estimateDensity(100, 0)).toBeGreaterThan(0.78);
  });

  it('永不返回高到离谱的密度', () => {
    expect(estimateDensity(0, 100)).toBeLessThanOrEqual(1.45);
  });

  it('NaN 输入退回安全值', () => {
    expect(Number.isFinite(estimateDensity(Number.NaN, 10))).toBe(true);
    expect(Number.isFinite(estimateDensity(10, Number.NaN))).toBe(true);
  });
});

describe('风格规则', () => {
  it('每条规则本身都是合法的', () => {
    expect(STYLE_RULES.length).toBeGreaterThan(30);
    for (const r of STYLE_RULES) {
      expect(r.match.length).toBeGreaterThan(0);
      expect(r.brix).toBeGreaterThanOrEqual(0);
      expect(r.brix).toBeLessThanOrEqual(100);
      expect(r.ta).toBeGreaterThanOrEqual(0);
      expect(r.ta).toBeLessThanOrEqual(100);
      expect(r.label.length).toBeGreaterThan(0);
      // 关键词统一小写，否则小写匹配会漏
      for (const m of r.match) expect(m).toBe(m.toLowerCase());
    }
  });

  it('规则之间没有同一关键词重复出现在不同规则里', () => {
    // 同一个关键词出现在两条规则里，行为就取决于顺序 —— 那是隐患，不是设计。
    const owner = new Map<string, string>();
    const clash: string[] = [];
    for (const r of STYLE_RULES) {
      for (const m of r.match) {
        const prev = owner.get(m);
        if (prev !== undefined && prev !== r.label) clash.push(`"${m}"：${prev} vs ${r.label}`);
        owner.set(m, r.label);
      }
    }
    expect(clash).toEqual([]);
  });

  it('规则顺序敏感的案例走对了分支', () => {
    // 这两个词都能命中：'peach' 在桃味规则里、'schnapps' 在苹果规则里。
    // 桃味规则必须排在前面，否则 Peach Schnapps 会被当成苹果酒。
    expect(estimateStyle('Peach Schnapps', 'liqueur').label).toBe('桃味利口酒');
    expect(estimateStyle('Apple Schnapps', 'liqueur').label).toBe('苹果利口酒');

    // 'blanc' 同时出现在 Lillet Blanc 和干味美思规则里。
    // 干味美思规则用的是 'blanc vermouth' 整词，所以不会误吃 Lillet。
    expect(estimateStyle('Lillet Blanc', 'modifier').label).toBe('加香葡萄酒');

    // 甜味美思规则必须先于干味美思规则
    expect(estimateStyle('Carpano Antica Formula', 'modifier').brix).toBe(15);
    expect(estimateStyle('Noilly Prat Original Dry', 'modifier').brix).toBe(5);
  });

  it('识别黑加仑利口酒', () => {
    const s = estimateStyle('Lejay Crème de Cassis', 'liqueur');
    expect(s.brix).toBe(40);
    expect(s.matched).toBe(true);
  });

  it('识别甜味美思与干味美思为不同糖度', () => {
    const sweet = estimateStyle('Carpano Antica Formula', 'modifier');
    const dry = estimateStyle('Noilly Prat Original Dry', 'modifier');
    expect(sweet.brix).toBeGreaterThan(dry.brix);
  });

  it('烈酒糖度为 0', () => {
    expect(estimateStyle('Tanqueray London Dry Gin', 'spirit').brix).toBe(0);
  });

  it('同一品牌的大小写与拼写差异都能命中', () => {
    expect(estimateStyle('BAILEYS Original', 'liqueur').label).toBe('奶油利口酒');
    expect(estimateStyle('baileys original', 'liqueur').label).toBe('奶油利口酒');
  });

  it('无法识别时退回类别兜底', () => {
    const s = estimateStyle('某个没见过的牌子', 'bitters');
    expect(s.matched).toBe(false);
    expect(s.label).toContain('通用推定');
  });
});

describe('完整推导', () => {
  it('全部缺值时走估算', () => {
    const d = deriveNumbers({ category: 'liqueur', nameEn: 'Cointreau', abv: 40 });
    expect(d.brix).toBe(28);
    expect(d.fullyProvided).toBe(false);
    expect(d.method).toContain('推定');
    expect(d.density).toBeGreaterThan(1);
  });

  it('显式给出的糖度优先于规则', () => {
    const d = deriveNumbers({
      category: 'liqueur',
      nameEn: 'Cointreau',
      abv: 40,
      brix: 5,
    });
    expect(d.brix).toBe(5);
    expect(d.method).toContain('数据源给出');
  });

  it('只给糖度、没给总酸时各走各的', () => {
    const d = deriveNumbers({
      category: 'liqueur',
      nameEn: 'Averna Amaro',
      abv: 29,
      brix: 22,
    });
    expect(d.brix).toBe(22);
    expect(d.ta).toBe(0.2); // 仍按风格推定
    expect(d.fullyProvided).toBe(false);
    expect(d.method).toContain('糖度 22（数据源给出）');
    expect(d.method).toContain('推定');
  });

  it('糖度与总酸都给出时标记为完全提供', () => {
    const d = deriveNumbers({
      category: 'liqueur',
      nameEn: 'X',
      abv: 25,
      brix: 30,
      ta: 0.4,
    });
    expect(d.fullyProvided).toBe(true);
    expect(d.method).not.toContain('推定');
  });

  it('密度始终与糖度酒精度一致', () => {
    const d = deriveNumbers({ category: 'liqueur', nameEn: 'Kahlúa', abv: 20 });
    expect(d.density).toBe(estimateDensity(20, d.brix));
  });

  it('方法说明里带着误差带，方便用户判断能不能信', () => {
    const d = deriveNumbers({ category: 'spirit', nameEn: 'Gin', abv: 43 });
    expect(d.method).toContain('±');
    expect(d.method).toContain('密度');
  });

  it('极端输入不会炸', () => {
    const d = deriveNumbers({ category: 'spirit', nameEn: 'Weird', abv: 300, brix: -5 });
    expect(Number.isFinite(d.density)).toBe(true);
    expect(d.density).toBeGreaterThan(0.5);
  });
});