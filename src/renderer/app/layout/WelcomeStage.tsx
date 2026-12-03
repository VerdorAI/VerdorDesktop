/**
 * `[Renderer]` 工作台居中新建会话欢迎舞台组件（对应 `/nodes/$nodeId/` 默认空态路由）。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowUp, FolderOpen, Loader2 } from 'lucide-react';
import type { HarnessInfo__Output, HarnessKind } from '@shared/types/index';
import { VerdorBrandIcon } from '@/components/icons';
import {
  PromptInput,
  PromptInputActions,
  PromptInputTextarea,
} from '@/components/ui/prompt-input';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import { buildPromptWithQuotes, extractMentionsFromPrompt } from '@/features/composer/composerTriggers';
import { ProjectMountCapsule } from '@/features/project-library';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  HarnessSelectorPopover,
  ManualWorkspacePathDialog,
  resolveHarnessDisplayName,
  resolveTimeGreeting,
} from './WelcomeStageParts';

// ==============================
// 导出 Props 契约与欢迎舞台组件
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

/**
 * `[Renderer]` 居中新对话欢迎空态视图（作为路由槽位 `VerdorRouteViews.SessionEmptyView` 挂载）。
 *
 * @remarks
 * - **核心布局**：在主画布垂直居中展示品牌标识、基于时段生成的衬线体问候语、圆角
 *   `PromptInput`（内部使用受控 `value`/`onValueChange` 绑定组件本地草稿状态），以及 3 个快捷引导胶囊；
 * - **工作区与跨运行时降级**：当处于 Electron 运行时（`canSelectLocalDir === true`）点击工作区胶囊
 *   或提交时无绑定目录，优先调用原生系统目录选择器；在纯 Web 运行时或原生选择器抛出异常时，
 *   自动打开 {@link ManualWorkspacePathDialog} 降级为手动输入节点绝对路径；
 * - **发起会话流程**：提交后串行调用 `createSession` 与 `sendCommand({ submitTurn })`，
 *   成功后立即导航跳转至 `/nodes/$nodeId/sessions/$sessionId`；
 * - **祖先约束**：必须在 TanStack Router 与 `TooltipProvider`（内部胶囊/弹窗）子树内渲染，
 *   并依赖父容器提供明确可用高度以实现居中排版。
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

  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const effectiveWorkspaceRoot =
    draftWorkspaceRoot || sessions[0]?.workspaceRoot || '';

  const defaultHarnessKind = React.useMemo<HarnessKind>(() => {
    const firstAvailable = harnesses.find((h) => h.available);
    if (firstAvailable?.kind) return firstAvailable.kind as HarnessKind;
    return 'HARNESS_KIND_BAMBOO';
  }, [harnesses]);

  const [prompt, setPrompt] = React.useState('');
  const [selectedHarness, setSelectedHarness] = React.useState<HarnessKind>(defaultHarnessKind);
  const [harnessMenuOpen, setHarnessMenuOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pathDialogOpen, setPathDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState(effectiveWorkspaceRoot);

  React.useEffect(() => {
    if (harnesses.length > 0 && !harnesses.some((h) => h.kind === selectedHarness && h.available)) {
      setSelectedHarness(defaultHarnessKind);
    }
  }, [defaultHarnessKind, harnesses, selectedHarness]);

  const projectName = effectiveWorkspaceRoot
    ? extractProjectName(effectiveWorkspaceRoot)
    : '选择工作区';

  const handleChooseWorkspace = async () => {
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
  };

  const handleConfirmManualPath = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualPath.trim();
    if (!trimmed) return;
    openNewSessionDraft(trimmed);
    setWorkspaceRoot(trimmed);
    setPathDialogOpen(false);
  };

  const handleSubmit = React.useCallback(async () => {
    const text = prompt.trim();
    if (!text || submitting) return;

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
        setError('当前连接的旧版守护进程需先指定项目工作区目录，再开启新对话。');
        setManualPath('');
        setPathDialogOpen(true);
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const title = text.length > 36 ? `${text.slice(0, 36)}…` : text;
      const created = await createSession({
        workspaceRoot: legacyDaemonMode ? workspace : '',
        ...(legacyDaemonMode ? {} : { repoIds: [...draftRepoIds] }),
        harnessKind: selectedHarness,
        title,
      });

      const { finalPrompt, mergeMentions } = buildPromptWithQuotes(text, composerQuotes);
      await sendCommand({
        sessionId: created.sessionId,
        submitTurn: { prompt: finalPrompt, mentions: mergeMentions(extractMentionsFromPrompt(text)) },
      });
      composerQuotes.forEach(({ id }) => removeComposerQuote(id));
      if (!legacyDaemonMode) {
        setDraftRepoIds([]);
      }

      setPrompt('');

      const targetNodeId = activeNodeId || useConnectionStore.getState().activeNodeId;
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId: targetNodeId, sessionId: created.sessionId },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }, [
    activeNodeId,
    capabilities.canSelectLocalDir,
    composerQuotes,
    createSession,
    draftRepoIds,
    effectiveWorkspaceRoot,
    legacyDaemonMode,
    navigate,
    openNewSessionDraft,
    prompt,
    removeComposerQuote,
    selectedHarness,
    sendCommand,
    setDraftRepoIds,
    setWorkspaceRoot,
    submitting,
  ]);

  const latestSession = sessions[0] ?? null;

  const selectableHarnesses = React.useMemo<HarnessInfo__Output[]>(() => {
    if (harnesses.length > 0) return harnesses;
    return [
      {
        id: 'bamboo',
        kind: 'HARNESS_KIND_BAMBOO',
        displayName: 'BambooHarness',
        version: '',
        protocol: 'native',
        available: true,
        unavailableReason: '',
        capabilities: null,
      },
    ];
  }, [harnesses]);

  const activeHarnessName = resolveHarnessDisplayName(selectedHarness, selectableHarnesses);

  return (
    <section
      data-slot="welcome-stage"
      className={cn(
        'contain-panel flex h-full w-full flex-col items-center justify-center overflow-y-auto px-6 pb-16',
        className,
      )}
    >
      <div className="flex w-full max-w-[680px] flex-col items-center">
        <VerdorBrandIcon size={38} className="mb-4" />

        <h1 className="font-serif text-[32px] font-medium tracking-[-0.01em] text-foreground">
          {resolveTimeGreeting(greetingName)}
        </h1>
        <p className="mt-1.5 text-[14px] text-muted-foreground">
          隐于数字幽篁之中，以静谧之心破解代码繁局
        </p>

        {/* 居中圆角对话发起输入框 */}
        <PromptInput
          value={prompt}
          onValueChange={setPrompt}
          isLoading={submitting}
          disabled={submitting}
          onSubmit={() => void handleSubmit()}
          className="mt-7 w-full shadow-[0_2px_12px_rgba(0,0,0,0.04)]"
        >
          <ComposerAttachments quotes={composerQuotes} onRemoveQuote={removeComposerQuote} />
          <PromptInputTextarea
            rows={3}
            placeholder={
              legacyDaemonMode
                ? effectiveWorkspaceRoot
                  ? `你想在 ${projectName} 中处理哪项任务？`
                  : '选择项目工作区，输入任务开启新对话…'
                : draftRepoIds.length > 0
                  ? `已选 ${draftRepoIds.length} 个项目，直接输入任务开启新对话…`
                  : registeredRepos.length > 0
                    ? '直接提问开启对话，或随时挂载项目库中的仓库…'
                    : '直接提问开启新对话，亦可稍后在顶栏挂载项目…'
            }
            className="text-[15px]"
          />

          <PromptInputActions>
            <div className="flex min-w-0 items-center gap-1.5">
              {legacyDaemonMode ? (
                <button
                  type="button"
                  onClick={() => void handleChooseWorkspace()}
                  title={effectiveWorkspaceRoot || '选择项目工作区目录'}
                  className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-mono text-[12px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  <FolderOpen
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  <span className="truncate">{projectName}</span>
                </button>
              ) : (
                <ProjectMountCapsule mode="draft" />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <HarnessSelectorPopover
                open={harnessMenuOpen}
                onOpenChange={setHarnessMenuOpen}
                selectedHarness={selectedHarness}
                onSelectHarness={setSelectedHarness}
                selectableHarnesses={selectableHarnesses}
                activeHarnessName={activeHarnessName}
              />

              <button
                type="button"
                disabled={!prompt.trim() || submitting}
                onClick={() => void handleSubmit()}
                aria-label="开始对话"
                title="发送并创建会话"
                className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-45"
              >
                {submitting ? (
                  <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
                ) : (
                  <ArrowUp className="size-4" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </PromptInputActions>
        </PromptInput>

        {error ? (
          <div className="mt-3 w-full rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-[12.5px] text-destructive">
            {error}
          </div>
        ) : null}

        {/* 三枚快速起步引导胶囊 */}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (latestSession && activeNodeId) {
                void navigate({
                  to: '/nodes/$nodeId/sessions/$sessionId',
                  params: { nodeId: activeNodeId, sessionId: latestSession.sessionId },
                });
              } else {
                setPrompt('帮我梳理当前仓库的核心目录结构与模块依赖关系。');
              }
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {latestSession
              ? `继续「${(latestSession.title || '最近对话').slice(0, 18)}」`
              : '梳理仓库目录与核心模块'}
          </button>

          <button
            type="button"
            onClick={() => void navigate({ to: '/connect' })}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            切换远端 Hub E2EE 节点
          </button>

          <button
            type="button"
            data-open-diff="true"
            onClick={() => {
              openModuleInPane(0, 'git');
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            打开右侧 Git 变更面板
          </button>
        </div>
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
