/**
 * `[Shared]` 对话输入舱、可插拔三段式行内 Label、具名 Provider 目录与本机暂存队列共享契约。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与无宿主副作用的纯函数/浏览器安全存储封装（对齐 `design/0015` 与 `design/0019`），
 * 严禁引入 Electron、Node 原生模块或 `@grpc/*` 运行时依赖，供 `main` / `renderer` / `tests` 共用。
 *
 * @packageDocumentation
 */

// ==============================
// 三段式行内 Label 契约（Wave 1B / 1C / 2）
// ==============================

/**
 * 行内引用芯片支持的语义类别。
 */
export type InlineLabelKind =
  | 'file'
  | 'folder'
  | 'diff'
  | 'image'
  | 'session'
  | 'link'
  | 'plugin'
  | 'shell'
  | 'skill';

/**
 * 行内芯片的语义配色变体标识（对应 `design/0015 §3` 与 `design/0019 §4.3`）。
 */
export type InlineLabelTone =
  | 'file'
  | 'folder'
  | 'image'
  | 'session'
  | 'link'
  | 'plugin'
  | 'plugin-indigo'
  | 'skill';

/**
 * 行内标签第 1 段前导图标的语义状态色调。
 *
 * @remarks
 * 用于以图标颜色与类型直接表达 PR / Issue 等实体的当前状态，杜绝在胶囊内部再嵌套文字状态徽标（禁止 Label 嵌套 Label）。
 * - `'success'`：翠绿（`var(--verdor-done)`，如 Open PR / Open Issue）
 * - `'danger'`：朱红（`var(--destructive)`，如 Closed PR / 失败态）
 * - `'purple'`：绛紫（`var(--label-plugin-indigo, var(--verdor-plum))`，如 Merged PR / Completed Issue）
 * - `'amber'`：琥珀（`var(--verdor-amber)`，如 Pending / 告警态）
 * - `'muted'`：柔灰（`var(--muted-foreground)`，如 Draft PR / Not Planned Issue）
 */
export type InlineLabelIconTone = 'success' | 'danger' | 'purple' | 'amber' | 'muted';

/**
 * 行内标签第 3 段可选尾部图标配置。
 *
 * @remarks
 * - 本地工作区文件、文件夹、Diff 与图片芯片的 `trailing` 必须保持为 `null`，严禁附加外跳箭头；
 * - 严禁在行内胶囊内嵌套文字状态 Badge（`禁止 Label 嵌套 Label`），实体状态统一由前导图标类型与 `leadingIconTone` 表达。
 */
export type InlineLabelTrailing =
  | {
      readonly kind: 'icon';
      readonly icon: 'external-link' | 'arrow-up-right' | string;
    }
  | null;

/**
 * 可插拔三段式行内 Label 的统一展示描述符。
 */
export interface InlineLabelPresentation {
  /** 行内标签语义类别。 */
  readonly kind: InlineLabelKind;
  /** 第 1 段：前导图标键名（Lucide 图标名称或插件声明图标，如 `git-pull-request` / `git-merge` / `git-pull-request-closed` / `git-pull-request-draft`）。 */
  readonly leadingIcon: string;
  /** 可选第 1 段前导图标状态语义色；设置后前导图标按语义色独立着色。 */
  readonly leadingIconTone?: InlineLabelIconTone;
  /** 第 2 段：显示名称（Markdown 别名优先，缺失时回退短文件名或实体标题）。 */
  readonly displayName: string;
  /** 可选文件行号范围补充标记（如 `L42`、`L304–L315`），仅在目标带行号且显示名称未含行号时展示。 */
  readonly lineRange?: string;
  /** 第 3 段：可选尾部轻量跳转图标；本地资源与支持直开的插件目标恒为 `null`。 */
  readonly trailing: InlineLabelTrailing;
  /** 芯片视觉配色变体。 */
  readonly tone: InlineLabelTone;
  /** 用于身份识别、去重及 HoverCard 路由的规范目标键。 */
  readonly targetKey: string;
}

/**
 * 解析后的文件起止行号范围（1 基正整数）。
 */
export interface ParsedFileLineRange {
  /** 起始行号（1 基正整数）。 */
  readonly startLine: number;
  /** 可选结束行号（仅当大于等于 `startLine` 时存在）。 */
  readonly endLine?: number;
}

