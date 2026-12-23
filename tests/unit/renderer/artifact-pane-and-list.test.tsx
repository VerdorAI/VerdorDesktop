import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ArtifactSummaryDto,
  ArtifactTypeDescriptorDto,
  ArtifactVersionFileDto,
  ArtifactVersionSummaryDto,
  GetArtifactDiffResultDto,
} from '@shared/types/artifact';
import type { PluginInfoDto } from '@shared/types/index';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current
        ? hookBridge.current.useState(...args)
        : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current
        ? hookBridge.current.useMemo(...args)
        : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current
        ? hookBridge.current.useCallback(...args)
        : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current
        ? hookBridge.current.useRef(...args)
        : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...args)
        : actual.useEffect(...args)) as typeof actual.useEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current
        ? hookBridge.current.useContext(...args)
        : actual.useContext(...args)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => null,
}));

const capturedPluginPaneCalls = vi.hoisted(
  () => [] as Array<{ pluginId: string; slot: string; viewId?: string }>,
);

vi.mock('@/features/plugins/PluginPaneContent', () => ({
  PluginPaneContent: (props: { pluginId: string; slot: string; viewId?: string }) => {
    capturedPluginPaneCalls.push({
      pluginId: props.pluginId,
      slot: props.slot,
      viewId: props.viewId,
    });
    return React.createElement(
      'div',
      {
        'data-slot': 'mock-plugin-pane-content',
        'data-plugin-id': props.pluginId,
        'data-plugin-slot': props.slot,
        'data-plugin-view-id': props.viewId ?? '',
      },
      `plugin:${props.pluginId}:${props.viewId ?? ''}`,
    );
  },
}));

import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { ArtifactDiffView } from '@/features/right-side/artifacts/ArtifactDiffView';
import { ArtifactFallbackView } from '@/features/right-side/artifacts/ArtifactFallbackView';
import {
  ArtifactList,
  filterVisibleArtifacts,
} from '@/features/right-side/artifacts/ArtifactList';
import {
  ArtifactSessionCard,
  extractArtifactSessionCardData,
} from '@/features/right-side/artifacts/ArtifactSessionCard';
import { ArtifactTrashDrawer } from '@/features/right-side/artifacts/ArtifactTrashDrawer';
import { ArtifactVersionHistory } from '@/features/right-side/artifacts/ArtifactVersionHistory';
import {
  buildPluginArtifactViewId,
  PluginArtifactViewer,
} from '@/features/right-side/artifacts/PluginArtifactViewer';
import { RightArtifactsPane } from '@/features/right-side/artifacts/RightArtifactsPane';
import { setVerdorClientForTests } from '@/platform/runtime';
import { artifactDiffKey, useArtifactStore } from '@/stores/artifact.store';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { createDefaultPane, useUiStore } from '@/stores/ui.store';

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) {
      findAllElements(child, predicate, acc);
    }
    return acc;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) acc.push(el);
  if (el.props && 'children' in el.props) {
    findAllElements(el.props.children as React.ReactNode, predicate, acc);
  }
  return acc;
}

function makeArtifact(overrides: Partial<ArtifactSummaryDto> = {}): ArtifactSummaryDto {
  return {
    artifactId: 'art_01JTEST0000000000000000001',
    daemonId: 'daemon-local',
    projectId: 'proj-1',
    creatorSessionId: 'sess-1',
    latestSessionId: 'sess-1',
    title: '架构设计文档',
    typeName: 'document',
    providerPluginId: '',
    headVersion: 2,
    seenVersion: 1,
    linkedMountId: '',
    linkedRelativePath: '',
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_120_000,
    deletedUnixMs: 0,
    openCommentCount: 3,
    unsentCommentCount: 1,
    activeHold: null,
    ...overrides,
  };
}

function makeVersionSummary(
  overrides: Partial<ArtifactVersionSummaryDto> = {},
): ArtifactVersionSummaryDto {
  return {
    artifactId: 'art_01JTEST0000000000000000001',
    version: 2,
    typeName: 'document',
    formatVersion: 1,
    authorSessionId: 'sess-1',
    note: '补齐架构章节与接口表',
    fileCount: 1,
    totalBytes: 2048,
    createdUnixMs: 1_700_000_120_000,
    ...overrides,
  };
}

function makePluginInfo(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return {
    pluginId: 'demo-diagram',
    displayName: '流程图扩展',
    version: '1.0.0',
    description: '提供架构图与流程图产物视图',
    source: 'global',
    workspaceRoot: '',
    runtimeKind: 'grpc',
    state: 'ready',
    trusted: true,
    enabled: true,
    manifestHash: 'abc123',
    lastError: '',
    abilitiesProvides: ['artifact.type@v1', 'ui.sdui@v1'],
    abilitiesUses: ['host.artifact@v1'],
    permissions: ['artifact:read'],
    grantedPermissions: ['artifact:read'],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: [],
    supportsMention: false,
    supportsCommitMessage: false,
    tools: [],
    links: [],
    ...overrides,
  };
}

