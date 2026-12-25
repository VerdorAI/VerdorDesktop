/**
 * `[Shared]` 统一链接预览卡片（`design/0015`）领域模型、限制常量与协议归一化工具。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，负责将 `verdor.core.v1.PluginService` 返回的 Proto
 * 消息收敛为渲染端严格裁剪、防恶意图片 URI 的纯数据 DTO。
 */

import type { LinkCard__Output } from '../gen/verdor/core/v1/LinkCard';
import type { LinkCardAuthor__Output } from '../gen/verdor/core/v1/LinkCardAuthor';
import type { LinkCardBadge__Output } from '../gen/verdor/core/v1/LinkCardBadge';
import type { LinkCardCanvasSlot__Output } from '../gen/verdor/core/v1/LinkCardCanvasSlot';
import type { LinkCardDiffStats__Output } from '../gen/verdor/core/v1/LinkCardDiffStats';
import type { LinkCardField__Output } from '../gen/verdor/core/v1/LinkCardField';
import type { LinkCardTemplate__Output } from '../gen/verdor/core/v1/LinkCardTemplate';
import type { LinkCardTone__Output } from '../gen/verdor/core/v1/LinkCardTone';
import type { PreviewLinkRequest } from '../gen/verdor/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse__Output } from '../gen/verdor/core/v1/PreviewLinkResponse';
import type { PreviewLinkSource__Output } from '../gen/verdor/core/v1/PreviewLinkSource';

// ==============================
// Proto 链接卡片类型重导出
// ==============================

export type {
  LinkCard__Output,
  LinkCardAuthor__Output,
  LinkCardBadge__Output,
  LinkCardCanvasSlot__Output,
  LinkCardDiffStats__Output,
  LinkCardField__Output,
  LinkCardTemplate__Output,
  LinkCardTone__Output,
  PreviewLinkRequest,
  PreviewLinkResponse__Output,
  PreviewLinkSource__Output,
};

// ==============================
// 导出领域类型与数据结构
// ==============================

/**
 * 链接预览卡片支持的五种内置标准模板与第 6 类插件空白画布模板标识。
 */
export type LinkCardTemplateKind =
  | 'summary'
  | 'reference'
  | 'media-row'
  | 'media-banner'
  | 'grid'
  | 'custom-canvas';

/**
 * 卡片徽章使用的语义化色调标识。
 */
export type LinkCardToneKind = 'default' | 'primary' | 'muted' | 'destructive' | 'amber';

/**
 * 链接预览内容的解析来源渠道分类。
 */
export type PreviewLinkSourceKind = 'plugin' | 'builtin' | 'web_og' | 'unspecified';

/**
 * 链接卡片中展示的单个状态徽章数据。
 */
export interface LinkCardBadgeData {
  /** 徽章展示文本（归一化后截断至 40 字符）。 */
  readonly text: string;
  /** 徽章语义色调。 */
  readonly tone: LinkCardToneKind;
  /** 可选图标名称标识。 */
  readonly icon?: string;
}

/**
 * 链接卡片中展示的键值对元信息字段（主要用于 `reference` 与 `grid` 模板）。
 */
export interface LinkCardFieldData {
  /** 字段名称标签（归一化后截断至 40 字符）。 */
  readonly label: string;
  /** 字段取值文本（归一化后截断至 80 字符）。 */
  readonly value: string;
  /** 是否使用等宽字体展示取值（适合提交哈希、数量统计等）。 */
  readonly mono?: boolean;
}

/**
 * 链接卡片作者信息（主要用于 PR/Issue 等 `reference` 模板）。
 */
export interface LinkCardAuthorData {
  /** 作者展示名称（归一化后截断至 60 字符）。 */
  readonly name: string;
  /** 经白名单校验的作者头像 Base64 Data URL（仅允许 `png` / `jpeg` / `webp`）。 */
  readonly avatarDataUrl?: string;
}

/**
 * 链接卡片代码变更行数统计（主要用于 PR 等 `reference` 模板）。
 */
export interface LinkCardDiffStatsData {
  /** 新增行数（非负整数）。 */
  readonly additions: number;
  /** 删除行数（非负整数）。 */
  readonly deletions: number;
}

/**
 * 插件自定义空白画布模板（`custom-canvas`）的双轨渲染槽位描述符。
 */
