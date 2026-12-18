/**
 * `[Renderer]` 挂载于对话时间轴底部的两栏虚线框会话回顾组件（`design/0067`）。
 *
 * @remarks
 * - 面向全部顶层非归档主会话（不限于 Bamboo），与侧栏悬浮详情共用 `stores/session-recap` 资源；
 * - 仅呈现「当前状况（`done`）」与「下一步（`next`）」两栏，不显示阻塞/风险栏；
 * - 生成完成后在时间轴最下方以温和虚线框呈现两栏要点；一旦用户发送下一句内容或新轮次启动，
 *   虚线框立即消失，且在为新轮次生成新回顾前绝不回闪旧轮次回顾；
 * - 严格遵守 `spec/0007`（面向用户自然中文文案）与 `spec/0008`（100% 语义 Token、无左竖线、
 *   正文 `select-text` 与交互控件 `select-none`、无 `transition-all` / `ease-in`、`m.*` 动效）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  AlertTriangle,
  ChevronDown,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime } from '@/lib/format';
import { resolveVelvetTransition, SPRING_VELVET_CARD } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  observeRecap,
  recapNodeKey,
  type Resource,
  type SessionRecap,
  type SessionRecapStatus,
} from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯显隐判定辅助
// ==============================

/** {@link SessionRecapBar} 组件输入属性。 */
export interface SessionRecapBarProps {
  /** 目标顶层主会话 ID。 */
  readonly sessionId: string;
  /** 回顾框当前是否可见（非 `null`）时的状态回调，供父级同步隐藏空态触发入口。 */
  readonly onVisibilityChange?: (visible: boolean) => void;
  /** 初始是否展开两栏正文，默认 `true`（生成后直接在虚线框内完整呈现当前状况与下一步）。 */
  readonly defaultExpanded?: boolean;
  /** 外层附加类名。 */
  readonly className?: string;
}

/** 时间轴底部虚线回顾框的纯显隐判定输入。 */
export interface TimelineSessionRecapVisibilityInput {
  /** 当前最新回顾正文。 */
  readonly recap: SessionRecap | null | undefined;
  /** 服务端回顾调度与生成状态。 */
  readonly status: SessionRecapStatus | null | undefined;
  /** 是否正处于用户手动触发的刷新/生成中。 */
  readonly refreshing: boolean;
  /** 手动刷新或服务端失败错误文本。 */
  readonly refreshError: string | null | undefined;
  /** 当前会话是否存在运行中回合或首条发送占位。 */
  readonly isTurnRunning: boolean;
  /** 当前已提交时间线的最末回合 ID（用于屏蔽落后于最新轮次的旧回顾回闪）。 */
  readonly lastCommittedTurnId: string;
  /** 用户发送下一句后记录的已隐匿回顾标识键；当新回顾到达或手动刷新时自动解除。 */
  readonly dismissedRecapKey: string | null;
}

/** 时间轴底部虚线回顾框的显隐裁决结果。 */
export interface TimelineSessionRecapVisibility {
  /** 是否渲染虚线回顾框。 */
  readonly visible: boolean;
  /** 是否展示回顾正文（「当前状况」与「下一步」）。 */
  readonly showRecapContent: boolean;
  /** 是否展示刷新/生成中状态。 */
  readonly showGenerating: boolean;
  /** 是否展示失败提示与重试入口。 */
  readonly showFailed: boolean;
}

/** 判断回顾对象是否包含可展示的「当前状况」或「下一步」要点（不包含阻塞栏）。 */
export function hasSessionRecapContent(recap: SessionRecap | null | undefined): boolean {
  if (!recap) return false;
  return recap.done.length > 0 || recap.next.length > 0;
}

/** 为单版回顾构造稳定版本标识键，用于区分旧回顾与新一轮刚生成的回顾。 */
export function buildSessionRecapIdentityKey(recap: SessionRecap | null | undefined): string {
  if (!recap) return '';
  return `${recap.throughTurnId || ''}:${recap.throughSeq || ''}:${recap.generatedUnixMs || ''}`;
}

/**
 * 裁决时间轴底部虚线回顾框的可见性与展示子态。
 *
 * @remarks
 * - 发送下一句后（`isTurnRunning` 为真或当前回顾键命中 `dismissedRecapKey`）立即隐藏；
 * - 若已有新轮次落入 `committedTurns`（`lastCommittedTurnId !== recap.throughTurnId`），
 *   旧轮次回顾保持隐藏，绝不在新轮次完成后的静默等待期内回闪；
 * - 后台静默排期（`SCHEDULED`）与后台自动生成期不提前弹出空框，待生成完成后再直接渲染虚线框；
 * - 用户手动触发刷新（`refreshing === true`）或明确失败时保留即时反馈与重试入口。
 */