function makeDiagramDescriptor(
  overrides: Partial<ArtifactTypeDescriptorDto> = {},
): ArtifactTypeDescriptorDto {
  return {
    typeName: 'diagram',
    displayName: '架构流程图',
    formatVersion: 1,
    entryFile: 'diagram.mmd',
    builtin: false,
    providerPluginId: 'demo-diagram',
    viewerKind: 'sdui',
    available: true,
    description: '声明式流程图',
    references: [],
    ...overrides,
  };
}

function makeArtifactRpcMock() {
  return {
    listArtifacts: vi.fn(async () => ({ artifacts: [], nextCursor: '' })),
    getArtifact: vi.fn(async () => ({ artifact: null, headVersionMeta: null, headFiles: [] })),
    listArtifactVersions: vi.fn(async () => ({ versions: [], nextCursor: '' })),
    getArtifactVersion: vi.fn(async () => ({ versionMeta: null, files: [] })),
    getArtifactDiff: vi.fn(async (): Promise<GetArtifactDiffResultDto> => ({
      artifactId: 'art_01JTEST0000000000000000001',
      fromVersion: 1,
      toVersion: 2,
      entries: [],
      changedPaths: [],
    })),
    pullArtifactBlob: vi.fn(async () => ({
      blobSha256: 'deadbeef',
      bytes: new Uint8Array(),
      totalBytes: 0,
      fromCache: false,
    })),
    markArtifactSeen: vi.fn(async (req: { artifactId: string; version: number }) => ({
      artifactId: req.artifactId,
      seenVersion: req.version,
    })),
    renameArtifact: vi.fn(async (req: { artifactId: string; title: string }) =>
      makeArtifact({ artifactId: req.artifactId, title: req.title }),
    ),
    deleteArtifact: vi.fn(async (req: { artifactId: string }) =>
      makeArtifact({ artifactId: req.artifactId, deletedUnixMs: 1_700_000_200_000 }),
    ),
    restoreDeletedArtifact: vi.fn(async (req: { artifactId: string }) =>
      makeArtifact({ artifactId: req.artifactId, deletedUnixMs: 0 }),
    ),
    eraseArtifact: vi.fn(async () => ({ erased: true, purgedBlobs: 1 })),
    purgeExpiredArtifacts: vi.fn(async () => ({
      purgedArtifacts: 1,
      purgedBlobs: 2,
      reclaimedBytes: 1024,
    })),
    restoreArtifactVersion: vi.fn(async (req: { artifactId: string }) => ({
      artifact: makeArtifact({ artifactId: req.artifactId, headVersion: 3, seenVersion: 3 }),
      versionMeta: makeVersionSummary({ artifactId: req.artifactId, version: 3 }),
      files: [],
    })),
    listArtifactTypes: vi.fn(async () => ({ types: [] })),
    listCommentThreads: vi.fn(async () => ({ threads: [] })),
    watchArtifactEvents: vi.fn(async () => ({ watching: true })),
    unwatchArtifactEvents: vi.fn(async () => {}),
    clearCache: vi.fn(async () => ({ clearedEntries: 0, reclaimedBytes: 0 })),
  };
}

function makeToolCall(
  id: string,
  toolName: string,
  input: Record<string, unknown> | string,
  output: Record<string, unknown> | string,
  opts?: { isError?: boolean; status?: 'running' | 'completed' },
): ToolCallTimelineItem {
  const inputJson = typeof input === 'string' ? input : JSON.stringify(input);
  const outputStr = typeof output === 'string' ? output : JSON.stringify(output);
  const activity = classifyActivityStep(toolName, inputJson, outputStr);
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-artifact-1',
    toolCallId: id,
    toolName,
    inputJson,
    output: outputStr,
    isError: opts?.isError ?? false,
    status: opts?.status ?? 'completed',
    timestampUnixMs: 1_700_000_000_000,
    activity,
  };
}

beforeEach(() => {
  capturedPluginPaneCalls.length = 0;
  useArtifactStore.getState().reset();
  usePluginStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({
    connection: {
      ...INITIAL_CONNECTION_STATE,
      status: 'connected',
      handshake: {
        daemonId: 'daemon-local',
        capabilities: ['artifacts.v1'],
      } as never,
    },
    activeNodeId: 'node-local',
  });
  useSessionStore.setState({
    activeSessionId: 'sess-1',
    view: {
      ...useSessionStore.getState().view,
      session: {
        sessionId: 'sess-1',
        projectId: 'proj-1',
        archivedUnixMs: '0',
      } as never,
    },
  });
});

afterEach(() => {
  setVerdorClientForTests(null);
});

