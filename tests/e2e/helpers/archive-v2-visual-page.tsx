/**
 * `[E2E Helper]` 会话归档 V2 双主题实机几何与视觉验收夹具（`design/0042` / `plan/0085`）。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { domMax, LazyMotion } from 'motion/react';
import type {
  ArchiveSessionPreviewItem__Output,
  PendingApproval__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { ArchiveConfirmModal } from '@/features/archive/ArchiveConfirmModal';
import { initRendererI18n, rendererI18n } from '@/i18n';
import '@/styles/globals.css';

const stage = document.createElement('div');
stage.style.cssText =
  'min-height:100vh;width:100%;padding:24px;background:var(--background);color:var(--foreground);';
document.body.append(stage);

const root = createRoot(stage);

type ScenarioMode = 'single-normal' | 'single-danger' | 'batch' | 'mcp-approval';

export interface ArchiveVisualSnapshot {
  label: string;
  horizontalOverflowPx: number;
  exceedsViewportRightPx: number;
  exceedsViewportBottomPx: number;
  primaryButtonDisabled: boolean;
  hasAlwaysAllowButton: boolean;
  elementCount: number;
}

function makeSession(id: string, title: string, pinned = false): SessionSummary__Output {
  return {
    sessionId: id,
    title,
    workspaceRoot: '/Users/demo/Verdor',
    effectiveCwd: '/Users/demo/Verdor',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '12',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000001000',
    modelProvider: 'openai',
    modelId: 'gpt-5',
    undoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '12',
    pendingContextDeltaCount: 0,
    pinned,
    forkedFromSessionId: '',
    redoCount: 0,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    providerId: 'bamboo',
    controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '1',
    segmentCount: 1,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

const NORMAL_PREVIEW: ArchiveSessionPreviewItem__Output = {
  sessionId: 'sess-normal',
  title: '重构归档确认流程与 30 天快照机制',
  pinned: false,
  alreadyArchived: false,
  highestRisk: 'ARCHIVE_RISK_LEVEL_NOTICE',
  isRunning: false,
  activeSubsessionCount: 0,
  pendingApprovalCount: 0,
  pendingDeliveryCount: 0,
  sessionBackgroundTaskCount: 1,
  totalSubsessionCount: 0,
  hasBrowserSession: false,
  mainRepos: [
    {
      mountKey: 'm-main',
      repoId: 'repo-doc',
      mountAlias: 'VerdorDocument',
      originRootPath: '/Users/demo/VerdorDocument',
      currentBranch: 'main',
      isDirty: true,
      changedFileCount: 3,
      untrackedFileCount: 1,
      statusUnavailable: false,
    },
  ],
  worktrees: [
    {
      mountKey: 'm-wt',
      repoId: 'repo-desktop',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/Users/demo/VerdorDesktop',
      worktreePath: '/Users/demo/.verdor-worktrees/wt-archive',
      worktreeBranch: 'feat/archive-v2',
      mainBranch: 'main',
      aheadCount: 2,
      behindCount: 0,
      isDirty: true,
      changedFileCount: 4,
      untrackedFileCount: 1,
      isShared: false,
      dirMissing: false,
      canSnapshot: true,
      canForceRemove: true,
      riskLevel: 'ARCHIVE_RISK_LEVEL_SAFE',
      riskReasonCode: '',
      riskDetail: '',
      skippedEntries: [],
      recommendedAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
    },
  ],
  tempCloneMounts: [],
};

const DANGER_PREVIEW: ArchiveSessionPreviewItem__Output = {
  ...NORMAL_PREVIEW,
  sessionId: 'sess-danger',
  title: '处理超大二进制资源与冲突工作树',
  highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER',
  mainRepos: [],
  worktrees: [
    {
      ...NORMAL_PREVIEW.worktrees[0],
      mountKey: 'm-wt-danger',
      mountAlias: 'engineering-docs',
      worktreeBranch: 'feat/media-assets',
      canSnapshot: false,
      canForceRemove: true,
      riskLevel: 'ARCHIVE_RISK_LEVEL_DANGER',
      riskReasonCode: 'PATCH_TOO_LARGE',
      riskDetail: '工作树提交与未提交变更超过 16 MiB 快照上限',
      skippedEntries: ['assets/recording.mp4', 'nested-subrepo/'],
      recommendedAction: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
    },
  ],
};

const MCP_APPROVAL: PendingApproval__Output = {
  approvalId: 'apr-archive-1',
  sessionId: 'sess-normal',
  turnId: 'turn-9',
  toolCallId: 'tc-archive-1',
  toolName: 'request_session_archive',
  inputJson: JSON.stringify({
    reason: '全部四仓单测与构建校验已通过，当前任务已闭环，建议在本轮结束后归档收纳对话。',
    worktree_action: 'snapshot_and_remove',
    preview: {
      available: true,
      snapshot_retention_days: 30,
      highest_risk: 'notice',
      is_running: true,
      active_subsession_count: 0,
      pending_approval_count: 0,
      pending_delivery_count: 0,
      session_background_task_count: 1,
      total_subsession_count: 0,
      has_browser_session: false,
      main_repos: [
        {
          mount_key: 'm-main',
          mount_alias: 'VerdorDocument',
          current_branch: 'main',
          is_dirty: true,
          changed_file_count: 2,
          untracked_file_count: 0,
          status_unavailable: false,
        },
      ],
      worktrees: [
        {
          mount_key: 'm-wt',
          mount_alias: 'VerdorDesktop',
          worktree_branch: 'feat/archive-v2',
          main_branch: 'main',
          ahead_count: 2,
          behind_count: 0,
          is_dirty: false,
          changed_file_count: 0,
          untracked_file_count: 0,
          is_shared: false,
          dir_missing: false,
          can_snapshot: true,
          risk_level: 'safe',
          risk_reason_code: '',
          risk_detail: '',
          recommended_action: 'snapshot_and_remove',
        },
      ],
    },
  }),
  reason: '建议在本轮结束后归档对话',
  supportsRewrite: false,
  createdUnixMs: '1700000001000',
  originSessionId: '',
  syncProjectIds: [],
  expandsParentScope: false,
  interactionKind: '',
  options: [],
  placeholder: '',
  prefill: '',
  subagentId: '',
  subagentTitle: '',
  elicitationId: '',
  elicitationUrl: '',
  originHarnessKind: 'HARNESS_KIND_BAMBOO',
  originModelId: 'gpt-5',
  originTitle: '',
  decisionContext: '',
  toolMeta: null,
};

const noop = () => {};

function renderElement(mode: ScenarioMode) {
  if (mode === 'mcp-approval') {
    return (
      <div className="mx-auto max-w-[720px] pt-10">
        <ApprovalItem
          approval={MCP_APPROVAL}
          variant="dock"
          showConnector={false}
          isPrimaryShortcutTarget
          onDecide={async () => {}}
        />
      </div>
    );
  }
  const sessions =
    mode === 'batch'
      ? [
          makeSession('sess-normal', NORMAL_PREVIEW.title),
          makeSession('sess-danger', DANGER_PREVIEW.title),
          makeSession('sess-pin', '已置顶的核心发布说明', true),
        ]
      : [makeSession(mode === 'single-danger' ? 'sess-danger' : 'sess-normal', mode === 'single-danger' ? DANGER_PREVIEW.title : NORMAL_PREVIEW.title)];
  const previewItems =
    mode === 'batch'
      ? [
          NORMAL_PREVIEW,
          DANGER_PREVIEW,
          { ...NORMAL_PREVIEW, sessionId: 'sess-pin', title: '已置顶的核心发布说明', pinned: true, mainRepos: [], worktrees: [] },
        ]
      : [mode === 'single-danger' ? DANGER_PREVIEW : NORMAL_PREVIEW];

  return (
    <ArchiveConfirmModal
      open
      batch={mode === 'batch'}
      groupName={mode === 'batch' ? '更早' : undefined}
      sessions={sessions}
      loading={false}
      submitting={false}
      legacyMode={false}
      previewItems={previewItems}
      snapshotRetentionDays={30}
      driftError={null}
      submitError={null}
      onRefreshPreview={noop}
      onCancel={noop}
      onConfirm={noop}
    />
  );
}

async function waitFrames(count = 4) {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

declare global {
  interface Window {
    archiveV2VisualTest?: {
      renderScenario(opts: {
        mode: ScenarioMode;
        palette: 'qinqi' | 'moon';
        theme: 'light' | 'dark';
        selectForceRemove?: boolean;
        label: string;
      }): Promise<ArchiveVisualSnapshot>;
    };
  }
}

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  window.archiveV2VisualTest = {
    async renderScenario(opts) {
      const html = document.documentElement;
      html.setAttribute('data-palette', opts.palette);
      html.setAttribute('data-theme', opts.theme);
      html.classList.toggle('dark', opts.theme === 'dark');

      root.render(
        <I18nextProvider i18n={rendererI18n}>
          <LazyMotion features={domMax} strict>
            {renderElement(opts.mode)}
          </LazyMotion>
        </I18nextProvider>,
      );
      await waitFrames(6);

      if (opts.selectForceRemove) {
        const forceRadio = document.querySelector<HTMLElement>(
          '[data-slot="archive-wt-option-force"], [value="ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT"]',
        );
        forceRadio?.click();
        await waitFrames(5);
      }

      const target =
        opts.mode === 'mcp-approval'
          ? document.querySelector<HTMLElement>('[data-slot="session-archive-approval-card"]')
          : document.querySelector<HTMLElement>('[role="dialog"]');
      if (!target) {
        throw new Error(`target container not found for ${opts.label}`);
      }
      const rect = target.getBoundingClientRect();
      const confirmBtn = target.querySelector<HTMLButtonElement>(
        '[data-slot="archive-modal-confirm-btn"]',
      );
      const buttons = Array.from(target.querySelectorAll('button'));
      const hasAlwaysAllowButton = buttons.some((b) =>
        /始终允许|总是允许|allow always/i.test(b.textContent ?? ''),
      );

      return {
        label: opts.label,
        horizontalOverflowPx: Math.max(0, Math.round(target.scrollWidth - target.clientWidth)),
        exceedsViewportRightPx: Math.max(0, Math.round(rect.right - window.innerWidth)),
        exceedsViewportBottomPx: Math.max(0, Math.round(rect.bottom - window.innerHeight)),
        primaryButtonDisabled: Boolean(confirmBtn?.disabled),
        hasAlwaysAllowButton,
        elementCount: target.querySelectorAll('*').length,
      };
    },
  };
});
