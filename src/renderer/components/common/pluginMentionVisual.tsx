/**
 * `[Renderer]` 跨输入舱、Quick Look 与大屏查看器共享的插件实体（GitHub Issue / PR 等）状态图标与右侧面板直开辅助（`design/0078`、`design/0086`）。
 */

import * as React from 'react';
import {
  CircleCheck,
  CircleDot,
  CircleSlash,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Puzzle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { toPluginTabId, useUiStore } from '@/stores/ui.store';
import {
  parseThreadAnchorFromUrl,
  scheduleSduiThreadJump,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import type { PluginMentionQuote } from '@/stores/workspace.store';

// ==============================
// 导出插件引用直开视图推导、语义图标渲染与面板直达辅助
// ==============================

const MENTION_PR_RE = /^pr:([^:\s]+):([1-9]\d*)$/i;
const MENTION_ISSUE_RE = /^issue:([^:\s]+):([1-9]\d*)$/i;
const MENTION_COMMIT_RE = /^commit:([^:\s]+):([0-9a-f]{7,40})$/i;

/**
 * 根据插件引用标识（如 `pr:owner/repo:251`、`issue:owner/repo:42`、`commit:owner/repo:8a96102`）
 * 推导直开右侧插件详情 Sheet 的 `viewId`。
 */
export function derivePluginMentionOpenViewId(
  mentionId?: string | null,
  explicitOpenViewId?: string | null,
): string | undefined {
  const existing = (explicitOpenViewId ?? '').trim();
  if (existing) return existing;
  const clean = (mentionId ?? '').trim();
  if (!clean) return undefined;

  const prMatch = MENTION_PR_RE.exec(clean);
  if (prMatch) {
    return `pr-${prMatch[1]}#${prMatch[2]}`;
  }
  const issueMatch = MENTION_ISSUE_RE.exec(clean);
  if (issueMatch) {
    return `issue-${issueMatch[1]}#${issueMatch[2]}`;
  }
  const commitMatch = MENTION_COMMIT_RE.exec(clean);
  if (commitMatch) {
    return `commit-${commitMatch[1]}@${commitMatch[2]}`;
  }
  return undefined;
}

/**
 * 按语义状态图标键名与实体前缀渲染彩色 Lucide 图标（Open 绿 / Merged 紫 / Closed 红 / Draft 灰 / Commit 中性）。
 */
export function renderPluginMentionStatusIcon(
  quote: Pick<PluginMentionQuote, 'icon' | 'mentionId' | 'pluginId' | 'pluginDisplayName'>,
  className = 'size-4',
): React.ReactNode {
  const rawIcon = (quote.icon ?? '').trim().toLowerCase();
  const mentionLower = (quote.mentionId ?? '').trim().toLowerCase();
  const key =
    rawIcon ||
    (mentionLower.startsWith('pr:')
      ? 'git-pull-request'
      : mentionLower.startsWith('issue:')
        ? 'circle-dot'
        : mentionLower.startsWith('commit:')
          ? 'git-commit-horizontal'
          : '');

  switch (key) {
    case 'git-pull-request':
    case 'pr':
    case 'pr-open':
      return (
        <GitPullRequest
          data-slot="plugin-mention-status-icon"
          data-icon-kind="git-pull-request"
          className={cn(className, 'shrink-0 text-[var(--verdor-done)]')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'git-merge':
    case 'pr-merged':
      return (
        <GitMerge
          data-slot="plugin-mention-status-icon"
          data-icon-kind="git-merge"
          className={cn(className, 'shrink-0 text-[var(--label-plugin-indigo,var(--verdor-plum))]')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'git-pull-request-closed':
    case 'pr-closed':
      return (
        <GitPullRequestClosed
          data-slot="plugin-mention-status-icon"
          data-icon-kind="git-pull-request-closed"
          className={cn(className, 'shrink-0 text-destructive')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'git-pull-request-draft':
    case 'pr-draft':
      return (
        <GitPullRequestDraft
          data-slot="plugin-mention-status-icon"
          data-icon-kind="git-pull-request-draft"
          className={cn(className, 'shrink-0 text-muted-foreground')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'circle-dot':
    case 'issue':
    case 'issue-open':
      return (
        <CircleDot
          data-slot="plugin-mention-status-icon"
          data-icon-kind="circle-dot"
          className={cn(className, 'shrink-0 text-[var(--verdor-done)]')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'circle-check':
    case 'check-circle-2':
    case 'issue-closed':
      return (
        <CircleCheck
          data-slot="plugin-mention-status-icon"
          data-icon-kind="circle-check"
          className={cn(className, 'shrink-0 text-[var(--label-plugin-indigo,var(--verdor-plum))]')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'circle-slash':
    case 'issue-not-planned':
      return (
        <CircleSlash
          data-slot="plugin-mention-status-icon"
          data-icon-kind="circle-slash"
          className={cn(className, 'shrink-0 text-muted-foreground')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'git-commit-horizontal':
    case 'git-commit':
    case 'commit':
      return (
        <GitCommitHorizontal
          data-slot="plugin-mention-status-icon"
          data-icon-kind="git-commit-horizontal"
          className={cn(className, 'shrink-0 text-foreground/80')}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    default:
      return (
        <Puzzle
          data-slot="plugin-mention-status-icon"
          data-icon-kind="puzzle"
          className={cn(className, 'shrink-0 text-emphasis')}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      );
  }
}

/**
 * 判断给定插件引用是否支持一键在右侧插件面板打开详情。
 */
export function canOpenPluginMentionInRightPanel(
  quote: Pick<PluginMentionQuote, 'pluginId' | 'mentionId' | 'openViewId'>,
): boolean {
  const pluginId = quote.pluginId.trim();
  const viewId = derivePluginMentionOpenViewId(quote.mentionId, quote.openViewId);
  if (!pluginId || !viewId) return false;
  const ui = useUiStore.getState();
  if (ui.rightSidePluginSlots[toPluginTabId(pluginId)]?.register) {
    return true;
  }
  const pluginInfo = usePluginStore.getState().plugins.find((p) => p.pluginId === pluginId);
  return Boolean(
    pluginInfo?.enabled && pluginInfo.trusted !== false && pluginInfo.rightSide?.register,
  );
}

/**
 * 将插件引用实体一键直开至右侧插件详情 Sheet（如未注册槽位则按插件清单自动自愈注册）。
 */
export function openPluginMentionInRightPanel(
  quote: Pick<PluginMentionQuote, 'pluginId' | 'mentionId' | 'openViewId' | 'title' | 'label'>,
): boolean {
  const pluginId = quote.pluginId.trim();
  const viewId = derivePluginMentionOpenViewId(quote.mentionId, quote.openViewId);
  if (!pluginId || !viewId) return false;

  const ui = useUiStore.getState();
  const tabId = toPluginTabId(pluginId);
  if (!ui.rightSidePluginSlots[tabId]?.register) {
    const pluginInfo = usePluginStore.getState().plugins.find((p) => p.pluginId === pluginId);
    if (pluginInfo?.enabled && pluginInfo.rightSide?.register) {
      ui.registerRightSidePluginSlot({
        pluginId,
        register: true,
        title: pluginInfo.rightSide.title || pluginInfo.displayName || pluginId,
        description: pluginInfo.description,
        icon: pluginInfo.rightSide.icon,
        sheet: {
          enabled: pluginInfo.rightSide.sheetEnabled,
          policy: pluginInfo.rightSide.sheetPolicy,
          defaultWidthRatio: pluginInfo.rightSide.defaultWidthRatio,
        },
        chromeMode: pluginInfo.rightSide.chromeMode,
        keepAlive: pluginInfo.rightSide.keepAlive,
        registeredViews: pluginInfo.rightSide.registeredViews,
        supportsBoardTracking: Boolean(
          pluginInfo.supportsBoardTracking ||
            pluginInfo.abilitiesProvides?.includes('board.status@v1'),
        ),
      });
    }
  }

  const opened = ui.openPluginInPane(0, pluginId, {
    viewId,
    openSheet: true,
    optimisticTitle: quote.title || quote.label || undefined,
  });
  if (opened) {
    const threadAnchor = parseThreadAnchorFromUrl(quote.mentionId);
    if (threadAnchor) {
      scheduleSduiThreadJump({
        viewId,
        anchorId: threadAnchor.anchorId,
        rawFragment: threadAnchor.rawFragment,
        kind: threadAnchor.kind,
        ...(threadAnchor.numericId ? { numericId: threadAnchor.numericId } : {}),
      });
    }
  }
  return opened;
}
