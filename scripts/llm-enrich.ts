/**
 * LLM 风味标签清洗脚本
 * ====================
 *
 * 用途：把「风味描述文本」交给大模型，让它输出符合本工程 78 个标签体系的结构化标签，
 * 然后与人工/词典结果对比。跑不了网络或没配密钥时，它只做报告、绝不改数据。
 *
 * 密钥怎么给（**不要贴在聊天里，也不要写进仓库**）：
 *   在当前 PowerShell 窗口里设一次环境变量，然后同一个窗口里跑命令：
 *
 *     $env:DEEPSEEK_API_KEY = "sk-..."      # DeepSeek
 *     # 或
 *     $env:ZHIPU_API_KEY    = "..."          # 智谱 GLM
 *     # 或任意 OpenAI 兼容端点：
 *     $env:LLM_BASE_URL = "https://your-endpoint/v1"
 *     $env:LLM_API_KEY  = "..."
 *     $env:LLM_MODEL    = "your-model"
 *
 * 用法：
 *   pnpm llm:check      # 只报告差异，不写文件（默认，安全）
 *   pnpm llm:enrich     # 把结果合并回 data/seeds/brands/brands-*.json
 *
 * 设计取舍：
 *   - 结果落盘缓存（data/seeds/brands/.llm-cache.json），同一个输入不会重复花钱。
 *   - 模型返回的标签一律**先校验再采信**：不在 78 个 id 里的直接丢弃并计数。
 *   - 单条失败不影响整批，最后汇总。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { BUILTIN_AROMA_TAGS } from '../packages/core/src/data/aromaTags';
import { TAG_LEXICON } from '../packages/core/src/data/flavorLexicon';
import { extractAromaTags } from '../packages/core/src/flavor/extractTags';

const DATA_DIR = join(process.cwd(), 'data', 'seeds', 'brands');
const CACHE_PATH = join(DATA_DIR, '.llm-cache.json');
const FILES = [
  'brands-a.json',
  'brands-b.json',
  'brands-c.json',
  'brands-d.json',
  'brands-e.json',
  'brands-f.json',
  'brands-g.json',
  'brands-h.json',
  'brands-i.json',
  'brands-j.json',
];

const WRITE_MODE = process.argv.includes('--write');

// ───────────────────────── 端点解析 ─────────────────────────

interface Endpoint {
  baseUrl: string;
  apiKey: string;
  model: string;
  label: string;
}

/**
 * 按优先级挑一个可用的端点。
 * 只读环境变量，**不打印、不落盘**密钥本身。
 */
function resolveEndpoint(): Endpoint | null {
  const env = process.env;

  if (env.LLM_BASE_URL && env.LLM_API_KEY) {
    return {
      baseUrl: env.LLM_BASE_URL.replace(/\/$/, ''),
      apiKey: env.LLM_API_KEY,
      model: env.LLM_MODEL ?? 'gpt-4o-mini',
      label: `OpenAI 兼容端点 (${env.LLM_BASE_URL})`,
    };
  }
  if (env.DEEPSEEK_API_KEY) {
    return {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: env.DEEPSEEK_API_KEY,
      model: env.LLM_MODEL ?? 'deepseek-chat',
      label: 'DeepSeek (deepseek-chat)',
    };
  }
  const zhipu = env.ZHIPU_API_KEY ?? env.GLM_API_KEY;
  if (zhipu) {
    return {
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      apiKey: zhipu,
      model: env.LLM_MODEL ?? 'glm-4-flash',
      label: '智谱 GLM (glm-4-flash)',
    };
  }
  return null;
}

// ───────────────────────── 数据读取 ─────────────────────────

interface BrandEntry {
  slug: string;
  nameZh: string;
  nameEn: string;
  category: string;
  abv: number;
  origin?: string;
  tastingNotesZh: string;
  tastingNotesEn: string;
  aromaTags: string[];
  confidence?: number;
  sourceUrl?: string;
  notes?: string;
  [k: string]: unknown;
}

function loadAll(): Array<{ file: string; entries: BrandEntry[] }> {
  return FILES.filter((f) => existsSync(join(DATA_DIR, f))).map((f) => ({
    file: f,
    entries: JSON.parse(readFileSync(join(DATA_DIR, f), 'utf8')) as BrandEntry[],
  }));
}

