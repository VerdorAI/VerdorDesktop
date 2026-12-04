/**
 * `[Renderer]` 工作台居中新建会话欢迎舞台组件（对应 `/nodes/$nodeId/` 默认空态路由）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { useNavigate } from '@tanstack/react-router';
import type { HarnessKind } from '@shared/types/index';
import { VerdorBrandIcon } from '@/components/icons';
import { AuthGuideCard } from '@/features/approval';
import {
  ComposerBar,
  isAuthRequiredError,
  type ComposerSubmitOutcome,
} from '@/features/composer/index';
import { extractProjectName } from '@/lib/format';
import { clearInlineMotionFilter, createTransientBlurPreset } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  ManualWorkspacePathDialog,
  resolveHarnessDisplayName,
  resolveTimeGreeting,
} from './WelcomeStageParts';

// ==============================
// 导出 Props 契约与私有授权辅助
// ==============================

/**
 * {@link WelcomeStage} 的组件属性接口。
 */
export interface WelcomeStageProps {
  /** 可选自定义问候称呼（缺省时显示「欢迎回到幽篁」）。 */
  greetingName?: string;
  /** 可选追加至根 `<section>` 容器的自定义类名。 */
  className?: string;
}

interface WelcomeDraftSubmitPayload {
  readonly prompt: string;
  readonly markup?: string;
  readonly mentions: string[];
  readonly harnessKind: HarnessKind;
  readonly modelProvider?: string;
  readonly modelId?: string;
  readonly harnessOptions?: Record<string, string>;
}

interface PendingAuthGuideState {
  readonly providerName: string;
  readonly reason: string;
  readonly authUrl?: string;
  readonly pendingPayload: WelcomeDraftSubmitPayload;
}