describe('Stage 4A · 产物列表筛选、未读圆点与选中推进已读水位', () => {
  it('渲染未读竹青圆点、自然类型名称、跨机/离线缓存/流式落笔徽标并按类型与搜索词筛选', () => {
    const unreadDoc = makeArtifact({
      artifactId: 'art_unread_doc',
      title: '季度产品规划',
      typeName: 'document',
      headVersion: 3,
      seenVersion: 1,
      openCommentCount: 2,
    });
    const readRemoteWeb = makeArtifact({
      artifactId: 'art_read_web',
      title: '数据大屏原型',
      typeName: 'web',
      daemonId: 'daemon-remote-studio',
      headVersion: 2,
      seenVersion: 2,
      openCommentCount: 0,
    });
    const diagramArt = makeArtifact({
      artifactId: 'art_diagram',
      title: '系统拓扑图',
      typeName: 'diagram',
      providerPluginId: 'demo-diagram',
      headVersion: 1,
      seenVersion: 1,
    });

    const html = renderToStaticMarkup(
      <ArtifactList
        artifacts={[unreadDoc, readRemoteWeb, diagramArt]}
        loadingList={false}
        nextCursor="cursor-page-2"
        scope="all"
        typeFilter=""
        query=""
        activeSessionId="sess-1"
        activeProjectId="proj-1"
        currentDaemonId="daemon-local"
        selectedArtifactId="art_unread_doc"
        typesCatalog={[makeDiagramDescriptor()]}
        writingByArtifactId={{
          art_unread_doc: {
            artifactId: 'art_unread_doc',
            sessionId: 'sess-1',
            turnId: 'turn-1',
            callId: 'call-1',
            place: '第三节',
            path: 'document.md',
            live: true,
            timestampUnixMs: 1_700_000_120_000,
          },
        }}
        holdsByArtifactId={{}}
        offlineCachedOnlyIds={{ art_read_web: true }}
        onScopeChange={vi.fn()}
        onTypeFilterChange={vi.fn()}
        onQueryChange={vi.fn()}
        onResetFilters={vi.fn()}
        onRefresh={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenTrash={vi.fn()}
        onSelectArtifact={vi.fn()}
        onRenameArtifact={vi.fn()}
        onDeleteArtifact={vi.fn()}
      />,
    );

    expect(html).toContain('data-slot="artifact-unread-dot"');
    expect(html).toContain('季度产品规划');
    expect(html).toContain('文档');
    expect(html).toContain('交互网页');
    expect(html).toContain('架构流程图');
    expect(html).toContain('data-slot="artifact-remote-badge"');
    expect(html).toContain('来自其他设备');
    expect(html).toContain('data-slot="artifact-offline-badge"');
    expect(html).toContain('本机缓存版本');
    expect(html).toContain('data-slot="artifact-writing-badge"');
    expect(html).toContain('正在写入 · 第三节');
    expect(html).toContain('data-slot="artifact-comment-count"');
    // P2-2: 正确绑定「更多操作」与「加载更多」文案
    expect(html).toContain('aria-label="更多操作"');
    expect(html).toContain('>加载更多</button>');

    // 纯函数筛选核验（类型 + 搜索词 + 会话/项目作用域 + 排除软删除）
    const deletedDoc = makeArtifact({
      artifactId: 'art_deleted',
      title: '季度产品规划（已删）',
      deletedUnixMs: 1_700_000_500_000,
    });
    const otherSessionDoc = makeArtifact({
      artifactId: 'art_other_sess',
      title: '其他对话产物',
      creatorSessionId: 'sess-other',
      latestSessionId: 'sess-other',
      projectId: 'proj-other',
    });
    expect(
      filterVisibleArtifacts({
        artifacts: [unreadDoc, readRemoteWeb, diagramArt, deletedDoc, otherSessionDoc],
        typeFilter: 'document',
        query: '规划',
        scope: 'all',
      }).map((a) => a.artifactId),
    ).toEqual(['art_unread_doc']);
    expect(
      filterVisibleArtifacts({
        artifacts: [unreadDoc, otherSessionDoc],
        typeFilter: '',
        query: '',
        scope: 'session',
        activeSessionId: 'sess-1',
      }).map((a) => a.artifactId),
    ).toEqual(['art_unread_doc']);
    expect(
      filterVisibleArtifacts({
        artifacts: [unreadDoc, otherSessionDoc],
        typeFilter: '',
        query: '',
        scope: 'project',
        activeProjectId: 'proj-1',
      }).map((a) => a.artifactId),
    ).toEqual(['art_unread_doc']);
  });

  it('点击列表中的未读产物时展开 Sheet 并调用 markArtifactSeen(artifactId, headVersion)', async () => {
    const rpc = makeArtifactRpcMock();
    setVerdorClientForTests({ artifact: rpc } as never);

    const unreadArt = makeArtifact({
      artifactId: 'art_click_seen',
      title: '发布清单',
      headVersion: 4,
      seenVersion: 2,
    });
    useArtifactStore.setState({
      artifacts: [unreadArt],
      artifactsById: { [unreadArt.artifactId]: unreadArt },
      typesLoaded: true,
      watching: true,
    });

    const pane = createDefaultPane(['artifacts'], 'artifacts');
    useUiStore.setState({
      rightOpen: true,
      panes: [pane, createDefaultPane([], null)],
    });

    const harness = mountHookHarness(hookBridge, RightArtifactsPane, {
      paneIdx: 0,
      pane,
      inlineDetail: false,
      isMobileViewport: false,
    });

    const listEl = findElement(
      harness.getTree(),
      (el) => el.type === ArtifactList,
    );
    expect(listEl).not.toBeNull();

    const onSelect = listEl!.props.onSelectArtifact as (item: ArtifactSummaryDto) => void;
    onSelect(unreadArt);
    await Promise.resolve();

    expect(rpc.markArtifactSeen).toHaveBeenCalledWith({
      artifactId: 'art_click_seen',
      version: 4,
    });
    expect(useArtifactStore.getState().artifactsById.art_click_seen?.seenVersion).toBe(4);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('art_click_seen');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    // 切换作用域筛选（当前对话 / 当前项目）触发对应 loadArtifacts 请求
    const onScopeChange = listEl!.props.onScopeChange as (scope: 'session' | 'project' | 'all') => void;
    onScopeChange('session');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rpc.listArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'sess-1', projectId: '' }),
    );
    onScopeChange('project');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rpc.listArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'proj-1', sessionId: '' }),
    );

    harness.unmount();
  });

  it('RightArtifactsPane 在展开 Sheet 时正确渲染历史只读横幅、差异视图、原始文件视图与三类查看器分派', () => {
    const docArt = makeArtifact({
      artifactId: 'art_doc_dispatch',
      title: '需求说明书',
      typeName: 'document',
      headVersion: 3,
      seenVersion: 3,
    });
    const webArt = makeArtifact({
      artifactId: 'art_web_dispatch',
      title: '可视化图表',
      typeName: 'web',
      headVersion: 1,
      seenVersion: 1,
    });
    const pluginArt = makeArtifact({
      artifactId: 'art_plugin_dispatch',
      title: '泳道流程图',
      typeName: 'diagram',
      providerPluginId: 'demo-diagram',
      headVersion: 2,
      seenVersion: 2,
    });
    usePluginStore.setState({ plugins: [makePluginInfo()] });
    useArtifactStore.setState({
      artifacts: [docArt, webArt, pluginArt],
      artifactsById: {
        [docArt.artifactId]: docArt,
        [webArt.artifactId]: webArt,
        [pluginArt.artifactId]: pluginArt,
      },
      typesCatalog: [makeDiagramDescriptor()],
      typesLoaded: true,
      watching: true,
      selectedArtifactId: docArt.artifactId,
      selectedVersion: 1,
    });

    // 1. 文档查看器 + 历史只读版本横幅
    const docPane = {
      ...createDefaultPane(['artifacts'], 'artifacts'),
      sheetOpen: true,
      selectedItemPath: docArt.artifactId,
    };
    const docHtml = renderToStaticMarkup(
      <RightArtifactsPane paneIdx={0} pane={docPane} inlineDetail={false} isMobileViewport={false} />,
    );
    expect(docHtml).toContain('data-slot="right-artifacts-sheet"');
    expect(docHtml).toContain('data-slot="artifact-historical-banner"');
    expect(docHtml).toContain('正在浏览历史版本 v1（只读）');
    expect(docHtml).toContain('data-slot="document-artifact-viewer"');
    expect(docHtml).toContain('data-slot="artifact-diff-toggle"');
    expect(docHtml).toContain('data-slot="artifact-raw-toggle"');

    // 2. 网页查看器分派
    useArtifactStore.setState({ selectedArtifactId: webArt.artifactId, selectedVersion: null });
    const webPane = { ...docPane, selectedItemPath: webArt.artifactId };
    const webHtml = renderToStaticMarkup(
      <RightArtifactsPane paneIdx={0} pane={webPane} inlineDetail={false} isMobileViewport={false} />,
    );
    expect(webHtml).toContain('data-slot="web-artifact-viewer"');

    // 3. 开放插件查看器分派 + 移动端全屏展开隐藏列表
    useArtifactStore.setState({ selectedArtifactId: pluginArt.artifactId, selectedVersion: null });
    const pluginPane = { ...docPane, selectedItemPath: pluginArt.artifactId };
    const mobilePluginHtml = renderToStaticMarkup(
      <RightArtifactsPane paneIdx={0} pane={pluginPane} inlineDetail={false} isMobileViewport />,
    );
    expect(mobilePluginHtml).toContain('data-slot="plugin-artifact-viewer"');
    expect(mobilePluginHtml).toContain('data-plugin-view-id="artifact:art_plugin_dispatch@v2"');
    expect(mobilePluginHtml).not.toContain('data-slot="right-artifacts-list"');
  });
});