function loadCache(): Record<string, string[]> {
  if (!existsSync(CACHE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CACHE_PATH, 'utf8')) as Record<string, string[]>;
  } catch {
    return {};
  }
}

function saveCache(cache: Record<string, string[]>): void {
  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8');
}

/** 缓存键：slug + 描述文本的哈希，描述改了就会重新问模型 */
function cacheKey(entry: BrandEntry): string {
  const h = createHash('sha256')
    .update(`${entry.tastingNotesZh}\n${entry.tastingNotesEn}`)
    .digest('hex')
    .slice(0, 16);
  return `${entry.slug}:${h}`;
}

// ───────────────────────── Prompt ─────────────────────────

const ALLOWED_IDS = BUILTIN_AROMA_TAGS.map((t) => t.id);

/** 把标签 id + 中英同义词喂给模型，比只给 id 准得多 */
function tagCatalogue(): string {
  return BUILTIN_AROMA_TAGS.map((t) => {
    const lex = TAG_LEXICON[t.id];
    const syn = [...(lex?.en ?? []), ...(lex?.zh ?? [])].slice(0, 6).join(', ');
    return `${t.id} (${t.zh} / ${t.en})${syn ? ` — 例: ${syn}` : ''}`;
  }).join('\n');
}

function buildPrompt(entry: BrandEntry): string {
  return `你是风味化学与调酒专家。根据下面这款酒的描述，判断它含有哪些香气化合物或风味特征。

品牌：${entry.nameEn}（${entry.nameZh}）
类别：${entry.category}
酒精度：${entry.abv}%
中文描述：${entry.tastingNotesZh}
英文描述：${entry.tastingNotesEn}

只能从下面这份标签表里选，**不要编造 id**：
${tagCatalogue()}

要求：
1. 选 4 到 10 个最贴切的标签 id。
2. 只输出 JSON，形如 {"aromaTags": ["id1", "id2"]}，不要任何解释文字。
3. 优先选具体的分子标签；只有确实无法归到单一分子时才用描述型标签（如 tropical、bitter_herbal）。`;
}

// ───────────────────────── 调用 ─────────────────────────

