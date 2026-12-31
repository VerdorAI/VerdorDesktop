/**
 * `[Renderer]` 侧边栏单条会话卡片的悬浮详情卡（`Z-30`，对应 `design/0027`、`design/0015`、`incidents/0014`）。
 *
 * @remarks
 * 遵循视觉分层与长列表悬浮性能防线（`incidents/0014`）：
 * - 列表级共享一次停稳检测，悬停防抖 `320ms` 展开、离开宽限 `160ms`，仅在确认目标后按需挂载卡片并抑制原生 `title`，允许鼠标移入卡片查看长项目列表或点击「编辑对话…」；
 * - 当 `disabled` 为 `true`、右键上下文菜单开启或「编辑对话」弹窗打开时立即隐藏并禁止触发，绝不叠层冲突；
 * - 完整展示会话标题、书脊状态色与中文释义、相对时间、全部多选关联项目（空态显「自由对话 · 未关联项目」）、
 *   全量标签列表（对 `origin === 'TAG_ORIGIN_AI'` 柔和展示低对比度 `AI 标注` 小标与归因提示）及当前模型名称。
 */

import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { Cpu, FolderGit2, Folders, GitBranch, Globe, MessageSquare, Pencil, Sparkles } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import {
  HoverCardOverlayContent,
  useHoverCardOverlayBridge,
} from '@/components/ui/OverlayPortalHoverSurface';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { StatusMicroBadge, type StatusMicroBadgeProps } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { extractProjectName, formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { formatMountDisplayTarget, resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { type SidebarSessionIndicator, useUiStore } from '@/stores/ui.store';
import { resolveDeviceDisplayName, resolveDeviceLinkLabel } from './deviceDisplayHelpers';
import { SessionRecapCard } from './SessionRecapCard';
import {
  matchSessionWorkspacePresets,
  parseSessionTimestamp,
  type SidebarStatusSection,
} from './projectTreeHelpers';
import {
  bindSessionHoverIntent,
  DETAIL_CLOSE_DELAY_MS,
  DETAIL_OPEN_DELAY_MS,
  type SessionHoverTarget,
} from './sessionHoverIntent';
import { resolveTagColorOption } from './tagRegistry';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SessionDetailHoverCard} 组件属性。
 */
export interface SessionDetailHoverCardProps {
  /** 当前会话摘要对象。 */
  session: SessionSummary__Output;
  /** 可选会话归属节点 ID（多设备存在时用于展示所属设备语义色点与自然语言链路标签）。 */
  nodeId?: string;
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
    tone: 'done',
    dotClassName: 'bg-[var(--verdor-done)]',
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

type ActivityDetailProps = Omit<SessionDetailHoverCardProps, 'session' | 'indicator'> & {
  session?: never;
  indicator?: never;
  activity: { status: IndicatorDetailMeta; time?: string; detail?: string; footer?: string };
};

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏单条对话卡片及看板活动条目的完整元数据悬浮详情卡。
 */
export const SessionDetailHoverCard: React.FC<
  (SessionDetailHoverCardProps & { activity?: never }) | ActivityDetailProps
> = ({
  activity,
  session,
  nodeId: propNodeId,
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
  const { t: tCommon } = useAppTranslation('common');
  const { t: tProjects } = useAppTranslation('projects');
  const [open, setOpen] = React.useState(Boolean(hover));
  const wasOpenRef = React.useRef(false);
  const triggerNodeRef = React.useRef<HTMLDivElement | null>(null);
  const insideModal = useIsInsideModal();

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const storeSessionNodeId = useSessionStore((s) =>
    !propNodeId && session?.sessionId ? s.nodeIdBySessionId[session.sessionId] : undefined,
  );
  const effectiveNodeId = propNodeId || storeSessionNodeId || '';
  const effectiveProjectsById = useProjectStore((s) =>
    (effectiveNodeId ? s.byNode[effectiveNodeId]?.projectsById : undefined) ?? s.projectsById,
  );
  const effectiveWorkspacePresets = useProjectStore((s) =>
    (effectiveNodeId ? s.byNode[effectiveNodeId]?.workspacePresets : undefined) ??
    s.workspacePresets,
  );
  const effectiveRegisteredRepos = useProjectStore((s) =>
    (effectiveNodeId ? s.byNode[effectiveNodeId]?.registeredRepos : undefined) ??
    s.registeredRepos,
  );
  const forkedSourceId = (session?.forkedFromSessionId || '').trim();
  const forkedFromTitle = useSessionStore((s) => {
    if (!forkedSourceId) return '';
    const bucket = effectiveNodeId ? s.sessionsByNode[effectiveNodeId] : undefined;
    const parent =
      bucket?.find((item) => item.sessionId === forkedSourceId) ??
      s.sessions.find((item) => item.sessionId === forkedSourceId);
    return parent?.title?.trim() || forkedSourceId;
  });
  const hasMultipleDevices = useConnectionStore((s) => s.devices.length > 1);
  const ownerDevice = useConnectionStore((s) =>
    effectiveNodeId ? s.devicesById[effectiveNodeId] ?? null : null,
  );
  const showDeviceInfo = Boolean(session && hasMultipleDevices && ownerDevice);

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
    () => (session ? resolveSessionMounts(session, effectiveProjectsById) : []),
    [effectiveProjectsById, session],
  );
  const matchedWorkspaces = React.useMemo(
    () =>
      session && effectiveWorkspacePresets.length > 0
        ? matchSessionWorkspacePresets(
            session,
            effectiveProjectsById,
            effectiveWorkspacePresets,
            effectiveRegisteredRepos,
          )
        : [],
    [effectiveProjectsById, effectiveRegisteredRepos, effectiveWorkspacePresets, session],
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
              className="popover-glass group/hc w-[316px] max-w-[320px] rounded-xl border border-[var(--popover-border,var(--border))] p-4 text-popover-foreground outline-none select-none"
            >
            {/* 头部：完整对话标题与无框状态行（四边 16px 光学等距） */}
            <div>
              <div
                data-slot="session-detail-title"
                className="line-clamp-2 break-words text-[14px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground"
              >
                <BlurSwapText
                  key={session?.sessionId || 'detail-session'}
                  text={displayTitle}
                  crossfade
                  multiline
                />
              </div>

              {/* 无框语义状态点 + 相对时间 */}
              <div className="mt-2 flex items-center justify-between gap-2.5 text-[11.5px] leading-none">
                <StatusMicroBadge
                  tone={statusMeta.tone}
                  appearance="ghost"
                  className="h-auto gap-1.5 px-0 text-[11.5px] font-medium leading-none"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-[7px] shrink-0 rounded-full', statusMeta.dotClassName)}
                  />
                  <span>{statusMeta.label}</span>
                </StatusMicroBadge>
                <span className="shrink-0 text-[11px] text-muted-foreground/80 tabular">
                  {relativeTime}
                </span>
              </div>

              {showDeviceInfo && ownerDevice ? (
                <div
                  data-slot="session-detail-device-row"
                  className="mt-2 flex items-center gap-1.5 text-[11px] leading-none text-muted-foreground"
                >
                  <span
                    aria-hidden="true"
                    style={{
                      backgroundColor: resolveDeviceColorTone(ownerDevice.colorToken).dotColor,
                    }}
                    className="size-[6px] shrink-0 rounded-full"
                  />
                  <span className="truncate font-medium text-foreground/85">
                    {resolveDeviceDisplayName(
                      ownerDevice,
                      t('sidebar.deviceSwitcher.singleLocalTitle'),
                    )}
                  </span>
                  <span aria-hidden="true" className="opacity-50">
                    ·
                  </span>
                  <span className="truncate text-muted-foreground">
                    {resolveDeviceLinkLabel(ownerDevice, tCommon)}
                  </span>
                </div>
              ) : null}

              {taskMeta && (
                <p className="mt-1.5 line-clamp-3 break-words text-[11.5px] leading-snug text-muted-foreground">
                  {taskMeta}
                </p>
              )}
              {forkedFromTitle ? (
                <div
                  data-slot="session-detail-forked-from"
                  className="mt-[7px] flex items-center gap-1.5 text-[11px] leading-[1.3] text-muted-foreground/80"
                  title={t('sidebar.detailCard.forkedFrom', { title: forkedFromTitle })}
                >
                  <GitBranch className="size-[11px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">
                    {t('sidebar.detailCard.forkedFromPrefix')}{' '}
                    <span className="text-foreground/80">{forkedFromTitle}</span>
                  </span>
                </div>
              ) : null}
            </div>

            {activity ? (
              <div className="mt-3 space-y-2 text-xs text-muted-foreground">
                {activity.detail && <p className="line-clamp-6 break-words">{activity.detail}</p>}
                {activity.footer && <p className="break-all font-mono text-[11px]">{activity.footer}</p>}
              </div>
            ) : session && modelMeta && <>
            {/* 关联虚拟工作区与项目：无框悬停高亮行（零灰盒套娃与嵌套分支白框） */}
            <div className="mt-3">
              {matchedWorkspaces.length > 0 ? (
                <div
                  data-slot="session-detail-workspaces"
                  className="mb-1.5 flex flex-wrap items-center gap-1.5"
                >
                  {matchedWorkspaces.map((match) => (
                    <span
                      key={match.preset.workspaceId || match.preset.name}
                      data-slot="session-detail-workspace-pill"
                      className="inline-flex h-5 max-w-full items-center gap-1 rounded-sm bg-emphasis/10 px-1.5 text-[11px] font-medium leading-none text-emphasis"
                    >
                      <Folders className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span className="truncate">{match.preset.name}</span>
                    </span>
                  ))}
                </div>
              ) : null}
              {mounts.length === 0 ? (
                <div
                  data-slot="session-detail-free-chat"
                  className="flex items-center gap-1.5 py-0.5 text-[11.5px] text-muted-foreground/75"
                >
                  <MessageSquare className="size-3 shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('sidebar.detailCard.freeChatNoProjects')}</span>
                </div>
              ) : (
                <ul data-slot="session-detail-projects" className="max-h-32 space-y-[3px] overflow-y-auto">
                  {mounts.map((mount) => {
                    const isTempClone = mount.mountKind === 'temp_clone';
                    const displayTarget = formatMountDisplayTarget(mount);
                    const label = mount.mountAlias?.trim() || extractProjectName(displayTarget);
                    const branchText = mount.activeWorktreeBranch || mount.cloneRef;
                    return (
                      <li
                        key={mount.mountId || mount.repoId || displayTarget}
                        title={displayTarget || label}
                        className="-mx-1.5 flex items-center justify-between gap-2.5 rounded-md px-1.5 py-1 text-[12px] tx-fast hover:bg-foreground/[0.05]"
                      >
                        <span className="flex min-w-0 items-center gap-[7px] font-medium text-foreground/85">
                          {isTempClone ? (
                            <Globe
                              className="size-[13px] shrink-0 text-emphasis"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          ) : (
                            <FolderGit2
                              className="size-[13px] shrink-0 text-muted-foreground"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{label}</span>
                          {isTempClone ? (
                            <span
                              data-slot="session-detail-temp-clone-badge"
                              className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
                            >
                              {tProjects('tempClone.badge')}
                            </span>
                          ) : null}
                        </span>
                        {branchText ? (
                          <span className="inline-flex max-w-[126px] shrink-0 items-center gap-1 truncate font-mono text-[10.5px] text-muted-foreground/75">
                            <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            <span className="truncate">{branchText}</span>
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* 未提交编辑净差异补充信息条（无边框柔底，展示完整行数与受影响文件数，design/0098 §7.2） */}
            {(() => {
              const diff = session.editDiff;
              const add = diff?.additions ?? 0;
              const del = diff?.deletions ?? 0;
              const files = diff?.filesChanged ?? 0;
              if (files <= 0 && add <= 0 && del <= 0) return null;
              const isBinaryOnly = add === 0 && del === 0 && files > 0;
              return (
                <div
                  data-slot="session-detail-edit-diff"
                  className="mt-2.5 flex items-center justify-between gap-2 rounded-md bg-foreground/[0.045] px-2 py-1.5 text-[11.5px] leading-none"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <span className="font-medium text-foreground/85">
                      {t('sidebar.detailCard.uncommittedEditsLabel')}
                    </span>
                    {files > 0 ? (
                      <>
                        <span aria-hidden="true" className="opacity-50">
                          ·
                        </span>
                        <span className="truncate">
                          {isBinaryOnly
                            ? t('sidebar.detailCard.uncommittedBinaryFiles', { count: files })
                            : t('sidebar.detailCard.uncommittedFilesCount', { count: files })}
                        </span>
                      </>
                    ) : null}
                  </div>
                  {!isBinaryOnly ? (
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium tabular-nums">
                      {add > 0 ? <span className="text-diff-add-fg">{`+${add}`}</span> : null}
                      {del > 0 ? <span className="text-destructive">{`-${del}`}</span> : null}
                    </span>
                  ) : null}
                </div>
              );
            })()}

            {/* 全部标签：Linear 方形微点样式（spec/0015 sm 4px，AI 来源以星芒图标标识并保留悬停归因） */}
            {tags.length > 0 ? (
              <div data-slot="session-detail-tags" className="mt-2.5 flex flex-wrap gap-1.5">
                {tags.map((binding) => {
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
                      className="inline-flex h-5 max-w-full items-center gap-[5px] rounded-sm bg-foreground/[0.055] px-1.5 text-[11px] font-medium leading-none text-foreground/80"
                    >
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: colorOpt.swatchVar }}
                        className="size-[5.5px] shrink-0 rounded-full"
                      />
                      <span className="truncate">{binding.name}</span>
                      {isAi ? (
                        <span
                          data-slot="tag-ai-origin-badge"
                          title={aiTooltip}
                          className="-ml-0.5 inline-flex shrink-0 text-muted-foreground/75"
                        >
                          <Sparkles className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                          <span className="sr-only">{t('sidebar.detailCard.aiTagBadge')}</span>
                        </span>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            ) : null}

            {open && !isBlocked && !session.parentSessionId && (
              <SessionRecapCard session={session} preview />
            )}

            {/* 底部：模型名称 + 光学贴边「编辑对话…」入口 */}
            <div className="mt-3 flex min-h-3.5 items-center justify-between gap-2.5 leading-none">
              <div
                title={modelMeta.fullTitle}
                className="flex min-w-0 items-center gap-1.5 text-[11px] leading-none text-muted-foreground/80"
              >
                <Cpu className="size-3 shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate font-mono">{modelMeta.label}</span>
              </div>

              <button
                type="button"
                data-slot="session-detail-edit-button"
                onClick={handleOpenEditModal}
                className="-my-[5px] -mr-1.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast cursor-pointer group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <Pencil className="size-[11px]" strokeWidth={1.75} aria-hidden="true" />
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
    if (!target) return;
    const rowMissing =
      !listRef.current?.contains(target.row) ||
      target.row.dataset.hoverSessionId !== target.sessionId ||
      (target.scopedKey && target.row.dataset.hoverSessionKey !== target.scopedKey);
    if (rowMissing) {
      intent.current?.reset();
    }
  }, [listRef, sections, target]);

  if (!target || !intent.current) return null;
  for (const section of sections) {
    const item =
      (target.scopedKey
        ? section.items.find(
            (candidate) =>
              (candidate.scopedKey ||
                (candidate.nodeId
                  ? `${candidate.nodeId}::${candidate.session.sessionId}`
                  : candidate.session.sessionId)) === target.scopedKey,
          )
        : undefined) ??
      section.items.find(({ session }) => session.sessionId === target.sessionId);
    if (item) {
      const { hold, leave, reset } = intent.current;
      return (
        <SessionDetailHoverCard
          key={target.scopedKey || target.sessionId}
          session={item.session}
          nodeId={item.nodeId}
          displayTitle={item.displayTitle}
          indicator={item.indicator}
          hover={{ anchor: target.row, hold, leave, reset }}
        />
      );
    }
  }
  return null;
}
