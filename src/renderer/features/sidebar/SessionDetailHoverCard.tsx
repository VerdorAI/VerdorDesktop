/**
 * `[Renderer]` 侧边栏单条会话卡片的悬浮详情卡（`Z-30`，对应 `design/0027`）。
 *
 * @remarks
 * 遵循视觉分层纪律：
 * - 悬停防抖 `320ms` 展开、离开宽限 `160ms`，允许鼠标移入卡片查看长项目列表或点击「编辑对话…」；
 * - 当 `disabled` 为 `true`、右键上下文菜单开启或「编辑对话」弹窗打开时立即隐藏并禁止触发，绝不叠层冲突；
 * - 完整展示会话标题、书脊状态色与中文释义、相对时间、全部多选关联项目（空态显「自由对话 · 未关联项目」）、
 *   全量标签列表（对 `origin === 'TAG_ORIGIN_AI'` 柔和展示低对比度 `AI 标注` 小标与归因提示）及当前模型名称。
 */

import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { Cpu, FolderGit2, GitBranch, MessageSquare, Pencil } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import {
  HoverCardOverlayContent,
  useHoverCardOverlayBridge,
} from '@/components/ui/OverlayPortalHoverSurface';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { StatusMicroBadge, type StatusMicroBadgeProps } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { extractProjectName, formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { type SidebarSessionIndicator, useUiStore } from '@/stores/ui.store';
import { SessionRecapCard } from './SessionRecapCard';
import { parseSessionTimestamp, type SidebarStatusSection } from './projectTreeHelpers';
import {
  bindSessionHoverIntent,
  DETAIL_CLOSE_DELAY_MS,
  DETAIL_OPEN_DELAY_MS,
  type SessionHoverTarget,
} from './sessionHoverIntent';
import { resolveTagColorOption, resolveTagIcon } from './tagRegistry';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SessionDetailHoverCard} 组件属性。
 */
export interface SessionDetailHoverCardProps {
  /** 当前会话摘要对象。 */
  session: SessionSummary__Output;
  /** 经别名解析后的完整对话标题。 */
  displayTitle: string;
  /** 侧边栏互斥状态指示器。 */
  indicator: SidebarSessionIndicator;
  /** 看板任务结束态比侧边栏的空闲态更具体。 */
  statusOverride?: IndicatorDetailMeta;
  side?: 'left' | 'right';
  taskMeta?: string;
  /** 外部禁用开关（如右键菜单打开时传入 `true` 立即收起并阻止弹出）。 */
  disabled?: boolean;
  /** 独立使用时的触发元素；会话列表传入已停稳的锚点，不为每一行挂载 Trigger。 */
  children?: React.ReactNode;
  hover?: {
    anchor: HTMLElement;
    hold: () => void;
    leave: () => void;
    reset: () => void;
  };
}

// ==============================
// 私有常量与状态视觉映射
// ==============================

interface IndicatorDetailMeta {
  readonly label: string;
  readonly tone: NonNullable<StatusMicroBadgeProps['tone']>;
  readonly dotClassName: string;
}

const INDICATOR_DETAIL_STYLE: Readonly<
  Record<SidebarSessionIndicator, Omit<IndicatorDetailMeta, 'label'>>
> = {
  approval_needed: {
    tone: 'amber',
    dotClassName: 'bg-[var(--verdor-amber)]',
  },
  running: {
    tone: 'primary',
    dotClassName: 'bg-primary verdor-spine-running',
  },
  failed: {
    tone: 'destructive',
    dotClassName: 'bg-destructive',
  },
  unread: {
    tone: 'lapis',
    dotClassName: 'bg-[var(--verdor-lapis)]',
  },
  idle: {
    tone: 'muted',
    dotClassName: 'bg-muted-foreground/45',
  },
};