export interface LinkCardCanvasSlotData {
  /** 可选声明式 SDUI 视图 JSON 字符串（优先零冷启瞬开渲染）。 */
  readonly sduiViewJson?: string;
  /** 可选受控轻量 `iframe` 相对资产路径（禁止 `..` 与绝对协议注入）。 */
  readonly iframePath?: string;
  /** 当画布无法加载或处于移动端/TUI 环境时的静态文本回退摘要。 */
  readonly fallbackSummary?: string;
  /** 画布容器最大高度（像素，钳制在 `[120, 420]`，缺省 `280`）。 */
  readonly maxHeightPx: number;
}

/**
 * 经长度裁剪与图片 URI 白名单过滤后的规范化链接预览卡片 DTO。
 */
export interface LinkCardData {
  /** 选用的渲染模板；当媒体模板缺少安全图片或 `custom-canvas` 无有效画布回退数据时降级为 `'summary'`。 */
  readonly template: LinkCardTemplateKind;
  /** 顶部主标签或来源域名短文本。 */
  readonly label: string;
  /** 顶部右侧辅助标记（如 PR/Issue 编号 `#142`）。 */
  readonly end: string;
  /** 卡片主标题。 */
  readonly title: string;
  /** 卡片副标题。 */
  readonly subtitle: string;
  /** 卡片正文摘要。 */
  readonly body: string;
  /** 状态徽章列表（最多保留 {@link LINK_CARD_LIMITS.maxBadges} 项）。 */
  readonly badges: readonly LinkCardBadgeData[];
  /** 结构化键值对字段列表（最多保留 {@link LINK_CARD_LIMITS.maxFields} 项）。 */
  readonly fields: readonly LinkCardFieldData[];
  /** 经白名单校验的 Base64 预览图片 Data URL（仅允许 `png` / `jpeg` / `webp`）。 */
  readonly mediaDataUrl?: string;
  /** 预览媒体原始宽度（像素，正数时保留）。 */
  readonly mediaWidth?: number;
  /** 预览媒体原始高度（像素，正数时保留）。 */
  readonly mediaHeight?: number;
  /** 底部来源标注文本。 */
  readonly footerText: string;
  /** 经白名单校验的底部小图标 Base64 Data URL。 */
  readonly footerIconDataUrl?: string;
  /** 解析后的规范化目标 URL。 */
  readonly canonicalUrl?: string;
  /** 可选作者信息（头像与名称）。 */
  readonly author?: LinkCardAuthorData;
  /** 可选代码变更统计（新增与删除行数）。 */
  readonly diffStats?: LinkCardDiffStatsData;
  /** 可选插件空白画布槽位配置（`custom-canvas` 模板）。 */
  readonly canvasSlot?: LinkCardCanvasSlotData;
  /** 可选直开右侧插件视图的目标 `viewId`（点击胶囊免开浏览器直达插件，`design/0078`）。 */
  readonly openViewId?: string;
  /** 可选直开右侧插件时是否立即展开宽屏 Sheet（`design/0078`）。 */
  readonly openSheet?: boolean;
}

/**
 * 发起 URL 链接预览解析的输入参数。
 */
export interface PreviewLinkInput {
  /** 待解析的目标 URL 字符串。 */
  readonly url: string;
  /** 可选当前工作区 ID，用于匹配工作区插件规则。 */
  readonly workspaceId?: string;
  /** 可选客户端语言区域（如 `'zh-CN'`、`'en-US'`）。 */
  readonly locale?: string;
  /** 是否允许后端对公网链接发起 OpenGraph 抓取（未传时由后端按默认 `true` 处理）。 */
  readonly allowWebPreview?: boolean;
}

/**
 * 链接预览解析的统一返回结果。
 */
export interface PreviewLinkResult {
  /** 是否成功解析并产出有效卡片（`card !== null`）。 */
  readonly ok: boolean;
  /** 实际命中的预览解析来源分类。 */
  readonly source: PreviewLinkSourceKind;
  /** 当由插件提供解析结果时对应的插件 ID。 */
  readonly pluginId?: string;
  /** 规范化后的卡片载荷；解析失败或未实现时为 `null`。 */
  readonly card: LinkCardData | null;
  /** 失败或降级原因描述（归一化时截断至 300 字符，老版本兜底文本）。 */
  readonly failureReason?: string;
  /** 结构化错误原因码（客户端按当前语种本地渲染权威）。 */
  readonly errorReason?: string;
  /** 伴随 `errorReason` 下发的白名单参数字典（供本地 i18n 插值）。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /** 当远端守护进程未实现 `PluginService.PreviewLink`（gRPC `UNIMPLEMENTED`）时为 `true`。 */
  readonly unimplemented?: boolean;
}

