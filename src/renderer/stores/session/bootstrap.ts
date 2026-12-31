/**
 * `[Renderer]` 会话流式冷启动执行器与 `UNIMPLEMENTED` 降级适配器。
 *
 * @remarks
 * 统一封装：
 * 1. 调用 {@link VerdorClient.createSessionStreamStart} 并订阅 {@link VerdorClient.onSessionBootstrapFrame}；
 * 2. 将服务端 {@link BootstrapStepEvent__Output} 按 `phase` 原地去重归约为 {@link BootstrapStepItem}；
 * 3. 当远端或旧版 Preload 返回 `UNIMPLEMENTED` 时，自动透明降级为一元 `createSession(req)`，
 *    并仅产出单一诚实等待节点（`fallback_create`），绝不编造虚假子步骤；
 * 4. 严格隔离请求代次与主动取消（`cancel()` 穿透调用 `createSessionStreamCancel`）。
 */

import {
  deserializeStructuredIpcError,
  extractStructuredErrorInfo,
  normalizeSessionSummary,
  type BootstrapAuthRequiredEvent__Output,
  type BootstrapStepEvent__Output,
  type CreateSessionInput,
  type SessionSummary__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import type { BootstrapStepItem, BootstrapStepRuntimeStatus } from './types';

// ==============================
// 导出状态归约与流式运行接口
// ==============================

/** 结构化解析建会引导步骤的阶段类别（识别 `temp_clone:<alias>` 与 `worktree_create`，`design/0105`）。 */
export type ParsedBootstrapPhase =
  | { readonly kind: 'temp_clone'; readonly alias: string }
  | { readonly kind: 'worktree_create'; readonly target: string }
  | { readonly kind: 'standard'; readonly phase: string };

/**
 * 解析服务端推送的 `BootstrapStepEvent.phase`，支持动态后缀阶段（如 `temp_clone:<alias>`）。
 */
export function parseBootstrapPhase(phase: string, target = ''): ParsedBootstrapPhase {
  const cleanPhase = (phase ?? '').trim();
  const cleanTarget = (target ?? '').trim();
  if (cleanPhase === 'temp_clone' || cleanPhase.startsWith('temp_clone:')) {
    const suffix = cleanPhase.startsWith('temp_clone:')
      ? cleanPhase.slice('temp_clone:'.length).trim()
      : '';
    return {
      kind: 'temp_clone',
      alias: suffix || cleanTarget,
    };
  }
  if (cleanPhase === 'worktree_create' || cleanPhase.startsWith('worktree_create:')) {
    const suffix = cleanPhase.startsWith('worktree_create:')
      ? cleanPhase.slice('worktree_create:'.length).trim()
      : '';
    return {
      kind: 'worktree_create',
      target: suffix || cleanTarget,
    };
  }
  return { kind: 'standard', phase: cleanPhase };
}

/**
 * 判别错误是否表示服务端/Preload 未实现流式建会（`UNIMPLEMENTED`）。
 */
export function isBootstrapStreamUnimplementedError(
  errorCode?: string,
  errorMessage?: string,
): boolean {
  const code = (errorCode ?? '').trim().toUpperCase();
  if (code === 'UNIMPLEMENTED') return true;
  const msg = (errorMessage ?? '').toUpperCase();
  return msg.includes('UNIMPLEMENTED') || msg.includes('UNKNOWN METHOD') || msg.includes('HTTP 404') || msg.includes('HTTP 501');
}

function mapProtoStepStatus(raw: BootstrapStepEvent__Output['status'] | number | string): BootstrapStepRuntimeStatus {
  switch (String(raw)) {
    case 'BOOTSTRAP_STEP_STATUS_COMPLETED':
    case '2':
      return 'completed';
    case 'BOOTSTRAP_STEP_STATUS_SKIPPED':
    case '3':
      return 'skipped';
    case 'BOOTSTRAP_STEP_STATUS_FAILED':
    case '4':
      return 'failed';
    case 'BOOTSTRAP_STEP_STATUS_RUNNING':
    case '1':
    default:
      return 'running';
  }
}

/**
 * 将服务端推送的 `BootstrapStepEvent` 按 `phase` 合并更新进当前步骤数组（同 `phase` 原地刷新）。
 */
export function upsertBootstrapStep(
  prev: readonly BootstrapStepItem[],
  ev: BootstrapStepEvent__Output,
  nowMs = Date.now(),
): BootstrapStepItem[] {
  const phase = ev.phase.trim() || 'project_projection';
  const status = mapProtoStepStatus(ev.status);
  if (status === 'skipped') {
    return prev.filter((item) => item.phase !== phase);
  }

  const parsedDuration = Number(ev.durationMs || 0);
  const errorReason = ev.errorReason?.trim() || undefined;
  const errorMetadata =
    ev.errorMetadata && Object.keys(ev.errorMetadata).length > 0
      ? { ...ev.errorMetadata }
      : undefined;
  const idx = prev.findIndex((item) => item.phase === phase);
  if (idx >= 0) {
    const existing = prev[idx];
    const nextDuration =
      Number.isFinite(parsedDuration) && parsedDuration > 0
        ? parsedDuration
        : status === 'completed' || status === 'failed'
          ? Math.max(0, nowMs - existing.startedAtMs)
          : existing.durationMs;
    const updated: BootstrapStepItem = {
      ...existing,
      status,
      target: ev.target.trim() || existing.target,
      detail: ev.detail.trim(),
      durationMs: nextDuration,
      ...(ev.errorMessage.trim() ? { errorMessage: ev.errorMessage.trim() } : {}),
      ...(errorReason ? { errorReason } : {}),
      ...(errorMetadata ? { errorMetadata } : {}),
    };
    return prev.map((item, i) => (i === idx ? updated : item));
  }

  const created: BootstrapStepItem = {
    id: `bs-${phase}`,
    phase,
    status,
    target: ev.target.trim(),
    detail: ev.detail.trim(),
    durationMs: Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 0,
    startedAtMs: nowMs,
    ...(ev.errorMessage.trim() ? { errorMessage: ev.errorMessage.trim() } : {}),
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
  };
  return [...prev, created];
}

/**
 * 发起流式建会并在回调中投递步骤更新、授权中断、降级标记与最终就绪会话摘要。
 */
export interface StartSessionBootstrapHandlers {
  /** 每次步骤增量更新时回调最新步骤列表。 */
  readonly onStepsChange: (steps: readonly BootstrapStepItem[], isFallback: boolean) => void;
  /** 收到 `BootstrapAuthRequiredEvent` 时回调（不触发 `onError`）。 */
  readonly onAuthRequired: (ev: BootstrapAuthRequiredEvent__Output) => void;
  /** 收到 `BootstrapReadyEvent`（或降级 `createSession` 成功）时回调。 */
  readonly onReady: (session: SessionSummary__Output, isFallback: boolean) => void;
  /** 非授权类的不可恢复错误时回调。 */
  readonly onError: (error: Error) => void;
}

/**
 * 运行一次带自动 `UNIMPLEMENTED` 降级保护的流式冷启动建会任务，返回同步可调用的 `cancel()` 句柄。
 */
export function runSessionBootstrapStream(
  input: CreateSessionInput,
  handlers: StartSessionBootstrapHandlers,
  targetNodeId?: string,
): { cancel: () => void } {
  const baseClient = getVerdorClient();
  const cleanNodeId = (targetNodeId ?? '').trim();
  const client =
    cleanNodeId && typeof baseClient.forNode === 'function'
      ? baseClient.forNode(cleanNodeId)
      : baseClient;
  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `bs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let cancelled = false;
  let settled = false;
  let isFallback = false;
  let steps: BootstrapStepItem[] = [];
  let unsubFrame: (() => void) | null = null;
  let startedOnServer = false;

  const cleanupListener = () => {
    if (unsubFrame) {
      unsubFrame();
      unsubFrame = null;
    }
  };

  const triggerFallbackUnary = async () => {
    if (cancelled || settled) return;
    isFallback = true;
    const startedAt = Date.now();
    steps = [
      {
        id: 'bs-fallback_create',
        phase: 'fallback_create',
        status: 'running',
        target: '',
        detail: '',
        durationMs: 0,
        startedAtMs: startedAt,
      },
    ];
    handlers.onStepsChange(steps, true);

    try {
      const created = normalizeSessionSummary(await client.createSession(input));
      if (cancelled || settled) {
        // 一元建会在途期间若用户已取消/切走，异步回收孤儿会话防脏残留。
        if (created.sessionId && typeof client.deleteSession === 'function') {
          void client.deleteSession({ sessionId: created.sessionId }).catch(() => {});
        }
        return;
      }
      if (!created.sessionId.trim()) {
        throw new Error('CreateSession 返回空的会话标识');
      }
      settled = true;
      steps = [
        {
          ...steps[0],
          status: 'completed',
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      ];
      handlers.onStepsChange(steps, true);
      handlers.onReady(created, true);
    } catch (err) {
      if (cancelled || settled) return;
      settled = true;
      const errObj = err instanceof Error ? err : new Error(String(err));
      const structuredInfo = extractStructuredErrorInfo(errObj);
      steps = [
        {
          ...steps[0],
          status: 'failed',
          durationMs: Math.max(0, Date.now() - startedAt),
          errorMessage: errObj.message,
          ...(structuredInfo?.reason ? { errorReason: structuredInfo.reason } : {}),
          ...(structuredInfo?.metadata ? { errorMetadata: structuredInfo.metadata } : {}),
        },
      ];
      handlers.onStepsChange(steps, true);
      handlers.onError(errObj);
    }
  };

  if (
    typeof client.createSessionStreamStart !== 'function' ||
    typeof client.onSessionBootstrapFrame !== 'function'
  ) {
    void triggerFallbackUnary();
    return {
      cancel: () => {
        cancelled = true;
        cleanupListener();
      },
    };
  }

  unsubFrame = client.onSessionBootstrapFrame((envelope) => {
    if (cancelled || settled || envelope.requestId !== requestId) {
      return;
    }

    if (envelope.frame) {
      const { frame } = envelope;
      if (frame.step) {
        steps = upsertBootstrapStep(steps, frame.step);
        handlers.onStepsChange(steps, false);
        return;
      }
      if (frame.authRequired) {
        settled = true;
        cleanupListener();
        handlers.onAuthRequired(frame.authRequired);
        return;
      }
      if (frame.ready) {
        const normalized = normalizeSessionSummary(frame.ready.session);
        if (!normalized.sessionId.trim()) {
          settled = true;
          cleanupListener();
          handlers.onError(new Error('会话就绪事件缺少有效的会话标识'));
          return;
        }
        settled = true;
        cleanupListener();
        handlers.onReady(normalized, false);
        return;
      }
    }

    if (envelope.done) {
      cleanupListener();
      if (isBootstrapStreamUnimplementedError(envelope.errorCode, envelope.error)) {
        void triggerFallbackUnary();
        return;
      }
      if (envelope.error && envelope.errorCode !== 'CANCELLED') {
        settled = true;
        const restored = deserializeStructuredIpcError(new Error(envelope.error));
        handlers.onError(Object.assign(restored, { code: envelope.errorCode }));
      } else if (!settled && !cancelled) {
        settled = true;
        handlers.onError(new Error('会话引导流提前结束，未返回就绪确认'));
      }
    }
  });

  void client
    .createSessionStreamStart(input, requestId)
    .then(() => {
      startedOnServer = true;
      if (cancelled && typeof client.createSessionStreamCancel === 'function') {
        void client.createSessionStreamCancel(requestId).catch(() => {});
      }
    })
    .catch((err) => {
      if (cancelled || settled) return;
      cleanupListener();
      const msg = err instanceof Error ? err.message : String(err);
      if (isBootstrapStreamUnimplementedError(undefined, msg)) {
        void triggerFallbackUnary();
        return;
      }
      settled = true;
      handlers.onError(err instanceof Error ? err : new Error(msg));
    });

  return {
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      cleanupListener();
      if (startedOnServer && typeof client.createSessionStreamCancel === 'function') {
        void client.createSessionStreamCancel(requestId).catch(() => {});
      } else if (typeof client.createSessionStreamCancel === 'function') {
        // 即使 start Promise 尚未解析，主进程或 Web 侧可能已登记该 requestId，仍尽力发一次取消。
        void client.createSessionStreamCancel(requestId).catch(() => {});
      }
    },
  };
}