function resolveModelLabel(
  session: SessionSummary__Output,
  t: (key: string) => string,
): {
  readonly label: string;
  readonly fullTitle: string;
} {
  const modelId = session.modelId?.trim() ?? '';
  const provider = session.modelProvider?.trim() ?? '';
  if (modelId && provider) {
    return { label: modelId, fullTitle: `${provider} / ${modelId}` };
  }
  if (modelId) {
    return { label: modelId, fullTitle: modelId };
  }
  if (provider) {
    return { label: provider, fullTitle: provider };
  }
  return {
    label: t('sidebar.detailCard.defaultModelLabel'),
    fullTitle: t('sidebar.detailCard.defaultModelTitle'),
  };
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏单条对话卡片的完整元数据悬浮详情卡。
 */
type ActivityDetailProps = Omit<SessionDetailHoverCardProps, 'session' | 'indicator'> & {
  session?: never;
  indicator?: never;
  activity: { status: IndicatorDetailMeta; time?: string; detail?: string; footer?: string };
};

export const SessionDetailHoverCard: React.FC<
  (SessionDetailHoverCardProps & { activity?: never }) | ActivityDetailProps
> = ({
  activity,
  session,
  displayTitle,
  indicator,
  statusOverride,
  side = 'right',
  taskMeta,
  disabled = false,
  children,
  hover,
}) => {
  const { t } = useAppTranslation('nav');
  const [open, setOpen] = React.useState(Boolean(hover));
  const wasOpenRef = React.useRef(false);
  const triggerNodeRef = React.useRef<HTMLDivElement | null>(null);
  const insideModal = useIsInsideModal();

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const projectsById = useProjectStore((s) => s.projectsById);
  const sessions = useSessionStore((s) => s.sessions);

  const forkedFromTitle = React.useMemo(() => {
    const sourceId = (session?.forkedFromSessionId || '').trim();
    if (!sourceId) return '';
    const parent = sessions.find((item) => item.sessionId === sourceId);
    return parent?.title?.trim() || sourceId;
  }, [session?.forkedFromSessionId, sessions]);

  const isBlocked = Boolean(disabled || editSessionModalId);

  const syncHoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (wasOpenRef.current !== nextOpen) {
      wasOpenRef.current = nextOpen;
      useUiStore.getState().setHoverCardOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    if (isBlocked && (open || wasOpenRef.current)) {
      setOpen(false);
      syncHoverOcclusion(false);
    }
  }, [isBlocked, open, syncHoverOcclusion]);

  React.useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        useUiStore.getState().setHoverCardOpen(false);
      }
    };
  }, []);

  const anchor = hover?.anchor;
  const effectiveOpen = !isBlocked && open;
  const closeNow = React.useCallback(() => {
    if (hover) hover.reset();
    setOpen(false);
    syncHoverOcclusion(false);
  }, [hover, syncHoverOcclusion]);

  const overlayBridge = useHoverCardOverlayBridge({
    open: effectiveOpen,
    closeDelayMs: DETAIL_CLOSE_DELAY_MS,
    getTriggerElement: () => anchor ?? triggerNodeRef.current,
    onRequestClose: closeNow,
    minCorridorWidthPx: 340,
    externalHover: hover ? { hold: hover.hold, leave: hover.leave } : undefined,
  });

  React.useEffect(() => {
    if (anchor && !isBlocked) {
      syncHoverOcclusion(true);
    }
  }, [anchor, isBlocked, syncHoverOcclusion]);

  const handleOpenChange = React.useCallback(
    (
      nextOpen: boolean,
      eventDetails?: { readonly reason?: string; cancel?: () => void },
    ) => {
      if (!nextOpen && overlayBridge.shouldSuppressClose(eventDetails)) {
        return;
      }
      if (hover && !nextOpen) hover.reset();
      if (isBlocked && nextOpen) {
        setOpen(false);
        syncHoverOcclusion(false);
        return;
      }
      setOpen(nextOpen);
      syncHoverOcclusion(nextOpen);
    },
    [hover, isBlocked, overlayBridge, syncHoverOcclusion],
  );

  const handleTriggerMouseEnter = React.useCallback(() => {
    overlayBridge.onTriggerEnter();
  }, [overlayBridge]);

  const handleTriggerMouseLeave = React.useCallback(() => {
    overlayBridge.onTriggerLeave();
  }, [overlayBridge]);

  const handleTriggerContextMenu = React.useCallback(() => {
    if (open || wasOpenRef.current) {
      setOpen(false);
      syncHoverOcclusion(false);
    }
  }, [open, syncHoverOcclusion]);

  const handleOpenEditModal = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setOpen(false);
      syncHoverOcclusion(false);
      if (session) useUiStore.getState().openEditSessionModal(session.sessionId, false);
    },
    [session, syncHoverOcclusion],
  );

  const mounts = React.useMemo(
    () => session ? resolveSessionMounts(session, projectsById) : [],
    [projectsById, session],
  );
  const tags = session?.tags ?? [];
  const statusMeta: IndicatorDetailMeta = activity
    ? activity.status
    : statusOverride ?? {
        ...INDICATOR_DETAIL_STYLE[indicator],
        label: t(`sidebar.detailCard.status.${indicator}`),
      };
  const relativeTime = session ? formatRelativeTime(parseSessionTimestamp(session)) : activity.time;
  const modelMeta = session ? resolveModelLabel(session, t) : null;

  const popupMotionClass =
    resolvedMotionMode === 'full'
      ? 'transition-[opacity,transform] duration-150 ease-[var(--ease-standard)] data-[starting-style]:opacity-0 data-[starting-style]:translate-y-0.5 data-[starting-style]:scale-[0.985] data-[ending-style]:opacity-0 data-[ending-style]:translate-y-0.5 data-[ending-style]:scale-[0.985]'
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-linear data-[starting-style]:opacity-0 data-[ending-style]:opacity-0'
        : '';

  return (
    <PreviewCard.Root open={isBlocked ? false : open} onOpenChange={handleOpenChange}>
      {!anchor ? (
        <PreviewCard.Trigger
          delay={DETAIL_OPEN_DELAY_MS}
          closeDelay={DETAIL_CLOSE_DELAY_MS}
          onMouseEnter={handleTriggerMouseEnter}
          onMouseLeave={handleTriggerMouseLeave}
          onContextMenu={handleTriggerContextMenu}
          render={<div ref={triggerNodeRef} className="w-full" />}
        >
          {children}
        </PreviewCard.Trigger>
      ) : null}

      <PreviewCard.Portal>
        <PreviewCard.Positioner
          anchor={anchor}
          onPointerEnter={hover?.hold}
          onPointerLeave={hover?.leave}
          onFocus={hover?.hold}
          onBlur={hover?.leave}
          positionMethod="fixed"
          side={side}
          align="start"
          sideOffset={10}
          collisionPadding={overlayBridge.collisionPadding}
          className={insideModal ? 'z-[calc(var(--z-modal)+1)] outline-none' : 'z-[var(--z-popover)] outline-none'}
        >
          <PreviewCard.Popup
            className={cn(
              'outline-none',
              overlayBridge.isElevated ? 'pointer-events-none' : popupMotionClass,
            )}
          >
            <HoverCardOverlayContent
              open={effectiveOpen}
              bridge={overlayBridge}
              dataAttributes={{
                'data-slot': 'session-detail-hover-card',
                'data-session-id': session?.sessionId,
              }}
              className="popover-glass w-[312px] max-w-[320px] rounded-xl border border-border p-3.5 text-popover-foreground outline-none select-none"
            >
            {/* 头部：完整对话标题 */}
            <div className="space-y-1.5">
              <div
                data-slot="session-detail-title"
                className="line-clamp-3 break-words text-[13.5px] font-semibold leading-snug text-foreground"
              >
                <BlurSwapText
                  key={session?.sessionId || 'detail-session'}
                  text={displayTitle}
                  crossfade
                  multiline
                />
              </div>

              {/* 语义状态微徽章 + 相对时间 */}
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <StatusMicroBadge tone={statusMeta.tone} className="gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn('size-[6px] shrink-0 rounded-full', statusMeta.dotClassName)}
                  />
                  <span>{statusMeta.label}</span>
                </StatusMicroBadge>
                <span className="shrink-0 text-[11px] text-muted-foreground tabular">
                  {relativeTime}
                </span>
              </div>

              {taskMeta && <p className="line-clamp-3 break-words text-[11.5px] text-muted-foreground">{taskMeta}</p>}
              {forkedFromTitle ? (
                <div
                  data-slot="session-detail-forked-from"
                  className="truncate text-[11px] text-muted-foreground"
                  title={t('sidebar.detailCard.forkedFrom', { title: forkedFromTitle })}
                >
                  {t('sidebar.detailCard.forkedFromPrefix')}{' '}
                  <span className="text-foreground/85">{forkedFromTitle}</span>
                </div>
              ) : null}
            </div>

            {activity ? (
              <div className="mt-3.5 space-y-2 text-xs text-muted-foreground">
                {activity.detail && <p className="line-clamp-6 break-words">{activity.detail}</p>}
                {activity.footer && <p className="break-all font-mono text-[11px]">{activity.footer}</p>}
              </div>
            ) : session && modelMeta && <>
            {/* 关联项目完整列表（留白自然区隔，零 border-t 横线） */}
            <div className="mt-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span>{t('sidebar.detailCard.linkedProjects')}</span>
                {mounts.length > 0 ? (
                  <span className="font-mono text-[10.5px] tabular">
                    {t('sidebar.detailCard.countUnit', { count: mounts.length })}
                  </span>
                ) : null}
              </div>

              {mounts.length === 0 ? (
                <div
                  data-slot="session-detail-free-chat"
                  className="flex items-center gap-1.5 rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
                >
                  <MessageSquare className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
                  <span>{t('sidebar.detailCard.freeChatNoProjects')}</span>
                </div>
              ) : (
                <ul data-slot="session-detail-projects" className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                  {mounts.map((mount) => {
                    const realPath = mount.activeTargetPath || mount.originRootPath;
                    const label = mount.mountAlias?.trim() || extractProjectName(realPath);
                    return (
                      <li
                        key={mount.mountId || mount.repoId || realPath}
                        title={realPath || label}
                        className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-foreground"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FolderGit2
                            className="size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                          <span className="truncate font-medium">{label}</span>
                        </span>
                        {mount.activeWorktreeBranch ? (
                          <span className="inline-flex max-w-[110px] shrink-0 items-center gap-0.5 truncate rounded-sm bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} />
                            <span className="truncate">{mount.activeWorktreeBranch}</span>
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* 全部标签完整列表（含独立 AI 标注来源呈现，留白自然区隔） */}
            <div className="mt-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span>{t('sidebar.detailCard.tags')}</span>
                {tags.length > 0 ? (
                  <span className="font-mono text-[10.5px] tabular">
                    {t('sidebar.detailCard.countUnit', { count: tags.length })}
                  </span>
                ) : null}
              </div>

              {tags.length === 0 ? (
                <div className="text-[11.5px] text-muted-foreground/75">
                  {t('sidebar.detailCard.noTags')}
                </div>
              ) : (
                <div data-slot="session-detail-tags" className="flex flex-wrap gap-1.5">
                  {tags.map((binding) => {
                    const Icon = resolveTagIcon(binding.icon);
                    const colorOpt = resolveTagColorOption(binding.colorToken);
                    const isAi = binding.origin === 'TAG_ORIGIN_AI';
                    const aiTooltip = isAi
                      ? binding.reason?.trim()
                        ? t('sidebar.detailCard.aiTagWithReason', {
                            reason: binding.reason.trim(),
                          })
                        : binding.taggedByModel?.trim()
                          ? t('sidebar.detailCard.aiTagByModel', {
                              model: binding.taggedByModel.trim(),
                            })
                          : t('sidebar.detailCard.aiTagAuto')
                      : undefined;
                    return (
                      <span
                        key={binding.tagId || binding.name}
                        data-slot="session-detail-tag-item"
                        data-tag-origin={isAi ? 'ai' : 'user'}
                        title={aiTooltip ?? binding.name}
                        className={cn(
                          'inline-flex max-w-full items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium leading-tight',
                          colorOpt.pillClassName,
                        )}
                      >
                        <Icon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span className="truncate">{binding.name}</span>
                        {isAi ? (
                          <span
                            data-slot="tag-ai-origin-badge"
                            title={aiTooltip}
                            className="ml-0.5 shrink-0 rounded bg-background/75 px-1 py-px text-[9.5px] font-normal text-muted-foreground"
                          >
                            {t('sidebar.detailCard.aiTagBadge')}
                          </span>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {open && !isBlocked && !session.parentSessionId && (
              <SessionRecapCard session={session} preview />
            )}

            {/* 底部：模型名称 + 「编辑对话…」快捷入口（零 border-t 横线） */}
            <div className="mt-3.5 flex items-center justify-between gap-2">
              <div
                title={modelMeta.fullTitle}
                className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground"
              >
                <Cpu className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate font-mono">{modelMeta.label}</span>
              </div>

              <button
                type="button"
                data-slot="session-detail-edit-button"
                onClick={handleOpenEditModal}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted/70 px-2.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <Pencil className="size-3 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('sidebar.detailCard.editSession')}</span>
              </button>
            </div>
            </>}
            </HoverCardOverlayContent>
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
};
SessionDetailHoverCard.displayName = 'SessionDetailHoverCard';

/** 在独立子树中只挂载已停稳的会话卡，开合不让整个 ProjectTree 重渲染。 */
export function SessionHoverLayer({ listRef, sections }: {
  listRef: React.RefObject<HTMLDivElement | null>;
  sections: readonly SidebarStatusSection[];
}) {
  const [target, setTarget] = React.useState<SessionHoverTarget | null>(null);
  const intent = React.useRef<ReturnType<typeof bindSessionHoverIntent> | null>(null);
  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const controller = bindSessionHoverIntent(list, setTarget);
    intent.current = controller;
    return () => {
      controller.dispose();
      intent.current = null;
    };
  }, [listRef]);

  React.useLayoutEffect(() => {
    if (target && (!listRef.current?.contains(target.row) || target.row.dataset.hoverSessionId !== target.sessionId)) {
      intent.current?.reset();
    }
  });

  if (!target || !intent.current) return null;
  for (const section of sections) {
    const item = section.items.find(({ session }) => session.sessionId === target.sessionId);
    if (item) {
      const { hold, leave, reset } = intent.current;
      return (
        <SessionDetailHoverCard
          key={target.sessionId}
          session={item.session}
          displayTitle={item.displayTitle}
          indicator={item.indicator}
          hover={{ anchor: target.row, hold, leave, reset }}
        />
      );
    }
  }
  return null;
}