/**
 * `[Shared]` 将插件实体显示名末尾的 `#编号` 或 `@短SHA`（如 `owner/repo #251`、`owner/repo @8a96102`）
 * 拆分为主体名与等宽灰化尾号，供 {@link InlineLabel}、拖拽幽灵卡片与输入舱芯片共享统一排版，零内嵌套娃。
 */
export function splitTrailingPluginRefSuffix(
  text: string | undefined | null,
): { readonly base: string; readonly suffix: string } | null {
  if (!text) return null;
  const match = /^(.+\S)\s+(#[1-9]\d*|@[0-9a-f]{7,12})$/i.exec(text);
  if (!match) return null;
  return { base: match[1]!, suffix: match[2]! };
}

/**
 * `[Shared]` 将文件起止行号格式化为紧凑行号范围标记（与 `FileHoverCard` 顶栏 `L304–L315` 口径统一）。
 *
 * @param startLine - 起始行号（1 基正整数）
 * @param endLine - 可选结束行号（仅大于 `startLine` 时展示区间）
 * @returns 规范行号范围文本（如 `L42`、`L304–L315`）；无有效起始行号时返回 `undefined`
 */
export function formatFileLineRangeLabel(
  startLine: number | undefined,
  endLine?: number,
): string | undefined {
  if (startLine === undefined || !Number.isFinite(startLine) || startLine < 1) {
    return undefined;
  }
  const safeStart = Math.floor(startLine);
  if (endLine !== undefined && Number.isFinite(endLine) && Math.floor(endLine) > safeStart) {
    return `L${safeStart}–L${Math.floor(endLine)}`;
  }
  return `L${safeStart}`;
}

/**
 * `[Shared]` 从文件路径或引用键（支持 `#L10-L20`、`:L10-20`、`:10-20`、`:10:4` 及短破折号 `–`）中提取起止行号。
 *
 * @param rawPath - 原始文件路径或带行号后缀的引用字符串
 * @returns 解析成功的起止行号范围；未携带合法行号时返回 `null`
 */
export function extractFileLineRangeFromPath(rawPath: string): ParsedFileLineRange | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  let startLine: number | undefined;
  let endLine: number | undefined;

  const parsePositive = (raw: string | undefined): number | undefined => {
    if (!raw) return undefined;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : undefined;
  };

  const hashIdx = candidate.indexOf('#');
  if (hashIdx >= 0) {
    const hashPart = candidate.slice(hashIdx + 1);
    candidate = candidate.slice(0, hashIdx);
    const hashMatch = hashPart.match(/^L(\d+)(?:C\d+)?(?:[-–]L?(\d+)(?:C\d+)?)?$/i);
    if (hashMatch) {
      startLine = parsePositive(hashMatch[1]);
      endLine = parsePositive(hashMatch[2]);
    }
  }

  const queryIdx = candidate.indexOf('?');
  if (queryIdx >= 0) {
    candidate = candidate.slice(0, queryIdx);
  }

  if (startLine === undefined) {
    const colonMatch = candidate.match(/:L?(\d+)(?:[-–]L?(\d+)|:\d+)?$/i);
    if (colonMatch) {
      startLine = parsePositive(colonMatch[1]);
      endLine = parsePositive(colonMatch[2]);
    }
  }

  if (startLine === undefined) return null;
  const normalizedEnd =
    endLine !== undefined && endLine >= startLine ? endLine : undefined;
  return {
    startLine,
    ...(normalizedEnd !== undefined ? { endLine: normalizedEnd } : {}),
  };
}

/**
 * `[Shared]` 判断行内标签的展示文本是否已显式包含行号/行号范围，避免再重复追加行号微标。
 *
 * @remarks
 * 识别常见显式行号表达（`:304-315`、`:L304-L315`、`#L304-L315`、`L304–L315`、`第 304-315 行`、`lines 304-315`），
 * 同时规避文件名编号（如 `0015-design.md`）、时钟时间（如 `10:20`）以及与目标行号无关的层级标识（如 `L1 缓存`）误判。
 *
 * @param text - 待检测的标签显示文本
 * @param startLine - 可选目标起始行号，用于辅助区分独立 `L<n>` 与无关层级编号
 * @returns 文本已包含显式行号表达时返回 `true`
 */
