/**
 * `[Renderer]` 对话时间线上方的全引擎可折叠会话回顾轻条组件（`design/0067`）。
 *
 * @remarks
 * - 面向全部顶层非归档主会话（不限于 Bamboo），与侧栏悬浮详情共用 `stores/session-recap` 资源；
 * - 无回顾且处于空闲态时严格返回 `null`（零高度不占位）；
 * - 默认呈现单行紧凑摘要条，点击采用 CSS Grid `0fr ↔ 1fr`（`duration-200 ease-out`）平滑展开三栏
 *   「已完成」「下一步」「阻塞/风险」，附定位来源轮次、立即刷新与清除操作；
 * - 严格遵守 `spec/0007`（面向用户自然中文文案）与 `spec/0008`（100% 语义 Token、无左竖线、
 *   正文 `select-text` 与交互控件 `select-none`、无 `transition-all` / `ease-in`）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  CornerDownRight,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  observeRecap,
  recapNodeKey,
  type Resource,
  type SessionRecap,
} from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯判定辅助
// ==============================

/** {@link SessionRecapBar} 组件输入属性。 */
export interface SessionRecapBarProps {
  /** 目标顶层主会话 ID。 */
  readonly sessionId: string;
  /** 与对话正文走廊对齐的最大宽度样式。 */
  readonly maxWidthStyle?: React.CSSProperties;
  /** 外层容器附加样式（如右侧悬浮看板预留右内距）。 */
  readonly containerStyle?: React.CSSProperties;
  /** 回顾条当前是否可见（非 `null`）时的状态回调，供父级同步隐藏空态触发入口。 */
  readonly onVisibilityChange?: (visible: boolean) => void;
  /** 初始是否展开三栏详情，默认 `false`（紧凑折叠态）。 */
  readonly defaultExpanded?: boolean;
}

/** 判断回顾对象是否包含至少一条可展示的正文条目。 */
export function hasSessionRecapContent(recap: SessionRecap | null | undefined): boolean {
  if (!recap) return false;
  return recap.done.length > 0 || recap.next.length > 0 || recap.blockers.length > 0;
}

// ==============================
// 私有三栏定义与回合定位辅助
// ==============================

const RECAP_COLUMNS = [
  {
    key: 'done',
    label: '已完成',
    dotClass: 'bg-primary',
    titleClass: 'text-foreground',
  },
  {
    key: 'next',
    label: '下一步',
    dotClass: 'bg-[var(--verdor-lapis)]',
    titleClass: 'text-foreground',
  },
  {
    key: 'blockers',
    label: '阻塞/风险',
    dotClass: 'bg-amber',
    titleClass: 'text-foreground',
  },
] as const;

type RecapModelSnapshot = ReturnType<Resource['getState']> &
  Pick<Resource, 'refreshNow' | 'clear'>;

function locateRecapTurn(turnId: string): boolean {
  if (typeof document === 'undefined') return false;
  const turns = document.querySelectorAll<HTMLElement>(
    '[data-slot="chat-timeline"] [data-turn-id]',
  );
  const target = Array.from(turns).find((item) => item.dataset.turnId === turnId);
  target?.scrollIntoView({ block: 'center' });
  return Boolean(target);
}

// ==============================
// 导出对话顶部可折叠回顾条组件
// ==============================

/**
 * `[Renderer]` 挂载于主对话时间线上方的可折叠会话回顾条。
 */
