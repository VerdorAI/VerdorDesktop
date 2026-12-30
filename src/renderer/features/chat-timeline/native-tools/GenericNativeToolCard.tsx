/**
 * `[Renderer]` 幽篁通用强类型内置工具与扩展插件单行卡片组件（`design/0093` §6）。
 *
 * @remarks
 * 承接除浏览器与桌面控制外的其余强类型域：
 * - 只读产物（`artifact` read/list/versions/list_types/read_type）
 * - 统一评论（`comment`，支持点击直达产物评论或工作区源码文件）
 * - 子会话编排（`subsession`）
 * - 工作区挂载（`workspaceMount`）
 * - 自动化计划（`automation`）
 * - 动态技能（`skill`）
 * - 会话元操作（`sessionMeta`：标签、项目改名、归档申请）
 * - 开放插件（`plugin`）与托管外部 MCP 工具。
 */

import * as React from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Clock,
  FileText,
  FolderGit2,
  GitBranch,
  Loader2,
  MessageSquare,
  Puzzle,
  Tag,
  Wrench,
} from 'lucide-react';
import type { ToolInvocationMeta__Output } from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { resolveArtifactTargetNodeId } from '@/features/right-side/artifacts/artifactDeviceHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useArtifactStore } from '@/stores/artifact.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  isNativeToolStepFailed,
  isNativeToolStepRunning,
  NativeApprovalGrantedTag,
  NativeApprovalWaitingTag,
  NativePhaseStatusTag,
  NativeStepDuration,
  NativeStepFrame,
} from './stepChrome';

// ==============================
// 导出通用强类型工具卡片组件
// ==============================

/** {@link GenericNativeToolCard} 组件输入属性。 */
export interface GenericNativeToolCardProps {
  readonly tool: ToolCallTimelineItem;
  readonly meta: ToolInvocationMeta__Output;
  readonly railMode?: 'legacy' | 'semantic';
  readonly showConnector?: boolean;
  readonly isWaitingApproval?: boolean;
  readonly className?: string;
}

interface GenericCardPresentation {
  readonly icon: React.ReactNode;
  readonly verbKey: string;
  readonly label: string;
  readonly secondary?: string;
  readonly badges: readonly string[];
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

function openArtifactInRightSide(artifactId: string): void {
  const cleanId = artifactId.trim();
  if (!cleanId) return;
  const sessionNodeId = useSessionStore.getState().activeSessionKey?.nodeId?.trim() || undefined;
  const artifactStore = useArtifactStore.getState();
  const existing = artifactStore.artifactsById[cleanId];
  const targetNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: sessionNodeId,
    artifact: existing,
    artifactId: cleanId,
  });
  artifactStore.selectArtifact(cleanId, null, targetNodeId);
  if (!existing) {
    if (typeof artifactStore.fetchArtifactDetail === 'function') {
      void artifactStore.fetchArtifactDetail(cleanId, targetNodeId);
    } else {
      void artifactStore.refreshArtifact(cleanId, false, targetNodeId);
    }
  }
  const ui = useUiStore.getState();
  ui.openModuleInPane(0, 'artifacts');
  ui.selectItemForSheet(0, cleanId);
}

/**
 * `[Renderer]` 统一渲染评论、子会话、挂载、自动化、技能、会话元操作、只读产物与插件工具的简洁单行卡。
 */