export function hasExplicitLineRangeInText(
  text: string | undefined | null,
  startLine?: number,
): boolean {
  const raw = (text ?? '').trim();
  if (!raw) return false;

  const expectedStart =
    startLine !== undefined && Number.isFinite(startLine) && startLine >= 1
      ? Math.floor(startLine)
      : undefined;

  const matchesExpected = (captured: string | undefined): boolean => {
    if (!captured) return false;
    const parsed = Number.parseInt(captured, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return false;
    return expectedStart === undefined || parsed === expectedStart;
  };

  // 1. 显式文件后缀形式：foo.tsx:304-315 / foo.tsx:L304-L315 / foo.tsx:304:4（排除 10:20 时钟时间）
  const colonRe =
    /[A-Za-z_\u4e00-\u9fff.\])`"'\\/]\d*:(?:L)?([1-9]\d*)(?:\s*[-–—~]\s*(?:L)?([1-9]\d*)|:\d+)?(?=$|[\s)\]）】`'".,;，。])/gi;
  for (const match of raw.matchAll(colonRe)) {
    if (matchesExpected(match[1])) return true;
  }

  // 2. GitHub / IDE 锚点形式：foo.tsx#L304-L315 / #L304
  const hashRe =
    /#L([1-9]\d*)(?:C\d+)?(?:\s*[-–—~]\s*L?([1-9]\d*)(?:C\d+)?)?(?=$|[\s)\]）】`'".,;，。])/gi;
  for (const match of raw.matchAll(hashRe)) {
    if (matchesExpected(match[1])) return true;
  }

  // 3. 独立 L 行号记法：L304–L315 / (L304-315) / foo.tsx · L304
  const standaloneLRe =
    /(?:^|[\s([（【`'"·,，/])L([1-9]\d*)(?:\s*[-–—~]\s*L?([1-9]\d*))?(?=$|[\s)\]）】`'".,;，。])/g;
  for (const match of raw.matchAll(standaloneLRe)) {
    if (matchesExpected(match[1])) return true;
  }

  // 4. 中英文自然语言行号表达：第 304-315 行 / line 304 / lines 304-315
  const zhLineRe = /第\s*([1-9]\d*)(?:\s*[-–—~至到]\s*([1-9]\d*))?\s*行/g;
  for (const match of raw.matchAll(zhLineRe)) {
    if (matchesExpected(match[1])) return true;
  }

  const enLineRe = /\blines?\s+([1-9]\d*)(?:\s*[-–—~]\s*([1-9]\d*))?\b/gi;
  for (const match of raw.matchAll(enLineRe)) {
    if (matchesExpected(match[1])) return true;
  }

  return false;
}

// ==============================
// 具名 Provider 元数据契约（Wave 1C）
// ==============================

/**
 * 具名 Provider 的认证与就绪三态。
 */
export type ProviderAuthStatus = 'ready' | 'auth_required' | 'unavailable';

/**
 * 具名 Provider 对话界面所需的细粒度能力布尔集合。
 */
export interface ProviderCapabilityFlags {
  /** 是否内置或可拉取核心模型目录。 */
  readonly supportsModelCatalog: boolean;
  /** 是否支持建会后动态下发 `ConfigOptions` / `Modes`。 */
  readonly supportsDynamicConfig: boolean;
  /** 是否支持结构化 `Plan` 执行计划流。 */
  readonly supportsPlan: boolean;
  /** 是否支持交互式 `Elicitation` 表单/URL 问询。 */
  readonly supportsElicitation: boolean;
  /** 是否支持多模态图片附件输入。 */
  readonly supportsMultimodalImage: boolean;
  /** 是否支持动态斜杠命令列表。 */
  readonly supportsSlashCommands: boolean;
  /** 运行中是否支持服务端即时纠偏插队（`Steer`）。 */
  readonly supportsSteer: boolean;
  /** 运行中是否支持服务端原生排队（`FollowUp`）。 */
  readonly supportsFollowUp: boolean;
  /** 是否支持检查点回退撤销。 */
  readonly supportsCheckpointUndo: boolean;
  /** 是否支持断点恢复会话。 */
  readonly supportsSessionResume: boolean;
  /** 是否支持流式增量返回。 */
  readonly supportsStreaming: boolean;
  /** 是否支持工具执行审批。 */
  readonly supportsToolApproval: boolean;
  /** 是否支持 Verdor 托管动态 Skill 隔离。 */
  readonly supportsSkillIsolation: boolean;
  /** 是否支持动态 MCP 覆写注入。 */
  readonly supportsMcpOverride: boolean;
  /** 是否支持从历史消息位置原生分叉对话。 */
  readonly supportsSessionFork?: boolean;
  /** 是否支持原位无损对话回退。 */
  readonly supportsConversationRollback?: boolean;
}

/**
 * 界面层唯一面向用户的具名 Provider 展示元数据（隐藏裸 `ACP` 选项）。
 */
export interface ProviderDisplayMeta {
  /** Provider 唯一标识（如 `'bamboo'`、`'antigravity'`、`'claude_code'`）。 */
  readonly providerId: string;
  /** 面向人类可读的具名显示名称。 */
  readonly displayName: string;
  /** 底层通讯策略等宽微标（如 `'native'`、`'acp'`、`'pi-rpc'`、`'stream-json'`）。 */
  readonly transportLabel: string;
  /** 认证与就绪三态：`'ready'` / `'auth_required'` / `'unavailable'`。 */
  readonly authStatus: ProviderAuthStatus;
  /** 当前环境是否已就绪可直接调度。 */
  readonly available: boolean;
  /** 悬停或选中时于 Popover 底部显示的一句话能力摘要。 */
  readonly summary: string;
  /** 该 Provider 的能力布尔矩阵。 */
  readonly capabilities: ProviderCapabilityFlags;
  /** 可选检测到的运行时版本字符串。 */
  readonly version?: string;
  /** 未就绪时的简要原因说明。 */
  readonly unavailableReason?: string;
  /** 可选品牌 SVG 图标键名。 */
  readonly iconKey?: string;
}

/**
 * 与 `design/0019` 对齐的具名 Provider 目录条目别名。
 */
export type ProviderCatalogEntry = ProviderDisplayMeta;

// ==============================
// 本机待发暂存队列持久化契约（Wave 2）
// ==============================

/**
 * 本机待发队列条目进入安全暂停态的原因标识。
 */
export type LocalQueuePausedReason = 'approval' | 'error' | 'restored_after_reload';

/**
 * 按 `sessionId` 落盘本机的待发暂存队列条目。
 */
export interface PersistedLocalQueueItem {
  /** 优先于普通待发项，在当前回合正常结束后投递；缺省为普通排队。 */
  readonly insertNext?: boolean;
  /** 本机队列条目唯一 ID。 */
  readonly id: string;
  /** 所属会话 ID。 */
  readonly sessionId: string;
  /** 含行内混排芯片标记的输入舱序列化内容。 */
  readonly markup: string;
  /** 提取后的纯文本摘要（用于列表展示与检索兜底）。 */
  readonly plainText: string;
  /** 入队时的 Unix 毫秒时间戳。 */
  readonly createdUnixMs: number;
  /** 若队列处于暂停安全态，标明暂停原因；正常待发时为 `null` 或 `undefined`。 */
  readonly pausedReason?: LocalQueuePausedReason | null;
}

/**
 * 与 `Storage` 兼容的最小同步键值存储接口（便于 SSR 与单测注入内存替身）。
 */
export interface LocalQueueStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** `localStorage` 持久化键前缀。 */
export const LOCAL_QUEUE_STORAGE_KEY_PREFIX = 'verdor.desktop.localQueue.v1:';

/**
 * 生成指定会话的本机队列存储键。
 */
export function buildLocalQueueStorageKey(sessionId: string): string {
  return `${LOCAL_QUEUE_STORAGE_KEY_PREFIX}${sessionId.trim()}`;
}

/**
 * 将本机待发队列条目数组安全序列化为 JSON 字符串。
 */
export function serializeLocalQueueItems(items: readonly PersistedLocalQueueItem[]): string {
  return JSON.stringify(
    items.map((item) => ({
      id: item.id,
      sessionId: item.sessionId,
      markup: item.markup,
      plainText: item.plainText,
      createdUnixMs: item.createdUnixMs,
      pausedReason: item.pausedReason ?? null,
      ...(item.insertNext ? { insertNext: true } : {}),
    })),
  );
}

/**
 * 从持久化 JSON 字符串反序列化本机队列条目，并在重开水合时强制置为安全暂停态。
 *
 * @param raw - 原始 JSON 字符串
 * @param options - 可选过滤会话 ID 与是否强制标记 `restored_after_reload`（默认 `true`）
 */
export function deserializeLocalQueueItems(
  raw: string | null | undefined,
  options: {
    readonly sessionId?: string;
    readonly markRestoredAsPaused?: boolean;
  } = {},
): PersistedLocalQueueItem[] {
  if (!raw || typeof raw !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const targetSessionId = options.sessionId?.trim();
  const markRestored = options.markRestoredAsPaused ?? true;
  const result: PersistedLocalQueueItem[] = [];

  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const sessionId = typeof rec.sessionId === 'string' ? rec.sessionId.trim() : '';
    const markup = typeof rec.markup === 'string' ? rec.markup : '';
    const plainText = typeof rec.plainText === 'string' ? rec.plainText : '';
    const createdUnixMs =
      typeof rec.createdUnixMs === 'number' && Number.isFinite(rec.createdUnixMs)
        ? rec.createdUnixMs
        : 0;

    if (!id || !sessionId || (!markup && !plainText)) continue;
    if (targetSessionId && sessionId !== targetSessionId) continue;

    let pausedReason: LocalQueuePausedReason | null = null;
    if (markRestored) {
      pausedReason = 'restored_after_reload';
    } else if (
      rec.pausedReason === 'approval' ||
      rec.pausedReason === 'error' ||
      rec.pausedReason === 'restored_after_reload'
    ) {
      pausedReason = rec.pausedReason;
    }

    result.push({
      id,
      sessionId,
      markup,
      plainText,
      createdUnixMs,
      pausedReason,
      ...(rec.insertNext === true ? { insertNext: true } : {}),
    });
  }

  return result;
}

/**
 * 从 `localStorage`（或自定义存储适配）安全读取并水合本机队列，重开默认标记 `restored_after_reload`。
 */
export function loadPersistedLocalQueue(
  sessionId: string,
  storage: LocalQueueStorageAdapter | null = getSafeBrowserLocalStorage(),
  options?: { readonly markRestoredAsPaused?: boolean },
): PersistedLocalQueueItem[] {
  const normalizedId = sessionId.trim();
  if (!normalizedId || !storage) return [];
  try {
    const raw = storage.getItem(buildLocalQueueStorageKey(normalizedId));
    return deserializeLocalQueueItems(raw, {
      sessionId: normalizedId,
      markRestoredAsPaused: options?.markRestoredAsPaused ?? true,
    });
  } catch {
    return [];
  }
}

/**
 * 将指定会话的本机待发队列条目安全落盘至 `localStorage`（空列表自动清理存储键）。
 */
export function savePersistedLocalQueue(
  sessionId: string,
  items: readonly PersistedLocalQueueItem[],
  storage: LocalQueueStorageAdapter | null = getSafeBrowserLocalStorage(),
): boolean {
  const normalizedId = sessionId.trim();
  if (!normalizedId || !storage) return false;
  const key = buildLocalQueueStorageKey(normalizedId);
  try {
    const scoped = items.filter((item) => item.sessionId.trim() === normalizedId);
    if (scoped.length === 0) {
      storage.removeItem(key);
      return true;
    }
    storage.setItem(key, serializeLocalQueueItems(scoped));
    return true;
  } catch {
    return false;
  }
}

/**
 * 清空指定会话在本机持久化存储中的暂存队列。
 */
export function clearPersistedLocalQueue(
  sessionId: string,
  storage: LocalQueueStorageAdapter | null = getSafeBrowserLocalStorage(),
): boolean {
  const normalizedId = sessionId.trim();
  if (!normalizedId || !storage) return false;
  try {
    storage.removeItem(buildLocalQueueStorageKey(normalizedId));
    return true;
  } catch {
    return false;
  }
}

// 兼容 SSR、Node 测试环境与受限沙盒的安全 localStorage 探测器。
function getSafeBrowserLocalStorage(): LocalQueueStorageAdapter | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    const candidate = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as LocalQueueStorageAdapter).getItem === 'function' &&
      typeof (candidate as LocalQueueStorageAdapter).setItem === 'function' &&
      typeof (candidate as LocalQueueStorageAdapter).removeItem === 'function'
    ) {
      return candidate as LocalQueueStorageAdapter;
    }
    return null;
  } catch {
    return null;
  }
}