describe('Stage 4A · 不可变版本历史切换、恢复与宿主同源真实 Diff 视图', () => {
  it('ArtifactVersionHistory 支持切至历史只读版本、触发两版本对比与恢复为新版本', async () => {
    const artifact = makeArtifact({ headVersion: 3, seenVersion: 3 });
    const v3 = makeVersionSummary({ version: 3, note: '定稿润色', authorSessionId: '' });
    const v2 = makeVersionSummary({ version: 2, note: '补充安全边界', authorSessionId: 'sess-1' });
    const v1 = makeVersionSummary({ version: 1, note: '初稿', authorSessionId: 'sess-1' });

    const onSelectVersion = vi.fn();
    const onCompareVersions = vi.fn();
    const onRestoreVersion = vi.fn(async () => {});

    const harness = mountHookHarness(hookBridge, ArtifactVersionHistory, {
      artifact,
      versions: [v3, v2, v1],
      activeVersion: 3,
      onSelectVersion,
      onCompareVersions,
      onRestoreVersion,
    });

    // 点击 v2 版本行切换历史只读预览
    const v2Item = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'artifact-version-item' && el.props?.['data-version'] === 2,
    );
    expect(v2Item).not.toBeNull();
    const selectV2Btn = findElement(
      v2Item,
      (el) => el.props?.['data-slot'] === 'artifact-version-select-btn',
    );
    (selectV2Btn!.props.onClick as () => void)();
    expect(onSelectVersion).toHaveBeenCalledWith(2);

    // 点击 v2「与上一版对比」
    const comparePrevBtn = findElement(
      v2Item,
      (el) => el.props?.['data-slot'] === 'artifact-version-compare-prev',
    );
    (comparePrevBtn!.props.onClick as () => void)();
    expect(onCompareVersions).toHaveBeenCalledWith(1, 2);

    // 点击 v2「恢复为新版本」并确认
    const restoreTrigger = findElement(
      v2Item,
      (el) => el.props?.['data-slot'] === 'artifact-version-restore-trigger',
    );
    (restoreTrigger!.props.onClick as () => void)();
    harness.rerender();

    const restoreConfirm = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'artifact-version-restore-confirm-btn',
    );
    expect(restoreConfirm).not.toBeNull();
    await (restoreConfirm!.props.onClick as () => Promise<void>)();
    expect(onRestoreVersion).toHaveBeenCalledWith(2, undefined);

    harness.unmount();
  });

  it('ArtifactDiffView 调用 loadArtifactDiff 并展示增/删/改真实摘录与 select-text 可复制区', async () => {
    const rpc = makeArtifactRpcMock();
    const diffPayload: GetArtifactDiffResultDto = {
      artifactId: 'art_diff_1',
      fromVersion: 1,
      toVersion: 2,
      changedPaths: ['document.md', 'images/arch.png'],
      entries: [
        {
          path: 'document.md',
          changeKind: 'MODIFIED',
          sectionLabel: '§2 安全模型',
          blockIndex: 2,
          beforeExcerpt: '默认允许全部外部资源访问。',
          afterExcerpt: '默认仅允许 7 个只读静态资源域名，并支持纯离线切换。',
          fromSha256: 'aaa',
          toSha256: 'bbb',
          fromBytes: 120,
          toBytes: 184,
        },
        {
          path: 'notes.md',
          changeKind: 'ADDED',
          sectionLabel: '§附录',
          blockIndex: 0,
          beforeExcerpt: '',
          afterExcerpt: '新增版本校验说明。',
          fromSha256: '',
          toSha256: 'ccc',
          fromBytes: 0,
          toBytes: 42,
        },
      ],
    };
    rpc.getArtifactDiff.mockResolvedValue(diffPayload);
    setVerdorClientForTests({ artifact: rpc } as never);

    const harness = mountHookHarness(hookBridge, ArtifactDiffView, {
      artifactId: 'art_diff_1',
      fromVersion: 1,
      toVersion: 2,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.getArtifactDiff).toHaveBeenCalledWith({
      artifactId: 'art_diff_1',
      fromVersion: 1,
      toVersion: 2,
    });
    expect(useArtifactStore.getState().diffByKey[artifactDiffKey('art_diff_1', 1, 2)]).toEqual(
      diffPayload,
    );

    const html = renderToStaticMarkup(
      <ArtifactDiffView artifactId="art_diff_1" fromVersion={1} toVersion={2} />,
    );
    expect(html).toContain('§2 安全模型');
    expect(html).toContain('默认允许全部外部资源访问。');
    expect(html).toContain('默认仅允许 7 个只读静态资源域名，并支持纯离线切换。');
    expect(html).toContain('select-text');
    expect(html).toContain('bg-diff-del-bg');
    expect(html).toContain('bg-diff-add-bg');

    harness.unmount();
  });
});