export const GenericNativeToolCard: React.FC<GenericNativeToolCardProps> = React.memo(
  function GenericNativeToolCard({
    tool,
    meta,
    railMode = 'semantic',
    showConnector = false,
    isWaitingApproval = false,
    className,
  }) {
    const { t } = useAppTranslation('chat');
    const isSemanticRail = railMode === 'semantic';
    const isRunning = isNativeToolStepRunning(tool, meta.phase);
    const isFailed = isNativeToolStepFailed(tool, meta.phase);
    const waitingApproval =
      isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';

    const iconClass = cn(
      'size-3.5 shrink-0',
      isRunning && isSemanticRail ? 'verdor-step-running-icon' : 'text-muted-foreground',
    );

    const presentation = React.useMemo<GenericCardPresentation>(() => {
      switch (meta.detail) {
        case 'artifact': {
          const d = meta.artifact;
          const actionMap: Record<string, string> = {
            ARTIFACT_TOOL_ACTION_READ: 'nativeTools.artifact.read',
            ARTIFACT_TOOL_ACTION_LIST: 'nativeTools.artifact.list',
            ARTIFACT_TOOL_ACTION_VERSIONS: 'nativeTools.artifact.versions',
            ARTIFACT_TOOL_ACTION_LIST_TYPES: 'nativeTools.artifact.listTypes',
            ARTIFACT_TOOL_ACTION_READ_TYPE: 'nativeTools.artifact.readType',
          };
          const key = (d?.action && actionMap[d.action]) || 'nativeTools.artifact.fallback';
          const aid = d?.artifactId.trim() || '';
          return {
            icon: <FileText className={iconClass} strokeWidth={1.75} />,
            verbKey: 'artifact',
            label: t(key),
            secondary: d?.title || d?.typeName || undefined,
            badges: [],
            ...(aid
              ? {
                  actionLabel: t('nativeTools.artifact.openArtifact'),
                  onAction: () => openArtifactInRightSide(aid),
                }
              : {}),
          };
        }

        case 'comment': {
          const d = meta.comment;
          const key =
            d?.action === 'COMMENT_TOOL_ACTION_REPLY'
              ? 'nativeTools.comment.reply'
              : d?.action === 'COMMENT_TOOL_ACTION_RESOLVE'
                ? 'nativeTools.comment.resolve'
                : 'nativeTools.comment.read';
          const badges: string[] = [];
          if (d?.lineNumber && d.lineNumber > 0) {
            badges.push(t('nativeTools.comment.lineBadge', { line: d.lineNumber }));
          }
          const artifactId = d?.artifactId.trim() || (d?.targetKind === 'artifact' ? d.targetId.trim() : '');
          const filePath = d?.filePath.trim() || '';
          const onAction = artifactId
            ? () => openArtifactInRightSide(artifactId)
            : filePath
              ? () => useWorkspaceStore.getState().openRightSideForFile(filePath, 0)
              : undefined;
          return {
            icon: <MessageSquare className={iconClass} strokeWidth={1.75} />,
            verbKey: 'comment',
            label: t(key),
            secondary: filePath || undefined,
            badges,
            ...(onAction ? { actionLabel: t('nativeTools.comment.openTarget'), onAction } : {}),
          };
        }

        case 'subsession': {
          const d = meta.subsession;
          const map: Record<string, string> = {
            spawn: 'spawn',
            create_session: 'createSession',
            list: 'list',
            read: 'read',
            wait: 'wait',
            message: 'message',
            cancel: 'cancel',
            list_providers: 'listProviders',
          };
          const key = (d?.action && map[d.action]) || 'spawn';
          const badges: string[] = [];
          if (d?.handoverToUser) badges.push(t('nativeTools.subsession.handoverBadge'));
          if (d?.isolatedWorktree) badges.push(t('nativeTools.subsession.worktreeBadge'));
          return {
            icon: <GitBranch className={iconClass} strokeWidth={1.75} />,
            verbKey: 'subsession',
            label: t(`nativeTools.subsession.${key}`),
            secondary: d?.title || undefined,
            badges,
          };
        }

        case 'workspaceMount': {
          const d = meta.workspaceMount;
          const key =
            d?.action === 'list_repos'
              ? 'nativeTools.workspaceMount.listRepos'
              : 'nativeTools.workspaceMount.requestMount';
          const badges: string[] = [];
          if (d?.totalItemCount && d.totalItemCount > 0) {
            badges.push(t('nativeTools.workspaceMount.itemCount', { count: d.totalItemCount }));
          }
          if (d?.branchSummary) {
            badges.push(d.branchSummary);
          }
          return {
            icon: <FolderGit2 className={iconClass} strokeWidth={1.75} />,
            verbKey: 'workspace_mount',
            label: t(key),
            secondary: d?.workspaceName || d?.repoDisplayNames.slice(0, 3).join('、') || undefined,
            badges,
          };
        }

        case 'automation': {
          const d = meta.automation;
          const map: Record<string, string> = {
            list: 'list',
            get: 'get',
            create: 'create',
            update: 'update',
            delete: 'delete',
            run: 'run',
            list_runs: 'listRuns',
          };
          const key = (d?.action && map[d.action]) || 'list';
          return {
            icon: <Clock className={iconClass} strokeWidth={1.75} />,
            verbKey: 'automation',
            label: t(`nativeTools.automation.${key}`),
            secondary: d?.title || undefined,
            badges: d?.triggerKind ? [d.triggerKind] : [],
          };
        }

        case 'skill': {
          const d = meta.skill;
          const isRead = d?.action === 'read';
          const key = isRead ? 'nativeTools.skill.read' : 'nativeTools.skill.list';
          const badges: string[] = [];
          if (!isRead && d?.skillCount && d.skillCount > 0) {
            badges.push(t('nativeTools.skill.countBadge', { count: d.skillCount }));
          }
          return {
            icon: <BookOpen className={iconClass} strokeWidth={1.75} />,
            verbKey: 'skill',
            label: t(key),
            secondary: d?.skillName || undefined,
            badges,
          };
        }

        case 'sessionMeta': {
          const d = meta.sessionMeta;
          let key = 'nativeTools.sessionMeta.manageTags';
          if (d?.action === 'propose_rename') {
            key = 'nativeTools.sessionMeta.proposeRename';
          } else if (d?.action === 'request_archive') {
            key = 'nativeTools.sessionMeta.requestArchive';
          } else if (d?.subAction === 'add') {
            key = 'nativeTools.sessionMeta.tagAdd';
          } else if (d?.subAction === 'remove') {
            key = 'nativeTools.sessionMeta.tagRemove';
          } else if (d?.subAction === 'list') {
            key = 'nativeTools.sessionMeta.tagList';
          }
          return {
            icon: <Tag className={iconClass} strokeWidth={1.75} />,
            verbKey: 'session_meta',
            label: t(key),
            secondary: d?.proposedName || d?.tagNames.join('、') || undefined,
            badges: [],
          };
        }

        case 'plugin': {
          const d = meta.plugin;
          const pluginName = d?.pluginDisplayName || d?.pluginId || meta.serverId;
          const badges = pluginName ? [t('nativeTools.plugin.sourceBadge', { name: pluginName })] : [];
          return {
            icon: <Puzzle className={iconClass} strokeWidth={1.75} />,
            verbKey: 'plugin',
            label: d?.toolName || meta.canonicalName || t('nativeTools.plugin.fallbackLabel'),
            badges,
          };
        }

        default: {
          const isExternal = meta.origin === 'TOOL_ORIGIN_EXTERNAL_MCP';
          const badges =
            isExternal && meta.serverId
              ? [t('nativeTools.externalMcp.sourceBadge', { server: meta.serverId })]
              : [];
          return {
            icon: <Wrench className={iconClass} strokeWidth={1.75} />,
            verbKey: 'tool',
            label: meta.canonicalName || meta.nativeAction || tool.toolName,
            badges,
          };
        }
      }
    }, [iconClass, meta, t, tool.toolName]);

    const leadingIcon =
      isRunning && !isSemanticRail ? (
        <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
      ) : (
        presentation.icon
      );

    return (
      <NativeStepFrame
        railMode={railMode}
        showConnector={showConnector}
        icon={leadingIcon}
        stepVerb={presentation.verbKey}
        nativeDomain={meta.nativeDomain}
        nativeDetail={meta.detail ?? 'generic'}
        className={className}
      >
        <div
          data-slot="generic-native-tool-card"
          data-native-kind={meta.detail ?? meta.origin}
          data-step-running={isRunning ? 'true' : undefined}
          className="flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && !isFailed && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                  {presentation.icon}
                </span>
              ) : null}
              <BlurSwapText
                text={presentation.label}
                className={cn(
                  'shrink-0 font-medium',
                  isFailed
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : 'text-foreground/90',
                )}
              />
              {presentation.secondary ? (
                <span
                  title={presentation.secondary}
                  className={cn(
                    'min-w-0 truncate text-[12px]',
                    isRunning && !isFailed
                      ? 'verdor-step-text-shimmer-muted'
                      : 'text-muted-foreground',
                  )}
                >
                  {presentation.secondary}
                </span>
              ) : null}
              {presentation.badges.map((badge) => (
                <span
                  key={badge}
                  className="shrink-0 rounded-sm bg-muted/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                >
                  {badge}
                </span>
              ))}
            </span>
            <NativePhaseStatusTag tool={tool} phase={meta.phase} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {presentation.onAction && presentation.actionLabel ? (
              <button
                type="button"
                data-slot="generic-native-tool-action"
                onClick={presentation.onAction}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-emphasis/90 tx-fast hover:bg-accent hover:text-emphasis"
              >
                <span>{presentation.actionLabel}</span>
                <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
            {waitingApproval ? <NativeApprovalWaitingTag /> : null}
            {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
          </div>
        </div>
      </NativeStepFrame>
    );
  },
);
GenericNativeToolCard.displayName = 'GenericNativeToolCard';