/**
 * 已启用插件声明的纯数据 URL 匹配规则（前端纯逻辑路由，零进程唤醒成本）。
 */
export interface PluginLinkPatternRule {
  /** 规则所属插件 ID。 */
  readonly pluginId: string;
  /** 规则自身标识。 */
  readonly ruleId: string;
  /** 支持占位符提取的 URL 模式数组（例如 `https://linear.app/{team}/issue/{issueId}`）。 */
  readonly patterns: readonly string[];
  /** 可选关联图标名称。 */
  readonly icon?: string;
  /** 可选点击命中链接胶囊时直开右侧插件视图的 `viewId` 插值模板（`design/0078`）。 */
  readonly openViewIdTemplate?: string;
  /** 可选点击命中链接胶囊直开插件时是否立即展开宽屏 Sheet（`design/0078`）。 */
  readonly openSheet?: boolean;
}

// ==============================
// 导出长度与数量上限常量
// ==============================

/**
 * `design/0015` 强制规定的链接预览文本截断长度与元素数量上限常量表。
 */
export const LINK_CARD_LIMITS = Object.freeze({
  /** 待预览 URL 最大允许字符长度。 */
  urlMaxLen: 2048,
  /** 卡片 `label` 字段最大字符长度。 */
  labelMaxLen: 60,
  /** 卡片 `end` 字段最大字符长度。 */
  endMaxLen: 40,
  /** 卡片 `title` 字段最大字符长度。 */
  titleMaxLen: 200,
  /** 卡片 `subtitle` 字段最大字符长度。 */
  subtitleMaxLen: 300,
  /** 卡片 `body` 正文最大字符长度。 */
  bodyMaxLen: 400,
  /** 卡片底部 `footerText` 最大字符长度。 */
  footerTextMaxLen: 80,
  /** 失败原因 `failureReason` 最大字符长度。 */
  failureReasonMaxLen: 300,
  /** 单张卡片最多渲染的徽章数量。 */
  maxBadges: 4,
  /** 单张卡片最多渲染的结构化字段数量。 */
  maxFields: 4,
  /** `custom-canvas` 画布槽位最小允许高度（像素）。 */
  canvasMinHeightPx: 120,
  /** `custom-canvas` 画布槽位最大允许高度（像素）。 */
  canvasMaxHeightPx: 420,
  /** `custom-canvas` 画布槽位缺省高度（像素）。 */
  canvasDefaultHeightPx: 280,
});

// ==============================
// 导出协议归一化函数
// ==============================

/**
 * 将 Proto 枚举字符串、数字或短名称统一转换为 {@link LinkCardTemplateKind}。
 *
 * @param raw - 来自 Proto 响应或动态 JSON 的模板原始值
 * @returns 归一化后的五种标准模板之一；无法识别时默认回退为 `'summary'`
 */
export function normalizeLinkCardTemplate(
  raw: string | number | undefined | null,
): LinkCardTemplateKind {
  switch (raw) {
    case 'reference':
    case 'LINK_CARD_TEMPLATE_REFERENCE':
    case 2:
      return 'reference';
    case 'media-row':
    case 'media_row':
    case 'LINK_CARD_TEMPLATE_MEDIA_ROW':
    case 3:
      return 'media-row';
    case 'media-banner':
    case 'media_banner':
    case 'LINK_CARD_TEMPLATE_MEDIA_BANNER':
    case 4:
      return 'media-banner';
    case 'grid':
    case 'LINK_CARD_TEMPLATE_GRID':
    case 5:
      return 'grid';
    case 'custom-canvas':
    case 'custom_canvas':
    case 'LINK_CARD_TEMPLATE_CUSTOM_CANVAS':
    case 6:
      return 'custom-canvas';
    case 'summary':
    case 'LINK_CARD_TEMPLATE_SUMMARY':
    case 1:
    default:
      return 'summary';
  }
}

/**
 * 将 Proto 枚举字符串、数字或短名称统一转换为 {@link LinkCardToneKind}。
 *
 * @param raw - 来自 Proto 响应或动态 JSON 的色调原始值
 * @returns 归一化后的标准色调；未指定或无法识别时默认回退为 `'default'`
 */