describe('Stage 4A · 30 天回收站还原与二次确认彻底删除', () => {
  it('一键还原调用 restoreDeletedArtifact，彻底删除必须经二次确认才调用 eraseArtifact', async () => {
    const rpc = makeArtifactRpcMock();
    const deletedA = makeArtifact({
      artifactId: 'art_trash_a',
      title: '旧版接口草案',
      deletedUnixMs: 1_700_000_500_000,
    });
    const deletedB = makeArtifact({
      artifactId: 'art_trash_b',
      title: '废弃实验页',
      typeName: 'web',
      deletedUnixMs: 1_700_000_600_000,
    });
    setVerdorClientForTests({ artifact: rpc } as never);
    useArtifactStore.setState({
      artifactsById: {
        [deletedA.artifactId]: deletedA,
        [deletedB.artifactId]: deletedB,
      },
    });

    const onRestored = vi.fn();
    const onErased = vi.fn();
    const harness = mountHookHarness(hookBridge, ArtifactTrashDrawer, {
      items: [deletedA, deletedB],
      onRestored,
      onErased,
      onClose: vi.fn(),
    });

    // 1. 一键还原 deletedA
    const itemA = findElement(
      harness.getTree(),
      (el) =>
        el.props?.['data-slot'] === 'artifact-trash-item' &&
        el.props?.['data-artifact-id'] === 'art_trash_a',
    );
    const restoreBtn = findElement(
      itemA,
      (el) => el.props?.['data-slot'] === 'artifact-trash-restore-btn',
    );
    (restoreBtn!.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rpc.restoreDeletedArtifact).toHaveBeenCalledWith({ artifactId: 'art_trash_a' });
    expect(onRestored).toHaveBeenCalledWith('art_trash_a');

    // 2. 点击彻底删除 deletedB：首击仅打开确认弹窗，不直接调用 eraseArtifact
    const itemB = findElement(
      harness.getTree(),
      (el) =>
        el.props?.['data-slot'] === 'artifact-trash-item' &&
        el.props?.['data-artifact-id'] === 'art_trash_b',
    );
    const eraseBtn = findElement(
      itemB,
      (el) => el.props?.['data-slot'] === 'artifact-trash-erase-btn',
    );
    (eraseBtn!.props.onClick as () => void)();
    expect(rpc.eraseArtifact).not.toHaveBeenCalled();

    harness.rerender();
    const confirmEraseBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'artifact-erase-confirm-action',
    );
    expect(confirmEraseBtn).not.toBeNull();
    (confirmEraseBtn!.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rpc.eraseArtifact).toHaveBeenCalledWith({ artifactId: 'art_trash_b' });
    expect(onErased).toHaveBeenCalledWith('art_trash_b');

    harness.unmount();
  });
});

