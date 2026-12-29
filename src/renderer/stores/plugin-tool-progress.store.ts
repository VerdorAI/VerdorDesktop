/**
 * `[Renderer]` 开放插件 AI 工具执行期高频瞬时进度独立内存状态库（`design/0097`）。
 *
 * @remarks
 * 本模块承载来自 `CallbackService.SubscribeCallbacks`（`CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS`）的
 * 纯内存瞬时进度帧：
 * - 不落 SQLite、不经 `session.store` 的 `activeSessionId` 过滤，切会话或多设备并行时仍保持进度连续；
 * - 按 `${nodeId}:${sessionId}:${executionId}` 主键与 `${nodeId}:${sessionId}:${toolCallId}` 辅助索引双索引定位；
 * - 严格采用 `BigInt(incomingSeq) <= BigInt(currentSeq)` 防 64 位字符串序号乱序覆写；
 * - 配合 `ttlMs` 断流过期清理、`clearExecution`、`clearSession` 与 `clearNode` 杜绝幽灵进度残留。
 */

import { create } from 'zustand';
import {
  isTerminalNativeToolPhase,
  normalizePluginToolProgressCallback,
  type CallbackFrame__Output,
  type PluginToolProgressCallback__Output,
} from '@shared/types/index';

// ==============================
// 导出常量、类型与索引键辅助
// ==============================

/** 默认瞬时进度断流过期 TTL（毫秒，对齐 `design/0097` §3.1）。 */
export const DEFAULT_PLUGIN_TOOL_PROGRESS_TTL_MS = 15_000;
const MIN_PLUGIN_TOOL_PROGRESS_TTL_MS = 1_000;
const MAX_PLUGIN_TOOL_PROGRESS_TTL_MS = 120_000;

/** 单条开放插件工具实时进度内存条目。 */
export interface PluginToolProgressEntry {
  /** 主索引键 `${nodeId}:${sessionId}:${executionId}`。 */
  readonly key: string;
  /** 归属节点 ID（缺省归一化为 `'default'`）。 */
  readonly nodeId: string;
  /** 归属会话 ID。 */
  readonly sessionId: string;
  /** 归属轮次 ID（可为空串）。 */
  readonly turnId: string;
  /** 权威执行句柄 ID（与 `ToolInvocationMeta.nativeExecutionId` 1:1 对应）。 */
  readonly executionId: string;
  /** Daemon 无锁回填的 `toolCallId`（可能为空串）。 */
  readonly toolCallId: string;
  /** 本地接收时间戳（毫秒）。 */
  readonly receivedAtMs: number;
  /** 断流过期时间戳（毫秒）。 */
  readonly expiresAtMs: number;
  /** 归一化后的进度帧载荷。 */
  readonly progress: PluginToolProgressCallback__Output;
}

/** 查询当前实时进度的定位键参数。 */
export interface PluginToolProgressLookup {
  readonly nodeId?: string | null;
  readonly sessionId?: string | null;
  readonly executionId?: string | null;
  readonly toolCallId?: string | null;
}

/** 独立瞬时进度 Store 状态与动作契约。 */
export interface PluginToolProgressStoreState {
  /** 按 `${nodeId}:${sessionId}:${executionId}` 索引的实时进度映射表。 */
  readonly byExecutionKey: Readonly<Record<string, PluginToolProgressEntry>>;
  /** 按 `${nodeId}:${sessionId}:${toolCallId}` 指向主索引键的二级辅助索引。 */
  readonly executionKeyByToolCallKey: Readonly<Record<string, string>>;
  /**
   * 消费一条瞬时回调帧（`CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS` / `payload === 'pluginToolProgress'`）。
   * 严格执行 `BigInt(incomingSeq) <= BigInt(currentSeq)` 防乱序；接收成功返回 `true`，丢弃返回 `false`。
   */
  ingestCallbackFrame: (
    frame: CallbackFrame__Output & { readonly nodeId?: string },
    nowMs?: number,
  ) => boolean;
  /** 原子清除指定插件工具执行的实时进度（支持按 `executionId` 与/或 `toolCallId` 清除）。 */
  clearExecution: (params: PluginToolProgressLookup) => void;
  /** 原子清除指定会话（可选按 `nodeId` 限定）下全部实时进度条目。 */
  clearSession: (sessionId: string, nodeId?: string | null) => void;
  /** 节点断连时按 `nodeId` 精准清除该节点的全部实时进度条目。 */
  clearNode: (nodeId: string) => void;
  /** 扫描并清理已超过 `expiresAtMs` 的断流过期条目，返回清理条数。 */
  pruneExpired: (nowMs?: number) => number;
  /** 兼容 `Providers.resetStoreForNode` 约定的节点清理别名（等价于 `clearNode`）。 */
  resetNode: (nodeId: string) => void;
  /** 清空全部节点实时进度并回收所有过期定时器。 */
  reset: () => void;
}