export function normalizeLinkCardTone(raw: string | number | undefined | null): LinkCardToneKind {
  switch (raw) {
    case 'primary':
    case 'LINK_CARD_TONE_PRIMARY':
    case 2:
      return 'primary';
    case 'muted':
    case 'LINK_CARD_TONE_MUTED':
    case 3:
      return 'muted';
    case 'destructive':
    case 'LINK_CARD_TONE_DESTRUCTIVE':
    case 4:
      return 'destructive';
    case 'amber':
    case 'LINK_CARD_TONE_AMBER':
    case 5:
      return 'amber';
    case 'default':
    case 'LINK_CARD_TONE_DEFAULT':
    case 1:
    default:
      return 'default';
  }
}

/**
 * 将 Proto 预览来源枚举字符串或数字转换为 {@link PreviewLinkSourceKind}。
 *
 * @param raw - 来自 `PreviewLinkResponse` 的 `source` 原始值
 * @returns 归一化后的来源枚举；未知值回退为 `'unspecified'`
 */
export function normalizePreviewLinkSource(
  raw: string | number | undefined | null,
): PreviewLinkSourceKind {
  switch (raw) {
    case 'plugin':
    case 'PREVIEW_LINK_SOURCE_PLUGIN':
    case 1:
      return 'plugin';
    case 'builtin':
    case 'PREVIEW_LINK_SOURCE_BUILTIN':
    case 2:
      return 'builtin';
    case 'web_og':
    case 'PREVIEW_LINK_SOURCE_WEB_OG':
    case 3:
      return 'web_og';
    default:
      return 'unspecified';
  }
}

/**
 * 兼容 gRPC `LinkCard__Output` 与 Connect-Web 部分省略字段载荷的归一化入参类型。
 */
export type ProtoLinkCardInput = Omit<
  Partial<LinkCard__Output>,
  'template' | 'badges' | 'fields' | 'author' | 'diffStats' | 'canvasSlot'
> & {
  readonly template?: LinkCardTemplate__Output | LinkCardTemplateKind | string | number | null;
  readonly badges?: ReadonlyArray<
    Omit<Partial<LinkCardBadge__Output>, 'tone'> & {
      readonly tone?: LinkCardTone__Output | LinkCardToneKind | string | number | null;
    }
  > | null;
  readonly fields?: ReadonlyArray<Partial<LinkCardField__Output>> | null;
  readonly author?: Partial<LinkCardAuthor__Output> | null;
  readonly diffStats?: Partial<LinkCardDiffStats__Output> | null;
  readonly canvasSlot?: Partial<LinkCardCanvasSlot__Output> | null;
};

/**
 * 兼容 gRPC `PreviewLinkResponse__Output` 与 Connect-Web 局部字段省略载荷的归一化入参类型。
 */
export type ProtoPreviewLinkResponseInput = Omit<
  Partial<PreviewLinkResponse__Output>,
  'source' | 'card'
> & {
  readonly source?: PreviewLinkSource__Output | PreviewLinkSourceKind | string | number | null;
  readonly card?: ProtoLinkCardInput | null;
};

/**
 * 将 Proto `LinkCard__Output` 载荷归一化并安全裁剪为前端消费的 {@link LinkCardData}。
 *
 * @remarks
 * - 对文本字段应用 {@link LINK_CARD_LIMITS} 长度截断；
 * - 仅放行 `data:image/(png|jpeg|webp);base64,...` 格式图片，防止 SVG XSS 或外部隐蔽追踪请求；
 * - 若模板为 `'media-row'` 或 `'media-banner'` 但图片被过滤或缺失，自动优雅降级为 `'summary'`。
 *
 * @param raw - 来自 gRPC / Connect-Web 的原始链接卡片消息
 * @returns 规范化后的卡片数据；当输入为空时返回 `null`
 */