describe('Stage 4A · PluginArtifactViewer 视图透传与缺插件自动降级 ArtifactFallbackView', () => {
  const diagramFiles: readonly ArtifactVersionFileDto[] = [
    {
      path: 'diagram.json',
      blobSha256: 'sha256_diagram_json',
      sizeBytes: 64,
      mimeType: 'application/json',
    },
    {
      path: 'preview.png',
      blobSha256: 'sha256_preview_png',
      sizeBytes: 4096,
      mimeType: 'image/png',
    },
  ];

  it('插件可用时复用 PluginPaneContent 并透传 slot="sheet" 与 viewId="artifact:<id>@v<ver>"，且支持切原始文件', () => {
    expect(buildPluginArtifactViewId('art_diag_1', 3)).toBe('artifact:art_diag_1@v3');
    usePluginStore.setState({ plugins: [makePluginInfo()] });

    const artifact = makeArtifact({
      artifactId: 'art_diag_1',
      typeName: 'diagram',
      providerPluginId: 'demo-diagram',
      headVersion: 3,
    });
    const html = renderToStaticMarkup(
      <PluginArtifactViewer
        artifact={artifact}
        version={3}
        versionMeta={null}
        files={diagramFiles}
        typeDescriptor={makeDiagramDescriptor()}
        isHistoricalVersion={false}
      />,
    );

    expect(html).toContain('data-slot="plugin-artifact-viewer"');
    expect(html).toContain('data-plugin-view-id="artifact:art_diag_1@v3"');
    expect(capturedPluginPaneCalls).toContainEqual({
      pluginId: 'demo-diagram',
      slot: 'sheet',
      viewId: 'artifact:art_diag_1@v3',
    });
    expect(html).toContain('查看原始文件');

    // 通过 hook harness 点击「查看原始文件」切入原始文件视图
    const harness = mountHookHarness(hookBridge, PluginArtifactViewer, {
      artifact,
      version: 3,
      versionMeta: null,
      files: diagramFiles,
      typeDescriptor: makeDiagramDescriptor(),
      isHistoricalVersion: false,
    });
    const rawToggle = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'plugin-artifact-raw-toggle',
    );
    (rawToggle!.props.onClick as () => void)();
    harness.rerender();

    const fallbackEl = findElement(harness.getTree(), (el) => el.type === ArtifactFallbackView);
    expect(fallbackEl).not.toBeNull();
    expect(fallbackEl!.props.reason).toBe('raw_inspect');
    harness.unmount();
  });

  it('插件缺失、停用或熔断时自动降级 ArtifactFallbackView，展示原始文件 UTF-8 源码与市场入口', () => {
    const encoder = new TextEncoder();
    useArtifactStore.setState({
      blobCacheBySha: {
        sha256_diagram_json: encoder.encode('{"nodes":["A","B"]}'),
      },
    });

    const artifact = makeArtifact({
      artifactId: 'art_diag_missing',
      typeName: 'diagram',
      providerPluginId: 'demo-diagram',
      headVersion: 1,
    });

    // 1. 插件缺失（typeDescriptor = null）
    const onOpenMarket = vi.fn();
    const missingHtml = renderToStaticMarkup(
      <PluginArtifactViewer
        artifact={artifact}
        version={1}
        versionMeta={null}
        files={diagramFiles}
        typeDescriptor={null}
        isHistoricalVersion={false}
        onOpenMarket={onOpenMarket}
      />,
    );
    expect(missingHtml).toContain('data-slot="artifact-fallback-view"');
    expect(missingHtml).toContain('data-fallback-reason="plugin_missing"');
    expect(missingHtml).toContain('未安装对应的扩展查看器');
    expect(missingHtml).toContain('前往市场查看');
    expect(missingHtml).toContain('diagram.json');
    expect(missingHtml).toContain('{&quot;nodes&quot;:[&quot;A&quot;,&quot;B&quot;]}');
    expect(missingHtml).toContain('select-text');

    // 2. 插件已停用
    usePluginStore.setState({
      plugins: [makePluginInfo({ enabled: false, state: 'disabled' })],
    });
    const disabledHtml = renderToStaticMarkup(
      <PluginArtifactViewer
        artifact={artifact}
        version={1}
        versionMeta={null}
        files={diagramFiles}
        typeDescriptor={makeDiagramDescriptor({ available: false })}
        isHistoricalVersion={false}
        onOpenMarket={onOpenMarket}
      />,
    );
    expect(disabledHtml).toContain('data-fallback-reason="plugin_disabled"');
    expect(disabledHtml).toContain('对应扩展查看器已停用');

    // 3. 插件连续异常熔断
    usePluginStore.setState({
      plugins: [makePluginInfo({ state: 'error', lastError: 'circuit breaker open' })],
    });
    const circuitHtml = renderToStaticMarkup(
      <PluginArtifactViewer
        artifact={artifact}
        version={1}
        versionMeta={null}
        files={diagramFiles}
        typeDescriptor={makeDiagramDescriptor()}
        isHistoricalVersion={false}
      />,
    );
    expect(circuitHtml).toContain('data-fallback-reason="plugin_circuit_open"');
    expect(circuitHtml).toContain('扩展查看器暂时不可用');
  });
});

