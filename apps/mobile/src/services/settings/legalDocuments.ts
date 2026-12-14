/**
 * 法律条款、隐私政策与开源许可离线文档服务（`ILegalDocumentService` 实现）。
 *
 * 离线优先红线（03-bar-ui-tailwind.md）：
 *   全部条款、隐私声明、MIT 许可原文及第三方开源组件归属清单均内嵌打包，
 *   断网 / 飞行模式下零延迟完整可读，不依赖外链加载。
 */

import type {
  LegalDocument,
  LegalDocumentId,
  OpenSourceNotice,
} from '@liquid/types';
import {
  GITHUB_FEEDBACK_OWNER,
  GITHUB_FEEDBACK_REPO,
} from '../../config/feedbackConfig';

export const PROJECT_REPOSITORY_URL =
  `https://github.com/${GITHUB_FEEDBACK_OWNER}/${GITHUB_FEEDBACK_REPO}`;
export const PROJECT_LICENSE_URL = `${PROJECT_REPOSITORY_URL}/blob/main/LICENSE`;

export const PROJECT_MIT_LICENSE_TEXT = `MIT License

Copyright (c) 2026 CacotopiaR

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), including
the public seed datasets under data/seeds/ and schemas under data/schema/,
to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

export const THIRD_PARTY_OPEN_SOURCE_NOTICES: readonly OpenSourceNotice[] = Object.freeze([
  {
    name: 'React & React DOM',
    license: 'MIT',
    repositoryUrl: 'https://github.com/facebook/react',
    purpose: '声明式界面渲染核心框架',
  },
  {
    name: 'React Native',
    license: 'MIT',
    repositoryUrl: 'https://github.com/facebook/react-native',
    purpose: 'Android 原生跨端运行容器与手势/硬件接口',
  },
  {
    name: 'Expo SDK (expo / expo-sqlite / expo-secure-store / expo-file-system)',
    license: 'MIT',
    repositoryUrl: 'https://github.com/expo/expo',
    purpose: '本地 SQLite 数据库、原生 Keystore 密钥存储与文件导入导出',
  },
  {
    name: 'NativeWind & Tailwind CSS',
    license: 'MIT',
    repositoryUrl: 'https://github.com/nativewind/nativewind',
    purpose: '双主题 CSS 变量注入与工作台原子样式体系',
  },
  {
    name: 'Zustand',
    license: 'MIT',
    repositoryUrl: 'https://github.com/pmndrs/zustand',
    purpose: '离线优先轻量状态管理中枢',
  },
  {
    name: 'Fuse.js',
    license: 'Apache-2.0',
    repositoryUrl: 'https://github.com/krisk/Fuse',
    purpose: '离线双语模糊检索兜底引擎',
  },
  {
    name: 'react-native-svg & react-native-reanimated',
    license: 'MIT',
    repositoryUrl: 'https://github.com/software-mansion/react-native-svg',
    purpose: '风味图谱矢量渲染与杯型缩略图绘制',
  },
]);

const LEGAL_DOCUMENTS: Readonly<Record<LegalDocumentId, LegalDocument>> = Object.freeze({
  terms: {
    id: 'terms',
    title: '使用协议',
    subtitle: 'Liquid Engine 离线工作台软件使用条款与理化参考免责声明',
    effectiveDate: '2026-12-14',
    version: '1.0',
    externalUrl: PROJECT_REPOSITORY_URL,
    sections: [
      {
        heading: '1. 软件定位与开源授权',
        paragraphs: [
          'Liquid Engine 是一款面向专业调酒师、饮品研发人员与爱好者的离线优先配方库、理化指标计算、风味搭配与现代工艺 SOP 研发工具。',
          '本软件及其公开种子数据集依据 MIT 许可证开源发布。您可在遵守 MIT 许可声明的前提下自由使用、备份、修改或部署本软件。',
        ],
      },
      {
        heading: '2. 理化指标与工艺安全免责声明',
        paragraphs: [
          '本软件输出的酒精度（ABV）、糖度（°Bx）、可滴定酸度（TA）、糖酸比、融水稀释率、乙醇-水收缩修正及 Pre-batch 预调配比均为基于输入参数的理论计算模型参考值，受原料批次差异、温湿度、冰块密度与实际手法影响，实际出品请以折光仪、密度计与现场品鉴复核为准。',
          '涉及琼脂澄清、奶洗澄清、低温慢煮、氮气快速萃取、酸液调配或含过敏原（乳制品、坚果、蛋清等）的现代调酒工艺时，使用者须严格遵守所在地食品安全规范、高压容器操作安全及法定饮酒年龄与酒精法规。絮凝风险提示仅为辅助拦截，不替代专业食品安全核验。',
        ],
      },
      {
        heading: '3. 本地数据归属与备份责任',
        paragraphs: [
          '您在本机创建的自定义配方、原料参数、自制 SOP、风味标签及批量备料记录完全归您所有并保存在本地设备。请定期使用内置「导出备份」功能将 JSON / CSV 文件保存至本地 Downloads/LiquidEngine/ 目录或外部存储，以避免设备丢失、系统重置或卸载造成数据不可恢复。',
        ],
      },
      {
        heading: '4. 第三方服务与可选联网功能',
        paragraphs: [
          '若您主动配置外部大模型（LLM）API Key 用于拍照识酒功能，或主动触发 GitHub Releases 版本检测与 GitHub Issues 问题反馈，相关网络请求将直接发送至对应第三方服务，其可用性、费用与服务条款由相应服务提供方负责。',
        ],
      },
    ],
  },
  privacy: {
    id: 'privacy',
    title: '隐私政策',
    subtitle: '离线优先、零埋点追踪、本地密钥硬件级隔离承诺',
    effectiveDate: '2026-12-14',
    version: '1.0',
    externalUrl: PROJECT_REPOSITORY_URL,
    sections: [
      {
        heading: '1. 离线优先与零云端强制采集',
        paragraphs: [
          'Liquid Engine 采用本地离线优先（Offline-First）架构：您的配方库、原料库、自制 SOP、风味图谱、备料记录及应用偏好设置均仅存储在您的本地设备（Android 端使用本地 SQLite 数据库，Web 端使用浏览器本地存储）。',
          '本软件不设自有账号体系，不集成广告 SDK，也不在后台静默上传您的任何研发数据或行为埋点。',
        ],
      },
      {
        heading: '2. 敏感凭据（API Key）硬件级隔离',
        paragraphs: [
          '若您在拍照识酒功能中自行填写第三方 AI 服务的 API Key，该凭据将仅通过系统原生安全密钥库（Android Keystore / expo-secure-store）加密存放于本机，绝不会写入 SQLite 业务库、明文偏好键值、本地快照或 JSON 导出备份文件。',
        ],
      },
      {
        heading: '3. 仅在您主动触发时的最小化联网请求',
        paragraphs: [
          '① 版本检测：仅当您在「设置 → 版本检测」主动点击检测时，向 GitHub Releases 公开接口（api.github.com）发起只读 GET 请求，仅携带标准 HTTP 请求头与缓存 ETag，不附带设备唯一标识或任何业务数据。',
          '② 问题反馈与建议：仅当您主动点击提交反馈时，才会按您勾选的「附带脱敏诊断信息」选项，严格限制仅包含 6 项基础环境字段（App 版本、Schema 版本、平台类型、系统/UA、网络连通状态、时间戳），静态依赖层已强制阻断读取配方、原料、SOP 或 API Key。',
          '③ 拍照识酒（可选）：仅当您主动拍摄/选择酒标照片并触发识别时，图片才会直接发送至您自行配置的识别服务接口。',
        ],
      },
      {
        heading: '4. 系统权限最小化说明',
        paragraphs: [
          'Android 版仅申请核心吧台研发所需权限：相机（用于主动拍照识酒）、震动（用于 SOP 计时完成与称重触觉反馈，可在设置中一键关闭）、网络（用于上述主动触发的联网能力）及旧版系统兼容的本地导出存储权限。绝不申请精确定位、通讯录或后台录音权限。',
        ],
      },
    ],
  },
  license: {
    id: 'license',
    title: '开源许可与声明',
    subtitle: 'MIT License 原文及核心第三方开源组件归属',
    effectiveDate: '2026-12-14',
    version: 'MIT',
    externalUrl: PROJECT_LICENSE_URL,
    sections: [
      {
        heading: '1. Liquid Engine 开源许可证（MIT License）',
        paragraphs: [PROJECT_MIT_LICENSE_TEXT],
      },
      {
        heading: '2. 开源仓库与致谢',
        paragraphs: [
          `Liquid Engine 源代码、公开理化种子数据集（data/seeds/）与数据结构定义均托管于 GitHub：${PROJECT_REPOSITORY_URL}。`,
          '本应用基于以下优秀开源项目构建，特此向各开源社区与维护者致谢。具体组件清单见下方卡片列表。',
        ],
      },
    ],
  },
});

const LEGAL_DOCUMENT_ORDER: readonly LegalDocumentId[] = ['terms', 'privacy', 'license'];

export interface ILegalDocumentService {
  listDocuments(): readonly LegalDocument[];
  getDocument(id: LegalDocumentId): LegalDocument;
  getOpenSourceNotices(): {
    projectLicenseName: 'MIT License';
    projectLicenseText: string;
    repositoryUrl: string;
    thirdPartyNotices: readonly OpenSourceNotice[];
  };
  formatDocumentPlainText(id: LegalDocumentId): string;
}

export class LegalDocumentService implements ILegalDocumentService {
  listDocuments(): readonly LegalDocument[] {
    return LEGAL_DOCUMENT_ORDER.map((id) => LEGAL_DOCUMENTS[id]);
  }

  getDocument(id: LegalDocumentId): LegalDocument {
    return LEGAL_DOCUMENTS[id];
  }

  getOpenSourceNotices() {
    return {
      projectLicenseName: 'MIT License' as const,
      projectLicenseText: PROJECT_MIT_LICENSE_TEXT,
      repositoryUrl: PROJECT_REPOSITORY_URL,
      thirdPartyNotices: THIRD_PARTY_OPEN_SOURCE_NOTICES,
    };
  }

  formatDocumentPlainText(id: LegalDocumentId): string {
    const doc = this.getDocument(id);
    const lines: string[] = [
      `${doc.title}（v${doc.version} · 更新日期 ${doc.effectiveDate}）`,
      doc.subtitle,
      '',
    ];
    for (const sec of doc.sections) {
      lines.push(sec.heading);
      for (const p of sec.paragraphs) {
        lines.push(p);
      }
      lines.push('');
    }
    if (id === 'license') {
      lines.push('第三方开源组件清单：');
      for (const item of THIRD_PARTY_OPEN_SOURCE_NOTICES) {
        lines.push(`- ${item.name} (${item.license}) — ${item.purpose} · ${item.repositoryUrl}`);
      }
    }
    return lines.join('\n').trim();
  }
}

export const legalDocumentService = new LegalDocumentService();