export function shouldShowTimelineSessionRecap(
  input: TimelineSessionRecapVisibilityInput,
): TimelineSessionRecapVisibility {
  if (input.isTurnRunning) {
    return {
      visible: false,
      showRecapContent: false,
      showGenerating: false,
      showFailed: false,
    };
  }

  const hasContent = hasSessionRecapContent(input.recap);
  const currentKey = buildSessionRecapIdentityKey(input.recap);
  const isStaleForLatestTurn = Boolean(
    hasContent &&
      input.recap?.throughTurnId &&
      input.lastCommittedTurnId &&
      input.recap.throughTurnId !== input.lastCommittedTurnId,
  );
  const dismissedCurrent = Boolean(
    input.dismissedRecapKey !== null &&
      (currentKey === input.dismissedRecapKey || (!currentKey && input.dismissedRecapKey === '__idle_send__')),
  );

  const showRecapContent = hasContent && !isStaleForLatestTurn && !dismissedCurrent;
  const recapState = input.status?.state ?? 'SESSION_RECAP_STATE_UNSPECIFIED';
  const showGenerating = Boolean(input.refreshing);
  const statusFailed = recapState === 'SESSION_RECAP_STATE_FAILED';
  const showFailed =
    !showGenerating &&
    (Boolean(input.refreshError) || (statusFailed && !dismissedCurrent && !isStaleForLatestTurn));

  return {
    visible: showRecapContent || showGenerating || showFailed,
    showRecapContent,
    showGenerating,
    showFailed,
  };
}

// ==============================
// 私有两栏定义与资源快照类型
// ==============================

const RECAP_COLUMNS = [
  {
    key: 'done',
    label: '当前状况',
    dotClass: 'bg-primary',
    titleClass: 'text-foreground',
  },
  {
    key: 'next',
    label: '下一步',
    dotClass: 'bg-[var(--verdor-lapis)]',
    titleClass: 'text-foreground',
  },
] as const;

type RecapModelSnapshot = ReturnType<Resource['getState']> &
  Pick<Resource, 'refreshNow' | 'clear'>;

// ==============================
// 导出时间轴底部虚线回顾框组件
// ==============================

/**
 * `[Renderer]` 挂载于主对话时间轴最底部的两栏虚线框会话回顾组件。
 */