/** 规范化进度分桶节点标识（空值归一化为 `'default'`）。 */
export function normalizeProgressNodeId(nodeId?: string | null): string {
  const clean = (nodeId ?? '').trim();
  return clean || 'default';
}

function isWildcardProgressNodeId(nodeId?: string | null): boolean {
  const clean = (nodeId ?? '').trim();
  return !clean || clean === 'default';
}

function matchesProgressNodeScope(entryNodeId: string, queryNodeId?: string | null): boolean {
  if (isWildcardProgressNodeId(queryNodeId) || isWildcardProgressNodeId(entryNodeId)) {
    return true;
  }
  return normalizeProgressNodeId(entryNodeId) === normalizeProgressNodeId(queryNodeId);
}

/** 构造主索引键 `${nodeId}:${sessionId}:${executionId}`。 */
export function buildPluginProgressExecutionKey(
  nodeId: string | null | undefined,
  sessionId: string,
  executionId: string,
): string {
  return `${normalizeProgressNodeId(nodeId)}:${sessionId.trim()}:${executionId.trim()}`;
}

/** 构造辅助索引键 `${nodeId}:${sessionId}:${toolCallId}`。 */
export function buildPluginProgressToolCallKey(
  nodeId: string | null | undefined,
  sessionId: string,
  toolCallId: string,
): string {
  return `${normalizeProgressNodeId(nodeId)}:${sessionId.trim()}:${toolCallId.trim()}`;
}

/**
 * 从瞬时进度 Store 中按 `(nodeId, sessionId, executionId / toolCallId)` 稳定检索对应进度条目。
 *
 * @remarks
 * 直接返回 Store 内已有条目引用或 `null`，满足 React / Zustand Selector 引用稳定性约束。
 */
export function selectPluginToolProgress(
  state: Pick<PluginToolProgressStoreState, 'byExecutionKey' | 'executionKeyByToolCallKey'>,
  lookup: PluginToolProgressLookup,
): PluginToolProgressEntry | null {
  const sid = (lookup.sessionId ?? '').trim();
  if (!sid) return null;
  const execId = (lookup.executionId ?? '').trim();
  const tcId = (lookup.toolCallId ?? '').trim();
  if (!execId && !tcId) return null;

  const nid = normalizeProgressNodeId(lookup.nodeId);
  if (execId) {
    const direct = state.byExecutionKey[buildPluginProgressExecutionKey(nid, sid, execId)];
    if (direct) return direct;
  }
  if (tcId) {
    const mappedKey = state.executionKeyByToolCallKey[buildPluginProgressToolCallKey(nid, sid, tcId)];
    if (mappedKey && state.byExecutionKey[mappedKey]) {
      return state.byExecutionKey[mappedKey];
    }
  }

  // 对齐 session.store.ts:432：空 nodeId 或 'default' 作为未定节点通配；具体节点也兼容未定节点（'default'）桶
  if (isWildcardProgressNodeId(lookup.nodeId)) {
    let tcFallback: PluginToolProgressEntry | null = null;
    for (const entry of Object.values(state.byExecutionKey)) {
      if (entry.sessionId !== sid) continue;
      if (execId && entry.executionId === execId) return entry;
      if (!tcFallback && tcId && entry.toolCallId === tcId) {
        tcFallback = entry;
      }
    }
    return tcFallback;
  }

  if (execId) {
    const defaultDirect =
      state.byExecutionKey[buildPluginProgressExecutionKey('default', sid, execId)];
    if (defaultDirect) return defaultDirect;
  }
  if (tcId) {
    const defaultMappedKey =
      state.executionKeyByToolCallKey[buildPluginProgressToolCallKey('default', sid, tcId)];
    if (defaultMappedKey && state.byExecutionKey[defaultMappedKey]) {
      return state.byExecutionKey[defaultMappedKey];
    }
  }
  return null;
}

// ==============================
// 私有序号解析与定时器管理
// ==============================

const expiryTimersByKey = new Map<string, ReturnType<typeof setTimeout>>();

function clearExpiryTimer(key: string): void {
  const timer = expiryTimersByKey.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    expiryTimersByKey.delete(key);
  }
}