describe('Stage 4A · ArtifactSessionCard 与 TimelineStep 工具识别及点击直达', () => {
  it('TimelineStep 识别 create / 带 MCP 前缀 update / import 渲染产物卡片，非法 JSON 或缺 ID 时回退原工具行不崩', () => {
    const createTool = makeToolCall(
      'tc-art-create',
      'verdor_artifact_create',
      { title: '架构方案', type_name: 'document' },
      {
        artifact: {
          artifactId: 'art_card_01',
          title: '架构方案',
          typeName: 'document',
          headVersion: '1',
        },
        versionMeta: { version: '1' },
      },
    );
    const updateMcpTool = makeToolCall(
      'tc-art-update',
      'mcp__verdor__verdor_artifact_update',
      { artifact_id: 'art_card_02', base_version: 2 },
      {
        artifact: {
          artifact_id: 'art_card_02',
          title: '交互原型',
          type_name: 'web',
          head_version: 3,
        },
      },
    );
    const importTool = makeToolCall(
      'tc-art-import',
      'verdor_artifact_import',
      { source_path: 'docs/report.md', type_name: 'document' },
      { artifact_id: 'art_card_03', title: '研究报告', type_name: 'document', version: 1 },
    );
    const brokenTool = makeToolCall(
      'tc-art-broken',
      'verdor_artifact_create',
      '{incomplete json',
      'not json',
    );
    const errorTool = makeToolCall(
      'tc-art-err',
      'verdor_artifact_update',
      { artifact_id: 'art_card_err', base_version: 1 },
      'conflict error',
      { isError: true },
    );

    expect(extractArtifactSessionCardData(createTool)).toEqual({
      action: 'create',
      artifactId: 'art_card_01',
      title: '架构方案',
      typeName: 'document',
      version: 1,
    });
    expect(extractArtifactSessionCardData(updateMcpTool)).toEqual({
      action: 'update',
      artifactId: 'art_card_02',
      title: '交互原型',
      typeName: 'web',
      version: 3,
    });
    expect(extractArtifactSessionCardData(importTool)).toEqual({
      action: 'import',
      artifactId: 'art_card_03',
      title: '研究报告',
      typeName: 'document',
      version: 1,
    });
    expect(extractArtifactSessionCardData(brokenTool)).toBeNull();
    expect(extractArtifactSessionCardData(errorTool)).toBeNull();

    const createHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: createTool }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(createHtml).toContain('data-slot="artifact-session-card"');
    expect(createHtml).toContain('data-artifact-id="art_card_01"');
    expect(createHtml).toContain('已创建产物');
    expect(createHtml).toContain('架构方案');
    expect(createHtml).toContain('v1');
    expect(createHtml).toContain('select-none');

    const fallbackHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: brokenTool }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(fallbackHtml).not.toContain('data-slot="artifact-session-card"');
    expect(fallbackHtml).toContain('data-slot="timeline-step"');
  });

  it('点击 ArtifactSessionCard 切至 Right Side artifacts 标签并选中该产物展开 Sheet', () => {
    const rpc = makeArtifactRpcMock();
    setVerdorClientForTests({ artifact: rpc } as never);

    const harness = mountHookHarness(hookBridge, ArtifactSessionCard, {
      data: {
        action: 'update',
        artifactId: 'art_jump_01',
        title: '上线方案',
        typeName: 'document',
        version: 2,
      },
    });

    const cardBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'artifact-session-card',
    );
    expect(cardBtn).not.toBeNull();
    (cardBtn!.props.onClick as () => void)();

    const uiState = useUiStore.getState();
    expect(uiState.rightOpen).toBe(true);
    expect(uiState.panes[0].activeTab).toBe('artifacts');
    expect(uiState.panes[0].openTabs).toContain('artifacts');
    expect(uiState.panes[0].selectedItemPath).toBe('art_jump_01');
    expect(uiState.panes[0].sheetOpen).toBe(true);
    expect(useArtifactStore.getState().selectedArtifactId).toBe('art_jump_01');

    // 验证全量按钮均具备稳定语义属性，无空数组
    const buttons = findAllElements(harness.getTree(), (el) => el.type === 'button');
    expect(buttons.length).toBe(1);

    harness.unmount();
  });
});

