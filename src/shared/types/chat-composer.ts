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
export type InlineLabelKind = 'file' | 'folder' | 'diff' | 'image' | 'session' | 'link' | 'plugin';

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
  | 'plugin-indigo';

/**
 * 行内标签第 3 段可选尾部呈现配置。
 *
 * @remarks
 * 本地工作区文件、文件夹、Diff 与图片芯片的 `trailing` 必须保持为 `null`，严禁附加外跳箭头。
 */
export type InlineLabelTrailing =
  | {
      readonly kind: 'icon';
      readonly icon: 'external-link' | 'arrow-up-right' | string;
    }
  | {
      readonly kind: 'badge';
      readonly text: string;
      readonly tone?: 'default' | 'primary' | 'muted' | 'destructive' | 'amber';
    }
  | null;

/**
 * 可插拔三段式行内 Label 的统一展示描述符。
 */
export interface InlineLabelPresentation {
  /** 行内标签语义类别。 */
  readonly kind: InlineLabelKind;
  /** 第 1 段：前导图标键名（Lucide 图标名称或插件声明图标）。 */
  readonly leadingIcon: string;
  /** 第 2 段：显示名称（Markdown 别名优先，缺失时回退短文件名或实体标题）。 */
  readonly displayName: string;
  /** 第 3 段：可选尾部图标或状态徽标；本地文件与图片必须为 `null`。 */
  readonly trailing: InlineLabelTrailing;
  /** 芯片视觉配色变体。 */
  readonly tone: InlineLabelTone;
  /** 用于身份识别、去重及 HoverCard 路由的规范目标键。 */
  readonly targetKey: string;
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