function clearAllExpiryTimers(): void {
  for (const timer of expiryTimersByKey.values()) {
    clearTimeout(timer);
  }
  expiryTimersByKey.clear();
}

function parseSeqBigInt(seq: unknown): bigint {
  if (typeof seq === 'bigint') return seq >= 0n ? seq : 0n;
  if (typeof seq === 'number' && Number.isFinite(seq) && seq >= 0) {
    return BigInt(Math.floor(seq));
  }
  if (typeof seq === 'string') {
    const trimmed = seq.trim();
    if (/^\d+$/.test(trimmed)) {
      try {
        return BigInt(trimmed);
      } catch {
        return 0n;
      }
    }
  }
  return 0n;
}

function resolveTtlMs(rawTtlMs: number | undefined): number {
  if (typeof rawTtlMs !== 'number' || !Number.isFinite(rawTtlMs) || rawTtlMs <= 0) {
    return DEFAULT_PLUGIN_TOOL_PROGRESS_TTL_MS;
  }
  return Math.max(
    MIN_PLUGIN_TOOL_PROGRESS_TTL_MS,
    Math.min(MAX_PLUGIN_TOOL_PROGRESS_TTL_MS, Math.round(rawTtlMs)),
  );
}

// ==============================
// 导出独立瞬时进度 Store 实例
// ==============================

/**
 * 开放插件工具实时进度独立内存 Store。
 */
