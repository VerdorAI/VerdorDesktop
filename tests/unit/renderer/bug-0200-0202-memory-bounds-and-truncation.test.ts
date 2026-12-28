import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import {
  applyToolCallCompleted,
  applyToolCallDelta,
  applyToolCallStarted,
} from '@/entities/timeline/reducer-tools';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { changeRendererLanguage } from '@/i18n';
import { setVerdorClientForTests } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import {
  getCachedSessionRightSide,
  hydrateSessionFromServer,
  markSessionRightSideDirty,
  resetCoordinatorForNodeSwitch,
} from '@/stores/right-side-session.coordinator';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { FILE_PREVIEW_LIMIT, useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

describe('BUG 0200 / 0202: Bilingual 512KB tool truncation, workspace preview protection/quota & renderer store bounds', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    useBrowserStore.getState().reset();
    useTerminalStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await changeRendererLanguage('zh-CN');
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    useBrowserStore.getState().reset();
    useTerminalStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  it('truncates >512KB streaming tool outputs with localized zh-CN & en-US notices for both main tools and subagent tools', async () => {
    const hugeChunk = 'A'.repeat(300 * 1024);
    const secondChunk = 'B'.repeat(300 * 1024);

    // 1. 中文语种：主工具与子代理工具均按 512KB 截断且输出中文提示。
    await changeRendererLanguage('zh-CN');
    let state = createEmptySessionViewState();
    state = applyToolCallStarted(
      state,
      {
        event: 'toolCallStarted',
        toolCallStarted: { toolCallId: 'tc-main', toolName: 'exec', inputJson: '{"command":"cat big"}' },
      } as unknown as SessionServerFrame__Output,
      '1',
      1000,
      'turn-1',
    );
    state = applyToolCallDelta(
      state,
      {
        event: 'toolCallDelta',
        toolCallDelta: { toolCallId: 'tc-main', toolName: 'exec', outputDelta: hugeChunk, isStderr: false },
      } as unknown as SessionServerFrame__Output,
      '2',
      1010,
      'turn-1',
    );
    state = applyToolCallDelta(
      state,
      {
        event: 'toolCallDelta',
        toolCallDelta: { toolCallId: 'tc-main', toolName: 'exec', outputDelta: secondChunk, isStderr: false },
      } as unknown as SessionServerFrame__Output,
      '3',
      1020,
      'turn-1',
    );

    const mainTool = state.activeTurn?.items.find((i) => i.kind === 'tool_call');
    expect(mainTool?.kind).toBe('tool_call');
    if (mainTool?.kind === 'tool_call') {
      expect(mainTool.output.length).toBeLessThan(520 * 1024);
      expect(mainTool.output).toContain('输出较长');
      expect(mainTool.output.startsWith('A'.repeat(64))).toBe(true);
      expect(mainTool.output.endsWith('B'.repeat(64))).toBe(true);
    }

    // 2. 英文语种：子代理工具流同样按 512KB 截断，且输出英文文案（零硬编码中文）。
    await changeRendererLanguage('en-US');
    let enState = createEmptySessionViewState();
    enState = applyToolCallDelta(
      enState,
      {
        event: 'toolCallDelta',
        toolCallDelta: {
          subagentId: 'sub-1',
          toolCallId: 'tc-sub',
          toolName: 'exec',
          outputDelta: hugeChunk,
          isStderr: false,
        },
      } as unknown as SessionServerFrame__Output,
      '4',
      1030,
      'turn-1',
    );
    enState = applyToolCallDelta(
      enState,
      {
        event: 'toolCallDelta',
        toolCallDelta: {
          subagentId: 'sub-1',
          toolCallId: 'tc-sub',
          toolName: 'exec',
          outputDelta: secondChunk,
          isStderr: false,
        },
      } as unknown as SessionServerFrame__Output,
      '5',
      1040,
      'turn-1',
    );
    const subItem = enState.externalSubagents[0]?.items[0];
    expect(subItem?.kind).toBe('tool_call');
    if (subItem?.kind === 'tool_call') {
      expect(subItem.output.length).toBeLessThan(520 * 1024);
      expect(subItem.output).toContain('Output truncated; middle portion omitted');
      expect(subItem.output).not.toMatch(/[\u4e00-\u9fa5]/);
    }

    // applyToolCallCompleted 仍负责权威最终分类兜底。
    const completedState = applyToolCallCompleted(
      state,
      {
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-main',
          toolName: 'exec',
          output: 'done',
          isError: false,
          durationMs: '42',
        },
      } as unknown as SessionServerFrame__Output,
      '6',
      1050,
      'turn-1',
    );
    const doneTool = completedState.activeTurn?.items.find((i) => i.kind === 'tool_call');
    expect(doneTool?.kind === 'tool_call' && doneTool.status).toBe('completed');
  });

  it('workspace.store: protects activeVisiblePreviewKeys during LRU eviction and enforces 24/16 auto subdir watch quotas (BUG 0202 / 0175)', async () => {
    vi.useFakeTimers();
    const root = '/tmp/proj-quota';
    const watchWorkspaceDirs = vi.fn().mockResolvedValue({ workspaceRoot: root });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    setVerdorClientForTests({
      readWorkspaceFile: vi.fn(async (req: { relativePath: string }) => ({
        textContent: `content:${req.relativePath}`,
        totalBytes: 32,
        truncated: false,
        isBinary: false,
        detectedMime: 'text/plain',
        sha256: `sha-${req.relativePath}`,
      })),
      listDirectory: vi.fn().mockResolvedValue([]),
      watchWorkspaceDirs,
      unwatchWorkspace: vi.fn().mockResolvedValue(undefined),
      getGitStatus: vi.fn().mockResolvedValue({
        isGitRepo: true,
        branch: 'main',
        headCommit: 'abc',
        ahead: 0,
        behind: 0,
        dirty: true,
        changes: Array.from({ length: 40 }, (_, i) => ({
          path: `git-dir-${i}/file.ts`,
          status: 'M',
          staged: false,
          oldPath: '',
          additions: 1,
          deletions: 0,
          hasStats: true,
          isBinary: false,
          stagedAdditions: 0,
          stagedDeletions: 0,
          hasStagedStats: false,
          stagedIsBinary: false,
        })),
      }),
      listWorktrees: vi.fn().mockResolvedValue([]),
    } as never);

    useWorkspaceStore.setState({
      workspaceRoot: root,
      directoryCache: {
        [workspaceCacheKey(root, '')]: Array.from({ length: 30 }, (_, i) => ({
          name: `top-${i}`,
          path: `top-${i}`,
          isDir: true,
          sizeBytes: '0',
          modTimeUnixMs: '0',
          isIgnored: false,
          gitStatus: '',
        })),
      },
    });

    // 1. 验证 BUG 0202 自动子目录监听配额收敛至 24（Git 变更父目录）+ 16（一级子目录）= 40。
    await useWorkspaceStore.getState().loadWorkspaceGit(root);
    useWorkspaceStore.getState().ensureWorkspaceWatch(root, { force: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(watchWorkspaceDirs).toHaveBeenCalled();
    const watchReq = watchWorkspaceDirs.mock.calls.at(-1)?.[0] as { relativeDirs: string[] };
    const watchedDirs = watchReq.relativeDirs;
    const gitDirs = watchedDirs.filter((d) => d.startsWith('git-dir-'));
    const topDirs = watchedDirs.filter((d) => d.startsWith('top-'));
    expect(gitDirs.length).toBe(24);
    expect(topDirs.length).toBe(16);

    // 2. 验证 BUG 0175：当前右侧面板可见预览文件在超出 FILE_PREVIEW_LIMIT 时绝不被淘汰。
    const visibleKey = workspaceCacheKey(root, 'visible.ts');
    useUiStore.setState((prev) => ({
      rightOpen: true,
      panes: [
        {
          ...prev.panes[0],
          sheetOpen: true,
          activeTab: 'files',
          activePluginTabId: null,
          selectedItemPath: 'visible.ts',
          selectedItemRoot: root,
          openFileTabs: [
            { root, path: 'visible.ts', isExternal: false, pinned: false, mode: 'source' },
          ],
        },
        prev.panes[1],
      ],
    }));

    await useWorkspaceStore.getState().readWorkspaceFile(root, 'visible.ts');
    expect(useWorkspaceStore.getState().filePreviewCache[visibleKey]).toBeDefined();

    // 插入带 blob: URL 的普通非可见预览与超过上限的其他预览触发淘汰。
    const evictableKey = workspaceCacheKey(root, 'evictable.png');
    useWorkspaceStore.setState((prev) => ({
      filePreviewCache: {
        ...prev.filePreviewCache,
        [evictableKey]: {
          path: 'evictable.png',
          textContent: '',
          truncated: false,
          isBinary: true,
          binaryObjectUrl: 'blob:evictable-img',
          detectedMime: 'image/png',
          totalBytes: 100,
          sha256: 'sha-evict',
          fetchedUnixMs: Date.now(),
        },
      },
    }));

    for (let i = 0; i < FILE_PREVIEW_LIMIT + 4; i += 1) {
      await useWorkspaceStore.getState().readWorkspaceFile(root, `other-${i}.ts`);
    }

    expect(useWorkspaceStore.getState().filePreviewCache[visibleKey]).toBeDefined();
    expect(useWorkspaceStore.getState().filePreviewCache[evictableKey]).toBeUndefined();
    expect(revokeSpy).toHaveBeenCalledWith('blob:evictable-img');
    expect(Object.keys(useWorkspaceStore.getState().filePreviewCache).length).toBeLessThanOrEqual(
      FILE_PREVIEW_LIMIT,
    );
  });

  it('bounds browser.store snapshots/buckets (protecting live manual tabs), right-side coordinator (24-slot composite key), and terminal.store terminal watch timer', async () => {
    vi.useFakeTimers();
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    // 1. browser.store: 切离会话回收 snapshotDataUrl，16 槽淘汰保护存活手动标签 (!hydratedLazy)。
    const browser = useBrowserStore.getState();
    browser.setActiveSession('sess-live-manual');
    const manualTab = browser.createTab('pane-0', 'https://example.com', { openSheet: false });
    browser.setSnapshotDataUrl(manualTab.surfaceKey, 'blob:snap-manual');

    for (let i = 0; i < 20; i += 1) {
      const sid = `sess-lazy-${i}`;
      useBrowserStore.getState().hydrateSessionManualTabs(sid, {
        'pane-0': {
          tabs: [{ id: `t-${i}`, url: 'https://example.org', title: 'Lazy', preset: 'fill' }],
          active_tab_id: `t-${i}`,
          preset: 'fill',
        },
        'pane-1': { tabs: [], active_tab_id: '', preset: 'fill' },
      });
      useBrowserStore.getState().setActiveSession(sid);
    }

    expect(revokeSpy).toHaveBeenCalledWith('blob:snap-manual');
    expect(useBrowserStore.getState().bySession['sess-live-manual']).toBeDefined();
    expect(useBrowserStore.getState().bySession['sess-live-manual']?.byPane['pane-0'].snapshotDataUrl).toBeNull();
    expect(Object.keys(useBrowserStore.getState().bySession).length).toBeLessThanOrEqual(17);

    // 2. right-side-session.coordinator: 24 槽 LRU 使用复合键且跳过脏条目。
    const sanitizeCtx = {
      validRoots: ['/tmp/ws'],
      hasWorkspaceOrMounts: true,
      validMountIds: [],
      registeredPluginTabIds: [],
      pluginsReady: true,
      validTerminalTaskIds: [],
      terminalTasksReady: true,
      isArchived: false,
    };
    hydrateSessionFromServer('rs-dirty', null, sanitizeCtx, { nodeId: 'node-x', isCurrentActive: false });
    markSessionRightSideDirty('rs-dirty', { nodeId: 'node-x' });
    for (let i = 0; i < 30; i += 1) {
      hydrateSessionFromServer(`rs-clean-${i}`, null, sanitizeCtx, { nodeId: 'node-x', isCurrentActive: false });
    }
    expect(getCachedSessionRightSide('rs-dirty', 'node-x')).toBeDefined();
    expect(getCachedSessionRightSide('rs-clean-0', 'node-x')).toBeUndefined();
    expect(getCachedSessionRightSide('rs-clean-29', 'node-x')).toBeDefined();

    // 3. terminal.store: ensureWatchTask 15s 定时器遇到终态任务自动调用 releaseWatchTask 退订，不再空转。
    const watchBackground = vi.fn().mockResolvedValue({ watching: true });
    const unwatchBackground = vi.fn().mockResolvedValue(undefined);
    setVerdorClientForTests({ watchBackground, unwatchBackground } as never);
    useTerminalStore.setState({
      activeNodeId: 'default',
      tasks: [
        {
          taskId: 'bg-1',
          status: 'TASK_STATUS_RUNNING',
          command: 'sleep 10',
          updatedUnixMs: '1000',
        } as never,
      ],
    });
    await useTerminalStore.getState().ensureWatchTask('bg-1');
    expect(watchBackground).toHaveBeenCalledTimes(1);

    // 任务转为终态后推进 15s，定时器必须经 releaseWatchTask 同步清理 watchedTaskIds 并退订流。
    useTerminalStore.setState({
      tasks: [
        {
          taskId: 'bg-1',
          status: 'TASK_STATUS_EXITED',
          command: 'sleep 10',
          updatedUnixMs: '2000',
        } as never,
      ],
    });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(watchBackground).toHaveBeenCalledTimes(1);
    expect(unwatchBackground).toHaveBeenCalledWith('bg-1');
    expect(useTerminalStore.getState().watchedTaskIds['bg-1']).toBeUndefined();
  });
});