describe('Carbon 回归 · RightArtifactsPane 无参全局订阅与单产物拦截计数隔离', () => {
  it('RightArtifactsPane 调用无参 startWatch() 不锁死单会话，且向 WebArtifactViewer 传递单产物 blockedCount', async () => {
    const rpc = makeArtifactRpcMock();
    setVerdorClientForTests({ artifact: rpc } as never);

    const webArt = makeArtifact({
      artifactId: 'art_web_isolated_count',
      daemonId: 'daemon-local',
      title: '独立计数网页',
      typeName: 'web',
      headVersion: 1,
      seenVersion: 1,
    });
    const { buildCanonicalArtifactRef, computeArtifactOriginHash } = await import(
      '@shared/types/artifact'
    );
    const originHash = computeArtifactOriginHash(
      buildCanonicalArtifactRef(webArt.artifactId, webArt.daemonId),
    );

    useArtifactStore.setState({
      artifacts: [webArt],
      artifactsById: { [webArt.artifactId]: webArt },
      blockedRequestsByOrigin: {
        [originHash]: {
          originHash,
          artifactId: webArt.artifactId,
          url: 'https://evil.example.com',
          method: 'GET',
          reason: 'disallowed_host',
          blockedCount: 2,
          totalBlockedCount: 19,
          timestampUnixMs: 1_700_000_000_000,
        },
      },
      typesLoaded: true,
      watching: false,
      selectedArtifactId: webArt.artifactId,
    });

    const pane = {
      ...createDefaultPane(['artifacts'], 'artifacts'),
      sheetOpen: true,
      selectedItemPath: webArt.artifactId,
    };

    const harness = mountHookHarness(hookBridge, RightArtifactsPane, {
      paneIdx: 0,
      pane,
      inlineDetail: false,
      isMobileViewport: false,
    });
    try {
      await Promise.resolve();
      // P0-6: 必须无参调用 watchArtifactEvents(undefined)，绝不锁死单会话/单项目
      expect(rpc.watchArtifactEvents).toHaveBeenCalledWith(undefined);

      // P2-1: 传给 WebArtifactViewer 的必须是单产物 blockedCount=2 而非全局 totalBlockedCount=19
      const webHtml = renderToStaticMarkup(
        <RightArtifactsPane
          paneIdx={0}
          pane={pane}
          inlineDetail={false}
          isMobileViewport={false}
        />,
      );
      expect(webHtml).toContain('已拦截 2 次');
      expect(webHtml).not.toContain('已拦截 19 次');
    } finally {
      harness.unmount();
    }
  });
});
