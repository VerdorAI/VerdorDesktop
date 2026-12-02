import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowUp, Check, ChevronDown, FolderOpen, Loader2 } from 'lucide-react';
import type { HarnessInfo__Output, HarnessKind } from '@shared/types/index';
import { HarnessBrandIcon, ZephyrBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  PromptInput,
  PromptInputActions,
  PromptInputTextarea,
} from '@/components/ui/prompt-input';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getZephyrClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface WelcomeStageProps {
  /** Optional greeting name override. */
  greetingName?: string;
  className?: string;
}

function resolveTimeGreeting(name?: string): string {
  const hour = new Date().getHours();
  const prefix =
    hour >= 5 && hour < 12
      ? '早安'
      : hour >= 12 && hour < 18
        ? '午安'
        : hour >= 18 && hour < 22
          ? '傍晚好'
          : '夜深了';
  return name ? `${prefix}，${name}` : `${prefix}，欢迎回到幽篁`;
}

function resolveHarnessDisplayName(kind: HarnessKind | string, list: readonly HarnessInfo__Output[]): string {
  const matched = list.find((h) => h.kind === kind);
  if (matched?.displayName) return matched.displayName;
  switch (kind) {
    case 'HARNESS_KIND_BAMBOO':
      return 'BambooHarness';
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ACP':
      return 'ACP';
    default:
      return 'BambooHarness';
  }
}

/**
 * Centered new-conversation welcome empty state (`ZephyrRouteViews.SessionEmptyView`).
 * Strictly aligned with `0006-desktop-workbench-v1.html` L724-760:
 * - ZephyrBrandIcon + warm serif greeting + philosophy subtitle
 * - Centered rounded PromptInput with project workspace pill, Harness selector & submit button
 * - Real `createSession` + `submitTurn` navigation to `/nodes/$nodeId/sessions/$sessionId`
 * - 3 quick-start guidance capsules
 */
export const WelcomeStage: React.FC<WelcomeStageProps> = ({ greetingName, className }) => {
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const sessions = useSessionStore((s) => s.sessions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const createSession = useSessionStore((s) => s.createSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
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
        const picked = await getZephyrClient().selectDirectory();
        if (picked) {
          openNewSessionDraft(picked);
          setWorkspaceRoot(picked);
        }
        return;
      } catch {
        // Fallback to manual path dialog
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

    let workspace = effectiveWorkspaceRoot.trim();
    if (!workspace) {
      if (capabilities.canSelectLocalDir) {
        try {
          const picked = await getZephyrClient().selectDirectory();
          if (picked) {
            workspace = picked;
            openNewSessionDraft(picked);
            setWorkspaceRoot(picked);
          }
        } catch {
          // fall through to manual prompt
        }
      }
      if (!workspace) {
        setError('请先指定项目工作区目录，再开启新对话。');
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
        workspaceRoot: workspace,
        harnessKind: selectedHarness,
        title,
      });

      await sendCommand({
        sessionId: created.sessionId,
        submitTurn: { prompt: text },
      });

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
    createSession,
    effectiveWorkspaceRoot,
    navigate,
    openNewSessionDraft,
    prompt,
    selectedHarness,
    sendCommand,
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
        <ZephyrBrandIcon size={38} className="mb-4" />

        <h1 className="font-serif text-[32px] font-medium tracking-[-0.01em] text-foreground">
          {resolveTimeGreeting(greetingName)}
        </h1>
        <p className="mt-1.5 text-[14px] text-muted-foreground">
          隐于数字幽篁之中，以静谧之心破解代码繁局
        </p>

        {/* Centered rounded PromptInput */}
        <PromptInput
          value={prompt}
          onValueChange={setPrompt}
          isLoading={submitting}
          disabled={submitting}
          onSubmit={() => void handleSubmit()}
          className="mt-7 w-full shadow-[0_2px_12px_rgba(0,0,0,0.04)]"
        >
          <PromptInputTextarea
            rows={3}
            placeholder={
              effectiveWorkspaceRoot
                ? `你想在 ${projectName} 中处理哪项任务？`
                : '选择项目工作区，输入任务开启新对话…'
            }
            className="text-[15px]"
          />

          <PromptInputActions>
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleChooseWorkspace()}
                title={effectiveWorkspaceRoot || '选择项目工作区目录'}
                className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-mono text-[12px] text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <span className="truncate">{projectName}</span>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Popover open={harnessMenuOpen} onOpenChange={setHarnessMenuOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    title="选择执行引擎 Harness"
                  >
                    <HarnessBrandIcon kind={String(selectedHarness)} size={15} />
                    <span className="max-w-[140px] truncate">{activeHarnessName}</span>
                    <ChevronDown className="size-3.5 opacity-70" strokeWidth={1.8} />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 p-1.5">
                  <div className="px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
                    选择执行引擎 Harness
                  </div>
                  <div className="space-y-0.5">
                    {selectableHarnesses.map((item) => {
                      const isSelected = item.kind === selectedHarness;
                      return (
                        <button
                          key={item.id || item.kind}
                          type="button"
                          disabled={!item.available}
                          title={
                            item.available
                              ? item.displayName
                              : item.unavailableReason || '当前节点不可用'
                          }
                          onClick={() => {
                            setSelectedHarness(item.kind as HarnessKind);
                            setHarnessMenuOpen(false);
                          }}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                            isSelected ? 'bg-accent text-foreground' : 'hover:bg-accent/70',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <HarnessBrandIcon kind={item.kind} size={16} className="shrink-0" />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-foreground">
                                {item.displayName || item.id}
                              </span>
                              {!item.available ? (
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {item.unavailableReason || '未就绪'}
                                </span>
                              ) : null}
                            </span>
                          </span>
                          {isSelected ? (
                            <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2} />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              <button
                type="button"
                disabled={!prompt.trim() || submitting}
                onClick={() => void handleSubmit()}
                aria-label="开始对话"
                title="发送并创建会话"
                className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-45"
              >
                {submitting ? (
                  <Loader2 className="size-4 spin-slow" strokeWidth={2} />
                ) : (
                  <ArrowUp className="size-4" strokeWidth={2.1} />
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

        {/* 3 quick-start guidance capsules */}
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
            onClick={() => {
              setInspectorTab('worktrees');
              setInspectorOpen(true);
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            查看当前 Worktree 状态
          </button>
        </div>
      </div>

      {/* Manual workspace path dialog (Web runtime or fallback) */}
      <Dialog open={pathDialogOpen} onOpenChange={setPathDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>指定项目工作区目录</DialogTitle>
            <DialogDescription>
              输入目标节点上仓库的绝对路径，用于绑定本次新对话的上下文。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmManualPath} className="space-y-4">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="/Users/name/Projects/ZephyrDesktop"
              autoFocus
              className="flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none"
            />
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setPathDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={!manualPath.trim()}>
                确认目录
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
};
WelcomeStage.displayName = 'WelcomeStage';