export const SessionRecapBar: React.FC<SessionRecapBarProps> = ({
  sessionId,
  maxWidthStyle,
  containerStyle,
  onVisibilityChange,
  defaultExpanded = false,
}) => {
  const nodeKey = useConnectionStore(recapNodeKey);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const [model, setModel] = React.useState<RecapModelSnapshot | null>(null);
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [missingTurn, setMissingTurn] = React.useState('');

  React.useEffect(() => {
    setExpanded(defaultExpanded);
    setMissingTurn('');
    setModel(null);
    return observeRecap(sessionId, (resource) => {
      setModel({
        ...resource.getState(),
        refreshNow: resource.refreshNow,
        clear: resource.clear,
      });
    });
  }, [defaultExpanded, nodeKey, sessionId]);

  const recap = model?.recap ?? null;
  const hasRecap = hasSessionRecapContent(recap);
  const recapState = model?.status?.state ?? 'SESSION_RECAP_STATE_UNSPECIFIED';
  const isScheduled = recapState === 'SESSION_RECAP_STATE_SCHEDULED';
  const isGenerating = Boolean(model?.refreshing) || recapState === 'SESSION_RECAP_STATE_GENERATING';
  const isFailed =
    !isGenerating &&
    (recapState === 'SESSION_RECAP_STATE_FAILED' || Boolean(model?.refreshError));
  const visible = hasRecap || isScheduled || isGenerating || isFailed;

  React.useEffect(() => {
    onVisibilityChange?.(visible);
  }, [onVisibilityChange, visible]);

  const turnId = recap?.throughTurnId ?? '';
  const turnIndex = useSessionStore((s) =>
    s.activeSessionId === sessionId && !s.view.hasMoreMessages && turnId
      ? s.committedTurns.findIndex((turn) => turn.turnId === turnId)
      : -1,
  );

  if (!visible || !model) {
    return null;
  }

  const failureMessage =
    model.refreshError || model.status?.errorMessage || '对话回顾生成失败，请稍后重试';
  const previewText = hasRecap
    ? recap!.next[0] || recap!.done[0] || recap!.blockers[0] || ''
    : isGenerating
      ? '正在整理对话回顾…'
      : isScheduled
        ? '即将整理对话回顾…'
        : failureMessage;

  const generatedUnixMs = Number(recap?.generatedUnixMs ?? 0);
  const generatedDate = Number.isFinite(generatedUnixMs) && generatedUnixMs > 0
    ? new Date(generatedUnixMs)
    : null;
  const locateLabel = turnIndex >= 0 ? `定位到第 ${turnIndex + 1} 轮` : '定位到对应轮次';

  const collapseMotionClass =
    resolvedMotionMode === 'off'
      ? ''
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[grid-template-rows,opacity] duration-200 ease-out';

  const handleToggleExpand = () => {
    if (!hasRecap) return;
    setExpanded((prev) => !prev);
  };

  return (
    <div
      data-slot="session-recap-bar"
      data-recap-state={
        isGenerating
          ? 'generating'
          : isScheduled
            ? 'scheduled'
            : isFailed
              ? 'failed'
              : hasRecap
                ? 'ready'
                : 'idle'
      }
      style={containerStyle}
      className="w-full shrink-0 px-4 pt-2 pb-1 select-none"
    >
      <div
        style={maxWidthStyle}
        className="mx-auto w-full rounded-lg border border-border/65 bg-secondary/40 px-3 py-1.5"
      >
        {/* 单行紧凑摘要条 */}
        <div
          data-slot="session-recap-summary-row"
          className="flex min-h-7 items-center justify-between gap-2"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isGenerating ? (
              <Loader2
                className="size-3.5 shrink-0 animate-spin text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : isScheduled && !hasRecap ? (
              <Clock
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : isFailed && !hasRecap ? (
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

            {previewText ? (
              <span
                data-slot="session-recap-preview-text"
                className={cn(
                  'min-w-0 flex-1 truncate text-[12px]',
                  isFailed && !hasRecap ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {previewText}
              </span>
            ) : null}

            {hasRecap ? (
              <span
                data-slot="session-recap-counts"
                className="hidden shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums sm:inline-flex"
              >
                <span>已完成 {recap!.done.length}</span>
                <span aria-hidden="true">·</span>
                <span>下一步 {recap!.next.length}</span>
                {recap!.blockers.length > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber">阻塞 {recap!.blockers.length}</span>
                  </>
                ) : null}
              </span>
            ) : null}

            {hasRecap && isGenerating ? (
              <span
                data-slot="session-recap-inline-status"
                className="shrink-0 rounded-sm bg-primary/12 px-1.5 py-0.5 text-[10.5px] font-medium text-primary"
              >
                正在更新…
              </span>
            ) : hasRecap && isScheduled ? (
              <span
                data-slot="session-recap-inline-status"
                className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
              >
                即将更新
              </span>
            ) : hasRecap && isFailed ? (
              <span
                data-slot="session-recap-inline-status"
                className="shrink-0 rounded-sm bg-destructive/12 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive"
              >
                更新失败
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isFailed ? (
              <button
                type="button"
                data-slot="session-recap-retry-btn"
                disabled={isGenerating || model.clearing}
                onClick={() => void model.refreshNow()}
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
                disabled={isGenerating || model.clearing}
                onClick={() => void model.refreshNow()}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('size-3', isGenerating && 'animate-spin')}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>刷新</span>
              </button>
            )}

            {hasRecap ? (
              <button
                type="button"
                data-slot="session-recap-toggle-btn"
                aria-expanded={expanded}
                onClick={handleToggleExpand}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-foreground tx-fast hover:bg-accent"
              >
                <span>{expanded ? '收起' : '展开'}</span>
                <ChevronDown
                  className={cn(
                    'size-3.5 text-muted-foreground transition-transform duration-150 ease-out',
                    expanded && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            ) : null}
          </div>
        </div>

        {/* 展开态：CSS Grid 0fr -> 1fr 三栏详情与操作行 */}
        {hasRecap ? (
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
              <div data-slot="session-recap-body" className="space-y-3 pt-2.5 pb-1">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {RECAP_COLUMNS.map((col) => {
                    const items = recap![col.key];
                    return (
                      <div
                        key={col.key}
                        data-slot={`session-recap-col-${col.key}`}
                        className="min-w-0 rounded-md bg-background/60 px-2.5 py-2"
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

                {/* 元信息与操作栏 */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    <span>{recap!.partial ? '最近几轮' : '截至来源回合'}</span>
                    {generatedDate ? (
                      <time dateTime={generatedDate.toISOString()} className="tabular-nums">
                        · {formatRelativeTime(generatedUnixMs)} 更新
                      </time>
                    ) : null}
                    {isFailed ? (
                      <span role="alert" className="text-destructive">
                        · {failureMessage}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {turnId ? (
                      <button
                        type="button"
                        data-slot="session-recap-locate-btn"
                        tabIndex={expanded ? 0 : -1}
                        onClick={() => setMissingTurn(locateRecapTurn(turnId) ? '' : turnId)}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-primary tx-fast hover:bg-primary/10"
                      >
                        <CornerDownRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>{locateLabel}</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      data-slot="session-recap-panel-refresh-btn"
                      tabIndex={expanded ? 0 : -1}
                      disabled={isGenerating || model.clearing}
                      onClick={() => void model.refreshNow()}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw
                        className={cn('size-3', isGenerating && 'animate-spin')}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span>{isGenerating ? '更新中…' : '刷新'}</span>
                    </button>

                    <button
                      type="button"
                      data-slot="session-recap-clear-btn"
                      tabIndex={expanded ? 0 : -1}
                      disabled={model.clearing}
                      onClick={() => void model.clear()}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{model.clearing ? '清除中…' : '清除'}</span>
                    </button>
                  </div>
                </div>

                {turnId && missingTurn === turnId ? (
                  <p role="status" className="text-[11.5px] text-muted-foreground">
                    请先向上滚动，加载较早的对话。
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
    </div>
  );
};
SessionRecapBar.displayName = 'SessionRecapBar';