export const usePluginToolProgressStore = create<PluginToolProgressStoreState>((set, get) => {
  const removeKeys = (keysToRemove: ReadonlySet<string>) => {
    if (keysToRemove.size === 0) return;
    for (const k of keysToRemove) {
      clearExpiryTimer(k);
    }
    set((prev) => {
      let changed = false;
      const nextByExec: Record<string, PluginToolProgressEntry> = { ...prev.byExecutionKey };
      const nextByTc: Record<string, string> = { ...prev.executionKeyByToolCallKey };

      for (const k of keysToRemove) {
        const entry = nextByExec[k];
        if (!entry) continue;
        changed = true;
        delete nextByExec[k];
        if (entry.toolCallId) {
          const tcKey = buildPluginProgressToolCallKey(entry.nodeId, entry.sessionId, entry.toolCallId);
          if (nextByTc[tcKey] === k) {
            delete nextByTc[tcKey];
          }
        }
      }

      if (!changed) return prev;
      // 同步清理任何悬空指向已移除主键的 toolCallId 辅助索引
      for (const [tcKey, mappedExecKey] of Object.entries(nextByTc)) {
        if (keysToRemove.has(mappedExecKey)) {
          delete nextByTc[tcKey];
        }
      }
      return {
        byExecutionKey: nextByExec,
        executionKeyByToolCallKey: nextByTc,
      };
    });
  };

  return {
    byExecutionKey: {},
    executionKeyByToolCallKey: {},

    ingestCallbackFrame: (frame, nowMs = Date.now()) => {
      if (!frame) return false;
      const rawPayload =
        frame.pluginToolProgress ??
        (frame as unknown as Record<string, unknown>).plugin_tool_progress;
      if (!rawPayload) return false;

      const progress = normalizePluginToolProgressCallback(rawPayload);
      if (!progress) return false;

      const sessionId = (frame.sessionId ?? '').trim();
      if (!sessionId) return false;

      const nodeId = normalizeProgressNodeId(frame.nodeId);
      const executionId = progress.executionId.trim() || progress.toolCallId.trim();
      if (!executionId) return false;

      const toolCallId = progress.toolCallId.trim();
      const execKey = buildPluginProgressExecutionKey(nodeId, sessionId, executionId);

      // 若收到终态阶段帧，直接原子清除既有瞬时进度而非保留为进行态
      if (isTerminalNativeToolPhase(progress.phase)) {
        get().clearExecution({ nodeId, sessionId, executionId, toolCallId });
        return false;
      }

      const existing = get().byExecutionKey[execKey];
      if (existing) {
        const incomingSeq = parseSeqBigInt(progress.seq);
        const currentSeq = parseSeqBigInt(existing.progress.seq);
        if (incomingSeq <= currentSeq) {
          return false;
        }
      }

      const ttlMs = resolveTtlMs(progress.ttlMs);
      const effectiveToolCallId = toolCallId || existing?.toolCallId || '';
      const entry: PluginToolProgressEntry = {
        key: execKey,
        nodeId,
        sessionId,
        turnId: (frame.turnId ?? '').trim() || existing?.turnId || '',
        executionId,
        toolCallId: effectiveToolCallId,
        receivedAtMs: nowMs,
        expiresAtMs: nowMs + ttlMs,
        progress: effectiveToolCallId && !progress.toolCallId
          ? { ...progress, toolCallId: effectiveToolCallId }
          : progress,
      };

      clearExpiryTimer(execKey);
      const timer = setTimeout(() => {
        expiryTimersByKey.delete(execKey);
        const current = get().byExecutionKey[execKey];
        if (current && current.receivedAtMs === entry.receivedAtMs) {
          removeKeys(new Set([execKey]));
        }
      }, ttlMs);
      expiryTimersByKey.set(execKey, timer);

      set((prev) => {
        const nextByExec: Record<string, PluginToolProgressEntry> = {
          ...prev.byExecutionKey,
          [execKey]: entry,
        };
        const nextByTc: Record<string, string> = { ...prev.executionKeyByToolCallKey };
        if (effectiveToolCallId) {
          const tcKey = buildPluginProgressToolCallKey(nodeId, sessionId, effectiveToolCallId);
          nextByTc[tcKey] = execKey;
        }
        return {
          byExecutionKey: nextByExec,
          executionKeyByToolCallKey: nextByTc,
        };
      });

      return true;
    },

    clearExecution: ({ nodeId, sessionId, executionId, toolCallId }) => {
      const cleanExec = (executionId ?? '').trim();
      const cleanTc = (toolCallId ?? '').trim();
      if (!cleanExec && !cleanTc) return;

      const state = get();
      const cleanSid = (sessionId ?? '').trim();
      const hasConcreteNode = !isWildcardProgressNodeId(nodeId);
      const normalizedNode = normalizeProgressNodeId(nodeId);
      const toRemove = new Set<string>();

      if (cleanSid && hasConcreteNode) {
        if (cleanExec) {
          const directKey = buildPluginProgressExecutionKey(normalizedNode, cleanSid, cleanExec);
          if (state.byExecutionKey[directKey]) {
            toRemove.add(directKey);
          }
        }
        if (cleanTc) {
          const tcKey = buildPluginProgressToolCallKey(normalizedNode, cleanSid, cleanTc);
          const mapped = state.executionKeyByToolCallKey[tcKey];
          if (mapped && state.byExecutionKey[mapped]) {
            toRemove.add(mapped);
          }
        }
      }

      // 兜底匹配：未定节点（空或 'default'）通配清除；具体节点未精确命中时兼容清理 'default' 桶
      if (!hasConcreteNode || toRemove.size === 0) {
        for (const entry of Object.values(state.byExecutionKey)) {
          if (cleanSid && entry.sessionId !== cleanSid) continue;
          if (hasConcreteNode && !matchesProgressNodeScope(entry.nodeId, normalizedNode)) continue;
          if ((cleanExec && entry.executionId === cleanExec) || (cleanTc && entry.toolCallId === cleanTc)) {
            toRemove.add(entry.key);
          }
        }
      }

      removeKeys(toRemove);
    },

    clearSession: (sessionId, nodeId) => {
      const cleanSid = sessionId.trim();
      if (!cleanSid) return;
      const state = get();
      const toRemove = new Set<string>();
      for (const entry of Object.values(state.byExecutionKey)) {
        if (entry.sessionId !== cleanSid) continue;
        if (!matchesProgressNodeScope(entry.nodeId, nodeId)) continue;
        toRemove.add(entry.key);
      }
      removeKeys(toRemove);
    },

    clearNode: (nodeId) => {
      const cleanNode = normalizeProgressNodeId(nodeId);
      const state = get();
      const toRemove = new Set<string>();
      for (const entry of Object.values(state.byExecutionKey)) {
        if (entry.nodeId === cleanNode) {
          toRemove.add(entry.key);
        }
      }
      removeKeys(toRemove);
    },

    pruneExpired: (nowMs = Date.now()) => {
      const state = get();
      const toRemove = new Set<string>();
      for (const entry of Object.values(state.byExecutionKey)) {
        if (nowMs >= entry.expiresAtMs) {
          toRemove.add(entry.key);
        }
      }
      removeKeys(toRemove);
      return toRemove.size;
    },

    resetNode: (nodeId) => {
      get().clearNode(nodeId);
    },

    reset: () => {
      clearAllExpiryTimers();
      set({
        byExecutionKey: {},
        executionKeyByToolCallKey: {},
      });
    },
  };
});