export const SessionRecapBar: React.FC<SessionRecapBarProps> = ({
  sessionId,
  onVisibilityChange,
  defaultExpanded = true,
  className,
}) => {
  const nodeKey = useConnectionStore(recapNodeKey);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isTurnRunning = useSessionStore((s) =>
    s.activeSessionId === sessionId &&
    (Boolean(s.activeTurn) ||
      s.view.turnStatus === 'TURN_STATUS_RUNNING' ||
      Boolean(s.firstMessageBySession[sessionId])),
  );
  const lastCommittedTurnId = useSessionStore((s) =>
    s.activeSessionId === sessionId && s.committedTurns.length > 0
      ? s.committedTurns[s.committedTurns.length - 1]!.turnId
      : '',
  );
  const userSendScrollNonce = useSessionStore((s) =>
    s.activeSessionId === sessionId ? s.userSendScrollNonce : 0,
  );

  const [model, setModel] = React.useState<RecapModelSnapshot | null>(null);
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [dismissedRecapKey, setDismissedRecapKey] = React.useState<string | null>(null);

  const prevSessionIdRef = React.useRef(sessionId);
  const prevSendNonceRef = React.useRef(userSendScrollNonce);
  const latestRecapKeyRef = React.useRef('');

  React.useEffect(() => {
    setExpanded(defaultExpanded);
    setDismissedRecapKey(null);
    setModel(null);
    prevSessionIdRef.current = sessionId;
    prevSendNonceRef.current = useSessionStore.getState().activeSessionId === sessionId
      ? useSessionStore.getState().userSendScrollNonce
      : 0;
    return observeRecap(sessionId, (resource) => {
      setModel({
        ...resource.getState(),
        refreshNow: resource.refreshNow,
        clear: resource.clear,
      });
    });
  }, [defaultExpanded, nodeKey, sessionId]);

  const recap = model?.recap ?? null;
  const currentRecapKey = buildSessionRecapIdentityKey(recap);
  latestRecapKeyRef.current = currentRecapKey;

  const isSameSession = prevSessionIdRef.current === sessionId;
  const pendingSendDismiss = isSameSession && userSendScrollNonce > prevSendNonceRef.current;
  const effectiveDismissedRecapKey = pendingSendDismiss
    ? currentRecapKey || '__idle_send__'
    : model?.refreshing
      ? null
      : dismissedRecapKey !== null && currentRecapKey && currentRecapKey !== dismissedRecapKey
        ? null
        : dismissedRecapKey;

  // 用户在当前会话发送下一句内容时，立即隐匿当前回顾虚线框，不等后端流帧往返。
  React.useEffect(() => {
    if (prevSessionIdRef.current === sessionId && userSendScrollNonce > prevSendNonceRef.current) {
      setDismissedRecapKey(latestRecapKeyRef.current || '__idle_send__');
    }
    prevSessionIdRef.current = sessionId;
    prevSendNonceRef.current = userSendScrollNonce;
  }, [sessionId, userSendScrollNonce]);

  // 当新一代回顾到达（标识键变化）或用户主动手动刷新时，解除先前的发送隐匿态。
  React.useEffect(() => {
    if (model?.refreshing) {
      setDismissedRecapKey(null);
      return;
    }
    if (dismissedRecapKey !== null && currentRecapKey && currentRecapKey !== dismissedRecapKey) {
      setDismissedRecapKey(null);
    }
  }, [currentRecapKey, dismissedRecapKey, model?.refreshing]);

  const visibility = shouldShowTimelineSessionRecap({
    recap,
    status: model?.status ?? null,
    refreshing: Boolean(model?.refreshing),
    refreshError: model?.refreshError ?? null,
    isTurnRunning,
    lastCommittedTurnId,
    dismissedRecapKey: effectiveDismissedRecapKey,
  });

  const visible = Boolean(model && visibility.visible);

  React.useEffect(() => {
    onVisibilityChange?.(visible);
  }, [onVisibilityChange, visible]);

  if (!visible || !model) {
    return null;
  }

  const { showRecapContent, showGenerating, showFailed } = visibility;
  const failureMessage =
    model.refreshError || model.status?.errorMessage || '对话回顾生成失败，请稍后重试';
  const previewText = showRecapContent
    ? recap!.done[0] || recap!.next[0] || ''
    : showGenerating
      ? '正在整理对话回顾…'
      : failureMessage;

  const generatedUnixMs = Number(recap?.generatedUnixMs ?? 0);
  const generatedDate =
    Number.isFinite(generatedUnixMs) && generatedUnixMs > 0 ? new Date(generatedUnixMs) : null;

  const collapseMotionClass =
    resolvedMotionMode === 'off'
      ? ''
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[grid-template-rows,opacity] duration-200 ease-out';

  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD);

  const handleToggleExpand = () => {
    if (!showRecapContent) return;
    setExpanded((prev) => !prev);
  };

  const handleRefreshNow = () => {
    setDismissedRecapKey(null);
    void model.refreshNow();
  };

  return (
    <m.div
      data-slot="session-recap-bar"
      data-presentation="timeline-footer-dashed"
      data-recap-state={
        showGenerating
          ? 'generating'
          : showFailed
            ? 'failed'
            : showRecapContent
              ? 'ready'
              : 'idle'
      }
      initial={resolvedMotionMode === 'full' ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={cardTransition}
      className={cn('mt-4 mb-1 w-full select-none', className)}
    >
      <div
        data-slot="session-recap-dashed-frame"
        className="w-full rounded-xl border border-dashed border-border/80 bg-secondary/25 px-3.5 py-2.5"
      >
        {/* 顶行：标题、元信息与轻量操作 */}
        <div
          data-slot="session-recap-summary-row"
          className="flex min-h-6 items-center justify-between gap-2"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {showGenerating ? (
              <Loader2
                className="size-3.5 shrink-0 animate-spin text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : showFailed && !showRecapContent ? (
              <AlertTriangle
                className="size-3.5 shrink-0 text-destructive"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <FileText
                className="size-3.5 shrink-0 text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}

            <span className="shrink-0 text-[12px] font-medium text-foreground">对话回顾</span>

            {!showRecapContent || !expanded ? (
              previewText ? (
                <span
                  data-slot="session-recap-preview-text"
                  className={cn(
                    'min-w-0 flex-1 truncate text-[12px]',
                    showFailed && !showRecapContent ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {previewText}
                </span>
              ) : null
            ) : (
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                {recap!.partial ? <span className="shrink-0">最近几轮</span> : null}
                {generatedDate ? (
                  <time
                    dateTime={generatedDate.toISOString()}
                    className="truncate tabular-nums"
                  >
                    {recap!.partial ? '· ' : ''}
                    {formatRelativeTime(generatedUnixMs)} 更新
                  </time>
                ) : null}
              </div>
            )}

            {showRecapContent && !expanded ? (
              <span
                data-slot="session-recap-counts"
                className="hidden shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums sm:inline-flex"
              >
                <span>当前状况 {recap!.done.length}</span>
                <span aria-hidden="true">·</span>
                <span>下一步 {recap!.next.length}</span>
              </span>
            ) : null}

            {showRecapContent && showGenerating ? (
              <span
                data-slot="session-recap-inline-status"
                className="shrink-0 rounded-sm bg-primary/12 px-1.5 py-0.5 text-[10.5px] font-medium text-primary"
              >
                正在更新…
              </span>
            ) : showRecapContent && showFailed ? (
              <span
                data-slot="session-recap-inline-status"
                className="shrink-0 rounded-sm bg-destructive/12 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive"
              >
                更新失败
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {showFailed ? (
              <button
                type="button"
                data-slot="session-recap-retry-btn"
                disabled={showGenerating || model.clearing}
                onClick={handleRefreshNow}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-destructive tx-fast hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>重试</span>
              </button>
            ) : (
              <button
                type="button"
                data-slot="session-recap-refresh-btn"
                aria-label="刷新对话回顾"
                disabled={showGenerating || model.clearing}
                onClick={handleRefreshNow}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('size-3', showGenerating && 'animate-spin')}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>刷新</span>
              </button>
            )}

            {showRecapContent ? (
              <>
                <button
                  type="button"
                  data-slot="session-recap-clear-btn"
                  aria-label="清除对话回顾"
                  disabled={model.clearing}
                  onClick={() => void model.clear()}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{model.clearing ? '清除中…' : '清除'}</span>
                </button>

                <button
                  type="button"
                  data-slot="session-recap-toggle-btn"
                  aria-expanded={expanded}
                  onClick={handleToggleExpand}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  <span>{expanded ? '收起' : '展开'}</span>
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-150 ease-out',
                      expanded && 'rotate-180',
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* 两栏主体：当前状况 + 下一步（默认展开，支持零弹跳 CSS Grid 0fr <-> 1fr 收起） */}
        {showRecapContent ? (
          <div
            data-slot="session-recap-collapse"
            data-expanded={expanded ? 'true' : 'false'}
            aria-hidden={!expanded}
            className={cn(
              'grid',
              collapseMotionClass,
              expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="overflow-hidden">
              <div data-slot="session-recap-body" className="space-y-2 pt-2.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {RECAP_COLUMNS.map((col) => {
                    const items = recap![col.key];
                    return (
                      <div
                        key={col.key}
                        data-slot={`session-recap-col-${col.key}`}
                        className="min-w-0 rounded-lg bg-background/60 px-3 py-2"
                      >
                        <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium">
                          <span
                            aria-hidden="true"
                            className={cn('size-1.5 shrink-0 rounded-full', col.dotClass)}
                          />
                          <span className={col.titleClass}>{col.label}</span>
                          <span className="font-mono text-[10.5px] font-normal text-muted-foreground tabular-nums">
                            {items.length}
                          </span>
                        </div>
                        {items.length > 0 ? (
                          <ul className="select-text space-y-1 text-[12px] leading-relaxed text-foreground/90">
                            {items.map((item, idx) => (
                              <li key={idx} className="break-words pl-2.5 -indent-2.5">
                                <span
                                  aria-hidden="true"
                                  className="mr-1.5 text-muted-foreground/75"
                                >
                                  •
                                </span>
                                {item}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11.5px] text-muted-foreground/75">暂无</p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {showFailed ? (
                  <p role="alert" className="text-[11.5px] text-destructive">
                    {failureMessage}
                  </p>
                ) : null}

                {model.failed ? (
                  <p role="alert" className="text-[11.5px] text-destructive">
                    未能清除回顾，请重试。
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </m.div>
  );
};
SessionRecapBar.displayName = 'SessionRecapBar';