const HTTP_URL_REGEX = /https?:\/\/[^\s"'<>)]+/i;

function extractSafeAuthUrl(error: unknown): string | undefined {
  if (error && typeof error === 'object') {
    const rec = error as { authUrl?: unknown; url?: unknown };
    for (const candidate of [rec.authUrl, rec.url]) {
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
        return candidate.trim();
      }
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const matched = msg.match(HTTP_URL_REGEX);
  return matched?.[0];
}

function sanitizeAuthGuideReason(error: unknown): string {
  const raw = (error instanceof Error ? error.message : String(error ?? '')).trim();
  if (!raw) return '当前智能体凭证未就绪或已过期';
  return raw
    .replace(HTTP_URL_REGEX, '')
    .replace(/\b(?:run|execute|运行|执行)\s*`[^`]+`/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ==============================
// 导出欢迎舞台组件
// ==============================

/**
 * `[Renderer]` 居中新对话欢迎空态视图（作为路由槽位 `VerdorRouteViews.SessionEmptyView` 挂载）。
 *
 * @remarks
 * - 直接复用 `design/0019` 独立浮起输入舱 {@link ComposerBar}（`mode="welcome"`），卡片内部零 `hr`
 *   分割线，正下方轻盈上下文底座带集中呈现执行主机、已挂载项目（默认 0 挂载 `纯对话`）与技能入口；
 * - **H08 并发防重入与 `AUTH_REQUIRED` 纯 GUI 闭环**：同步提交锁命中时返回 `'skipped'` 绝不清稿；
 *   首次建会遇到 `AUTH_REQUIRED` 时保留草稿并在 `topDockSlot` 挂载 {@link AuthGuideCard}，
 *   支持系统浏览器授权与一键原地续发；
 * - 兼容旧版守护进程 `legacyDaemonMode`：仅在旧版 Daemon 模式下提示选择本地工作区目录。
 */
export const WelcomeStage: React.FC<WelcomeStageProps> = ({ greetingName, className }) => {
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const sessions = useSessionStore((s) => s.sessions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const createSession = useSessionStore((s) => s.createSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const legacyDaemonMode = Boolean(unsupportedByNode[nodeKey]);

  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const heroMotionRef = React.useRef<HTMLDivElement | null>(null);
  const suggestionsMotionRef = React.useRef<HTMLDivElement | null>(null);
  const welcomeEnterPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: 0,
        yPx: 8,
        durationMs: 200,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible],
  );

  React.useEffect(() => {
    if (!welcomeEnterPreset.enabled) {
      clearInlineMotionFilter(heroMotionRef.current);
      clearInlineMotionFilter(suggestionsMotionRef.current);
    }
  }, [welcomeEnterPreset.enabled]);

  const capabilities = getPlatformCapabilities();

  const draftSelectedRoot = React.useMemo(() => {
    if (draftRepoIds.length === 0) return '';
    const firstRepo = registeredRepos.find((repo) => draftRepoIds.includes(repo.repoId));
    return sanitizeWorkspaceRpcRoot(firstRepo?.originRootPath);
  }, [draftRepoIds, registeredRepos]);

  // 正常虚拟项目模式下默认 0 挂载纯对话（不继承历史会话的 p/<hash> 投影目录）；仅在旧版 Daemon 降级态回退历史路径。
  const effectiveWorkspaceRoot = legacyDaemonMode
    ? sanitizeWorkspaceRpcRoot(draftWorkspaceRoot || sessions[0]?.workspaceRoot)
    : draftSelectedRoot;

  const defaultHarnessKind = React.useMemo<HarnessKind>(() => {
    const firstAvailable = harnesses.find(
      (h) => h.available && String(h.kind) !== 'HARNESS_KIND_ACP',
    );
    if (firstAvailable?.kind) return firstAvailable.kind as HarnessKind;
    return 'HARNESS_KIND_BAMBOO';
  }, [harnesses]);

  const [draftMarkup, setDraftMarkup] = React.useState('');
  const [syncVersion, setSyncVersion] = React.useState(0);
  const [selectedHarness, setSelectedHarness] = React.useState<HarnessKind>(defaultHarnessKind);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [authGuide, setAuthGuide] = React.useState<PendingAuthGuideState | null>(null);
  const [pathDialogOpen, setPathDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState(effectiveWorkspaceRoot);

  // H08：同步并发锁，确保连按 Enter 命中锁时立即返回 'skipped' 且绝不清空草稿。
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    if (
      harnesses.length > 0 &&
      !harnesses.some((h) => h.kind === selectedHarness && h.available)
    ) {
      setSelectedHarness(defaultHarnessKind);
    }
  }, [defaultHarnessKind, harnesses, selectedHarness]);

  const projectName = effectiveWorkspaceRoot
    ? extractProjectName(effectiveWorkspaceRoot)
    : '选择工作区';

  const handleChooseWorkspace = React.useCallback(async () => {
    setError(null);
    if (capabilities.canSelectLocalDir) {
      try {
        const picked = await getVerdorClient().selectDirectory();
        if (picked) {
          openNewSessionDraft(picked);
          setWorkspaceRoot(picked);
        }
        return;
      } catch {
        // 原生目录弹窗不可用时安全降级为手动路径输入弹窗。
      }
    }
    setManualPath(effectiveWorkspaceRoot);
    setPathDialogOpen(true);
  }, [capabilities.canSelectLocalDir, effectiveWorkspaceRoot, openNewSessionDraft, setWorkspaceRoot]);

  const handleConfirmManualPath = React.useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = manualPath.trim();
      if (!trimmed) return;
      openNewSessionDraft(trimmed);
      setWorkspaceRoot(trimmed);
      setPathDialogOpen(false);
    },
    [manualPath, openNewSessionDraft, setWorkspaceRoot],
  );

  const handleSubmitDraft = React.useCallback(
    async (payload: WelcomeDraftSubmitPayload): Promise<ComposerSubmitOutcome> => {
      const text = payload.prompt.trim();
      if (!text || submittingRef.current) {
        return 'skipped';
      }

      let workspace = legacyDaemonMode ? effectiveWorkspaceRoot.trim() : '';
      if (legacyDaemonMode && !workspace) {
        if (capabilities.canSelectLocalDir) {
          try {
            const picked = await getVerdorClient().selectDirectory();
            if (picked) {
              workspace = picked;
              openNewSessionDraft(picked);
              setWorkspaceRoot(picked);
            }
          } catch {
            // 降级进入下方的手动工作区路径引导。
          }
        }
        if (!workspace) {
          const msg = '当前连接的服务版本较旧，请先选择项目文件夹再开启对话。';
          setError(msg);
          setManualPath('');
          setPathDialogOpen(true);
          return 'skipped';
        }
      }

      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      try {
        const title = text.length > 36 ? `${text.slice(0, 36)}…` : text;
        const created = await createSession({
          workspaceRoot: legacyDaemonMode ? workspace : '',
          ...(legacyDaemonMode ? {} : { repoIds: [...draftRepoIds] }),
          harnessKind: payload.harnessKind,
          ...(payload.modelProvider ? { modelProvider: payload.modelProvider } : {}),
          ...(payload.modelId ? { modelId: payload.modelId } : {}),
          ...(payload.harnessOptions && Object.keys(payload.harnessOptions).length > 0
            ? { harnessOptions: payload.harnessOptions }
            : {}),
          title,
        });

        await sendCommand({
          sessionId: created.sessionId,
          submitTurn: {
            prompt: text,
            mentions: payload.mentions,
            ...(payload.modelProvider ? { modelProvider: payload.modelProvider } : {}),
            ...(payload.modelId ? { modelId: payload.modelId } : {}),
          },
        });

        if (!legacyDaemonMode) {
          setDraftRepoIds([]);
        }

        setAuthGuide(null);
        setDraftMarkup('');
        setSyncVersion((v) => v + 1);

        const targetNodeId = activeNodeId || useConnectionStore.getState().activeNodeId;
        if (targetNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: targetNodeId, sessionId: created.sessionId },
          });
        }
        return 'sent';
      } catch (err) {
        if (isAuthRequiredError(err)) {
          setError(null);
          setAuthGuide({
            providerName: resolveHarnessDisplayName(payload.harnessKind, harnesses),
            reason: sanitizeAuthGuideReason(err),
            authUrl: extractSafeAuthUrl(err),
            pendingPayload: payload,
          });
          return 'failed';
        }
        setError(err instanceof Error ? err.message : String(err));
        return 'failed';
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [
      activeNodeId,
      capabilities.canSelectLocalDir,
      createSession,
      draftRepoIds,
      effectiveWorkspaceRoot,
      harnesses,
      legacyDaemonMode,
      navigate,
      openNewSessionDraft,
      sendCommand,
      setDraftRepoIds,
      setWorkspaceRoot,
    ],
  );

  const handleResumeAuthSubmit = React.useCallback(async () => {
    if (!authGuide) return;
    await handleSubmitDraft(authGuide.pendingPayload);
  }, [authGuide, handleSubmitDraft]);

  const handleOpenSettings = React.useCallback(
    (section: 'projects' | 'harnesses') => {
      const targetNodeId = activeNodeId || useConnectionStore.getState().activeNodeId;
      if (!targetNodeId) return;
      void navigate({
        to: '/nodes/$nodeId/settings',
        params: { nodeId: targetNodeId },
        search: { section },
      });
    },
    [activeNodeId, navigate],
  );

  const latestSession = sessions[0] ?? null;

  const welcomePlaceholder = legacyDaemonMode
    ? effectiveWorkspaceRoot
      ? `你想在 ${projectName} 中处理哪项任务？`
      : '选择项目文件夹，输入任务开启新对话…'
    : '有什么可以帮你？输入 @ 引用文件，/ 使用指令…';

  const authDockNode = authGuide ? (
    <AuthGuideCard
      providerName={authGuide.providerName}
      reason={authGuide.reason}
      authUrl={authGuide.authUrl}
      busy={submitting}
      onResumeSubmit={handleResumeAuthSubmit}
      onDismiss={() => setAuthGuide(null)}
    />
  ) : null;

  return (
    <section
      data-slot="welcome-stage"
      className={cn(
        'contain-panel flex h-full w-full flex-col items-center justify-center overflow-y-auto px-6 pb-16',
        className,
      )}
    >
      <div className="flex w-full max-w-[740px] flex-col items-center">
        <m.div
          ref={heroMotionRef}
          initial={welcomeEnterPreset.initial}
          animate={welcomeEnterPreset.animate}
          transition={welcomeEnterPreset.transition}
          onAnimationComplete={() => clearInlineMotionFilter(heroMotionRef.current)}
          className="flex flex-col items-center"
        >
          <VerdorBrandIcon size={38} className="mb-4" />

          <h1 className="font-serif text-[32px] font-medium tracking-[-0.01em] text-foreground">
            {resolveTimeGreeting(greetingName)}
          </h1>
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            隐于数字幽篁之中，以静谧之心破解代码繁局
          </p>
        </m.div>

        {/* 复用独立浮起零 hr 输入舱、AUTH_REQUIRED 纯 GUI 引导卡与下方轻盈上下文底座带 */}
        <ComposerBar
          mode="welcome"
          sessionId={null}
          workspaceRoot={effectiveWorkspaceRoot}
          draftMarkup={draftMarkup}
          syncVersion={syncVersion}
          onDraftMarkupChange={setDraftMarkup}
          selectedHarnessKind={selectedHarness}
          onHarnessChange={setSelectedHarness}
          onSubmitDraft={handleSubmitDraft}
          topDockSlot={authDockNode}
          submitting={submitting}
          placeholder={welcomePlaceholder}
          onChooseLegacyWorkspace={() => void handleChooseWorkspace()}
          legacyWorkspaceRoot={effectiveWorkspaceRoot}
          onOpenConnectNodes={() => void navigate({ to: '/connect' })}
          onOpenProjectSettings={() => handleOpenSettings('projects')}
          onOpenSettings={() => handleOpenSettings('harnesses')}
          className="mt-7 w-full"
        />

        {error ? (
          <div
            role="alert"
            className="mt-3 w-full rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-[12.5px] text-destructive"
          >
            {error}
          </div>
        ) : null}

        {/* 快捷起步胶囊（仅展示当前立即可执行的正面建议） */}
        <m.div
          ref={suggestionsMotionRef}
          data-slot="welcome-suggestions"
          initial={welcomeEnterPreset.initial}
          animate={welcomeEnterPreset.animate}
          transition={welcomeEnterPreset.transition}
          onAnimationComplete={() => clearInlineMotionFilter(suggestionsMotionRef.current)}
          className="mt-4 flex flex-wrap justify-center gap-2"
        >
          <button
            type="button"
            data-slot="welcome-suggestion-primary"
            onClick={() => {
              if (latestSession && activeNodeId) {
                void navigate({
                  to: '/nodes/$nodeId/sessions/$sessionId',
                  params: { nodeId: activeNodeId, sessionId: latestSession.sessionId },
                });
              } else {
                setDraftMarkup('帮我梳理当前项目的目录结构与模块职责。');
                setSyncVersion((v) => v + 1);
              }
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {latestSession
              ? `继续「${(latestSession.title || '最近对话').slice(0, 18)}」`
              : '梳理项目目录与模块职责'}
          </button>

          <button
            type="button"
            data-slot="welcome-suggestion-troubleshoot"
            onClick={() => {
              setDraftMarkup('帮我排查最近的构建或测试报错，定位根因并给出修复方案。');
              setSyncVersion((v) => v + 1);
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            排查构建或测试报错
          </button>

          <button
            type="button"
            data-slot="welcome-suggestion-connect-remote"
            onClick={() => void navigate({ to: '/connect' })}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            连接远端设备
          </button>
        </m.div>
      </div>

      <ManualWorkspacePathDialog
        open={pathDialogOpen}
        onOpenChange={setPathDialogOpen}
        manualPath={manualPath}
        onManualPathChange={setManualPath}
        onSubmit={handleConfirmManualPath}
      />
    </section>
  );
};
WelcomeStage.displayName = 'WelcomeStage';