export function normalizeProtoLinkCard(
  raw: ProtoLinkCardInput | null | undefined,
): LinkCardData | null {
  if (!raw) return null;

  const mediaDataUrl = isSafeDataImageUrl(raw.mediaDataUrl) ? raw.mediaDataUrl!.trim() : undefined;
  const footerIconDataUrl = isSafeDataImageUrl(raw.footerIconDataUrl)
    ? raw.footerIconDataUrl!.trim()
    : undefined;

  const author = normalizeAuthor(raw.author);
  const diffStats = normalizeDiffStats(raw.diffStats);
  const canvasSlot = normalizeCanvasSlot(raw.canvasSlot);
  const rec = raw as Record<string, unknown>;
  const rawOpenViewId =
    typeof raw.openViewId === 'string'
      ? raw.openViewId.trim()
      : typeof rec.open_view_id === 'string'
        ? rec.open_view_id.trim()
        : '';
  const rawOpenSheet =
    typeof raw.openSheet === 'boolean'
      ? raw.openSheet
      : typeof rec.open_sheet === 'boolean'
        ? rec.open_sheet
        : undefined;

  let template = normalizeLinkCardTemplate(raw.template);
  // 若媒体图片被安全校验剥离或缺失，将媒体模板平稳降级为纯文本摘要模板
  if ((template === 'media-row' || template === 'media-banner') && !mediaDataUrl) {
    template = 'summary';
  }
  // custom-canvas 不因缺少 mediaDataUrl 降级，仅当 canvasSlot 无任何可渲染或回退内容时才回退 summary
  if (
    template === 'custom-canvas' &&
    (!canvasSlot || (!canvasSlot.sduiViewJson && !canvasSlot.iframePath && !canvasSlot.fallbackSummary))
  ) {
    template = 'summary';
  }

  const badges: LinkCardBadgeData[] = Array.isArray(raw.badges)
    ? raw.badges
        .slice(0, LINK_CARD_LIMITS.maxBadges)
        .map((badge) => ({
          text: truncateText(badge.text, 40),
          tone: normalizeLinkCardTone(badge.tone),
          ...(badge.icon ? { icon: badge.icon.trim() } : {}),
        }))
        .filter((badge) => badge.text.length > 0)
    : [];

  const fields: LinkCardFieldData[] = Array.isArray(raw.fields)
    ? raw.fields
        .slice(0, LINK_CARD_LIMITS.maxFields)
        .map((field) => ({
          label: truncateText(field.label, 40),
          value: truncateText(field.value, 80),
          mono: Boolean(field.mono),
        }))
        .filter((field) => field.label.length > 0 || field.value.length > 0)
    : [];

  return {
    template,
    label: truncateText(raw.label, LINK_CARD_LIMITS.labelMaxLen),
    end: truncateText(raw.end, LINK_CARD_LIMITS.endMaxLen),
    title: truncateText(raw.title, LINK_CARD_LIMITS.titleMaxLen),
    subtitle: truncateText(raw.subtitle, LINK_CARD_LIMITS.subtitleMaxLen),
    body: truncateText(raw.body, LINK_CARD_LIMITS.bodyMaxLen),
    badges,
    fields,
    ...(mediaDataUrl ? { mediaDataUrl } : {}),
    ...(typeof raw.mediaWidth === 'number' && raw.mediaWidth > 0 ? { mediaWidth: raw.mediaWidth } : {}),
    ...(typeof raw.mediaHeight === 'number' && raw.mediaHeight > 0
      ? { mediaHeight: raw.mediaHeight }
      : {}),
    footerText: truncateText(raw.footerText, LINK_CARD_LIMITS.footerTextMaxLen),
    ...(footerIconDataUrl ? { footerIconDataUrl } : {}),
    ...(raw.canonicalUrl ? { canonicalUrl: raw.canonicalUrl.trim() } : {}),
    ...(author ? { author } : {}),
    ...(diffStats ? { diffStats } : {}),
    ...(canvasSlot ? { canvasSlot } : {}),
    ...(rawOpenViewId ? { openViewId: truncateText(rawOpenViewId, LINK_CARD_LIMITS.titleMaxLen) } : {}),
    ...(rawOpenSheet !== undefined ? { openSheet: rawOpenSheet } : {}),
  };
}

/**
 * 将 `PreviewLinkResponse__Output` 转换为统一的 {@link PreviewLinkResult} 结构。
 *
 * @remarks
 * 当 `raw` 为 `null` / `undefined` 时返回带有 `'Empty preview response'` 的失败结果；
 * 仅当 `raw.ok` 为真且内部卡片经 {@link normalizeProtoLinkCard} 解析非空时，`ok` 才为 `true`。
 *
 * @param raw - 来自 `PluginService.PreviewLink` 的原始响应对象
 * @returns 归一化后的预览结果
 */