async function callModel(ep: Endpoint, prompt: string): Promise<string> {
  const res = await fetch(`${ep.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ep.apiKey}`,
    },
    body: JSON.stringify({
      model: ep.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${res.statusText} ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error('返回体里没有 choices[0].message.content');
  return content;
}

/** 模型返回的标签先过滤再采信：不在标签表里的一律丢掉 */
function parseTags(raw: string): { tags: string[]; dropped: string[] } {
  const parsed = JSON.parse(raw) as { aromaTags?: unknown };
  const arr = Array.isArray(parsed.aromaTags) ? parsed.aromaTags : [];
  const allowed = new Set(ALLOWED_IDS);
  const tags: string[] = [];
  const dropped: string[] = [];
  for (const t of arr) {
    if (typeof t !== 'string') continue;
    if (allowed.has(t)) {
      if (!tags.includes(t)) tags.push(t);
    } else {
      dropped.push(t);
    }
  }
  return { tags, dropped };
}

async function askWithRetry(ep: Endpoint, entry: BrandEntry, attempts = 3): Promise<string[]> {
  let lastErr: unknown = null;
  for (let i = 1; i <= attempts; i++) {
    try {
      const raw = await callModel(ep, buildPrompt(entry));
      const { tags, dropped } = parseTags(raw);
      if (tags.length === 0) throw new Error('模型没给出任何有效标签');
      if (dropped.length > 0) {
        console.log(`      丢弃了 ${dropped.length} 个不在标签表里的 id: ${dropped.join(', ')}`);
      }
      return tags;
    } catch (err) {
      lastErr = err;
      const wait = 1500 * i;
      console.log(`      第 ${i} 次失败：${err instanceof Error ? err.message : String(err)}（${wait}ms 后重试）`);
      if (i < attempts) await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

// ───────────────────────── 主流程 ─────────────────────────

function jaccard(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  const union = A.size + B.size - inter;
  return union === 0 ? 1 : inter / union;
}

async function main(): Promise<void> {
  const ep = resolveEndpoint();

  if (!ep) {
    console.log('没有找到可用的 LLM 端点，未做任何修改。\n');
    console.log('请先在当前 PowerShell 窗口设置环境变量（不要在聊天里贴密钥）：\n');
    console.log('  $env:DEEPSEEK_API_KEY = "sk-..."     # DeepSeek');
    console.log('  $env:ZHIPU_API_KEY    = "..."        # 智谱 GLM');
    console.log('  或任意 OpenAI 兼容端点：');
    console.log('  $env:LLM_BASE_URL = "https://.../v1"');
    console.log('  $env:LLM_API_KEY  = "..."');
    console.log('\n然后重跑：pnpm llm:check');
    console.log('\n提示：本工程的词典分类器（packages/core/src/flavor/extractTags.ts）');
    console.log('      不依赖网络也不花钱，先用它兜底通常已经够用。');
    process.exitCode = 1;
    return;
  }

  console.log(`端点：${ep.label}`);
  console.log(`模式：${WRITE_MODE ? '写入 JSON' : '只报告差异（安全模式）'}\n`);

  const cache = loadCache();
  const files = loadAll();
  let total = 0;
  let failed = 0;
  let cacheHitsThisRun = 0;
  const diffs: Array<{ slug: string; agreed: number; llmOnly: string[]; manualOnly: string[] }> = [];

  for (const { file, entries } of files) {
    console.log(`── ${file}（${entries.length} 条）`);
    for (const entry of entries) {
      total++;
      const key = cacheKey(entry);

      let llmTags = cache[key];
      if (llmTags) {
        cacheHitsThisRun++;
      } else {
        process.stdout.write(`  ${entry.slug} … `);
        try {
          llmTags = await askWithRetry(ep, entry);
          cache[key] = llmTags;
          saveCache(cache);
          console.log(`→ ${llmTags.length} 个标签`);
        } catch (err) {
          failed++;
          console.log(`失败：${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
      }

      // 三方对比：大模型 vs 人工标注 vs 本地词典
      const manual = entry.aromaTags;
      const lexical = extractAromaTags(`${entry.tastingNotesZh} ${entry.tastingNotesEn}`).tags;

      const llmSet = new Set(llmTags);
      const manualSet = new Set(manual);
      const agreed = manual.filter((t) => llmSet.has(t));
      const llmOnly = llmTags.filter((t) => !manualSet.has(t));
      const manualOnly = manual.filter((t) => !llmSet.has(t));

      if (llmOnly.length > 0 || manualOnly.length > 0) {
        diffs.push({ slug: entry.slug, agreed: agreed.length, llmOnly, manualOnly });
        console.log(
          `      ${entry.slug}: 一致 ${agreed.length}｜模型独有 ${llmOnly.length}｜人工独有 ${manualOnly.length}` +
            `  [词典 ${lexical.length}]`,
        );
      }

      if (WRITE_MODE) {
        // 合并策略：人工标注是基准，模型只补人工漏掉且词典也支持的标签
        const lexicalSet = new Set(lexical);
        const add = llmOnly.filter((t) => lexicalSet.has(t));
        if (add.length > 0) {
          entry.aromaTags = [...manual, ...add];
        }
        entry.confidence = entry.confidence ?? 0.8;
      }
    }
    console.log('');
  }

  if (WRITE_MODE) {
    for (const { file, entries } of files) {
      writeFileSync(join(DATA_DIR, file), JSON.stringify(entries, null, 2) + '\n', 'utf8');
    }
    console.log('已把合并结果写回 JSON。记得重跑：pnpm validate:data\n');
  }

  console.log('── 汇总 ──');
  console.log(`总条目：${total}`);
  console.log(`本轮读到缓存：${cacheHitsThisRun}（累计缓存 ${Object.keys(cache).length}）`);
  console.log(`调用失败：${failed}`);
  console.log(`与人工标注有差异：${diffs.length}`);
  if (diffs.length > 0) {
    const worst = [...diffs].sort((a, b) => a.agreed - b.agreed).slice(0, 10);
    console.log('\n差异最大的 10 条（一致标签数从少到多）：');
    for (const d of worst) {
      console.log(`  ${d.slug}  一致 ${d.agreed}`);
      if (d.llmOnly.length) console.log(`      模型独有: ${d.llmOnly.join(', ')}`);
      if (d.manualOnly.length) console.log(`      人工独有: ${d.manualOnly.join(', ')}`);
    }
  }
  console.log(`\n缓存文件：${CACHE_PATH}`);
  if (!WRITE_MODE) console.log('（安全模式，未改动任何数据文件；要写入用 pnpm llm:enrich）');
}

main().catch((err: unknown) => {
  console.error('脚本异常：', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});