export function normalizePreviewLinkResponse(
  raw: ProtoPreviewLinkResponseInput | null | undefined,
): PreviewLinkResult {
  if (!raw) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: 'Empty preview response',
    };
  }
  const card = normalizeProtoLinkCard(raw.card);
  const ok = Boolean(raw.ok) && card !== null;
  const rec = raw as Record<string, unknown>;
  const rawErrorReason =
    typeof rec.errorReason === 'string'
      ? rec.errorReason.trim()
      : typeof rec.error_reason === 'string'
        ? rec.error_reason.trim()
        : '';
  const rawErrorMetadata = rec.errorMetadata ?? rec.error_metadata;
  const errorMetadata =
    rawErrorMetadata && typeof rawErrorMetadata === 'object' && !Array.isArray(rawErrorMetadata)
      ? Object.fromEntries(
          Object.entries(rawErrorMetadata as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : undefined;
  return {
    ok,
    source: normalizePreviewLinkSource(raw.source),
    ...(raw.pluginId ? { pluginId: raw.pluginId.trim() } : {}),
    card,
    ...(raw.failureReason
      ? { failureReason: truncateText(raw.failureReason, LINK_CARD_LIMITS.failureReasonMaxLen) }
      : {}),
    ...(rawErrorReason ? { errorReason: rawErrorReason } : {}),
    ...(errorMetadata && Object.keys(errorMetadata).length > 0 ? { errorMetadata } : {}),
  };
}

// ==============================
// 私有文本裁剪与图片 URI 白名单校验辅助
// ==============================

// 去除首尾空白并按最大长度截断，超出部分附加省略号。
function truncateText(value: string | undefined | null, maxLen: number): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

// 严格限定仅放行 png/jpeg/webp Base64 Data URL，阻断 SVG 脚本与外链泄露。
function isSafeDataImageUrl(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value.trim());
}

// 归一化作者信息；名称与合法头像俱空时返回 undefined。
function normalizeAuthor(
  raw: Partial<LinkCardAuthor__Output> | null | undefined,
): LinkCardAuthorData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const name = truncateText(raw.name, LINK_CARD_LIMITS.labelMaxLen);
  const avatarDataUrl = isSafeDataImageUrl(raw.avatarDataUrl) ? raw.avatarDataUrl!.trim() : undefined;
  if (!name && !avatarDataUrl) return undefined;
  return {
    name,
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
  };
}

// 钳制非负整数，避免 NaN/Infinity/负数污染 Diff 计数。
function clampNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

// 归一化 Diff 统计；未提供子消息时返回 undefined。
function normalizeDiffStats(
  raw: Partial<LinkCardDiffStats__Output> | null | undefined,
): LinkCardDiffStatsData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    additions: clampNonNegativeInt(raw.additions),
    deletions: clampNonNegativeInt(raw.deletions),
  };
}

// 校验插件 iframe 相对路径：禁止 `..` 穿越、反斜杠、空字节及任何绝对协议注入。
function sanitizeCanvasIframePath(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/[\0\\]/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return undefined;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(trimmed)) {
    return undefined;
  }
  try {
    const decoded = decodeURIComponent(trimmed);
    if (
      /[\0\\]/.test(decoded) ||
      decoded.startsWith('/') ||
      decoded.startsWith('//') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(decoded)
    ) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return trimmed;
}

// 钳制自定义画布最大高度至 [120, 420]，非正数或非法值回退 280。
function clampCanvasMaxHeightPx(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return LINK_CARD_LIMITS.canvasDefaultHeightPx;
  }
  return Math.min(
    LINK_CARD_LIMITS.canvasMaxHeightPx,
    Math.max(LINK_CARD_LIMITS.canvasMinHeightPx, Math.round(value)),
  );
}

// 归一化 custom-canvas 槽位描述符；缺失可渲染字段与回退摘要时返回 undefined。
function normalizeCanvasSlot(
  raw: Partial<LinkCardCanvasSlot__Output> | null | undefined,
): LinkCardCanvasSlotData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const sduiViewJson = typeof raw.sduiViewJson === 'string' ? raw.sduiViewJson.trim() : '';
  const iframePath = sanitizeCanvasIframePath(raw.iframePath);
  const fallbackSummary = truncateText(raw.fallbackSummary, LINK_CARD_LIMITS.bodyMaxLen);
  if (!sduiViewJson && !iframePath && !fallbackSummary) {
    return undefined;
  }
  return {
    ...(sduiViewJson ? { sduiViewJson } : {}),
    ...(iframePath ? { iframePath } : {}),
    ...(fallbackSummary ? { fallbackSummary } : {}),
    maxHeightPx: clampCanvasMaxHeightPx(raw.maxHeightPx),
  };
}
