// @vitest-environment node
/**
 * `plan/0083` Stage 4B 单元测试：
 * - `DocumentArtifactViewer`：拉取 `document.md`、`activeHold` 局部锁拒编不拒评、乐观锁冲突三出口保留草稿、关联工作区文件 `linkedExpectedSha256`；
 * - `WebArtifactViewer`：Electron / Web SPA 双轨沙箱属性（Web 绝对不含 `allow-same-origin` + `MessagePort` VFS 握手）、三态切换、纯离线开关与外联拦截自然文案；
 * - `UnifiedCommentThreadPopover`：四态徽标（「待发送」「已发给对话」「已解决」「原位置已变更」）、多轮回复、新建、解决与删除；
 * - `FilePreviewSheet`：`artifacts.v1` 工作区 Markdown `buildWorkspaceFileTargetId` 持久化线程加载与旧版 Daemon 零倒退；
 * - 两段式发送闭环：`PendingReview` 三源跳转 + 「发给对话框」不提前调 `markCommentsSent` + `ComposerAttachments` 删芯片后正式发送仅标记保留的 `threadId` + `formatPendingReviewForComposer` 含 `[thread_id: ...]` / `[artifact_id: ... vN]` + `mentions` 严禁含产物 ID + `composerDraft` 防双写。
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...a)
        : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
    useId: (() => (hookBridge.current ? 'test-id' : actual.useId())) as typeof actual.useId,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { ArtifactAPI } from '@shared/contracts/apis/artifact';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  CAPABILITY_ARTIFACTS_V1,
  type ArtifactSummaryDto,
  type ArtifactVersionFileDto,
  type CommentAnchorDto,
  type CommentThreadDto,
} from '@shared/types/artifact';
import {
  ArtifactImageResolverContext,
  SafeMarkdownImage,
  VerdorMarkdown,
} from '@/components/markdown';
import { MarkdownWysiwygEditor } from '@/components/markdown-editor/MarkdownWysiwygEditor';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import {
  deserializeDraftPayloadJson,
  resetComposerDraftStoreForTests,
  serializeDraftPayloadJson,
} from '@/features/composer/composerDraft';
import {
  buildPromptWithQuotes,
  collectReviewThreadIdsFromQuotes,
  markSubmittedReviewCommentsSent,
} from '@/features/composer/composerTriggers';
import {
  useComposerSubmit,
  type UseComposerSubmitResult,
} from '@/features/composer/useComposerSubmit';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { DocumentArtifactViewer } from '@/features/right-side/artifacts/DocumentArtifactViewer';
import {
  hasUnsentUserEntries,
  UnifiedCommentThreadPopover,
} from '@/features/right-side/artifacts/UnifiedCommentThreadPopover';
import {
  ELECTRON_WEB_ARTIFACT_SANDBOX,
  WEB_SPA_ARTIFACT_SANDBOX,
  WebArtifactViewer,
} from '@/features/right-side/artifacts/WebArtifactViewer';
import { buildWorkspaceFileTargetId } from '@/features/right-side/artifacts/viewer-types';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import {
  jumpToPendingReviewComment,
  PendingReview,
} from '@/features/right-side/git/PendingReview';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import {
  shouldIncludeInActiveList,
  useArtifactStore,
} from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildReviewQuoteUpdate,
  collectReviewCommentMentionPaths,
  useWorkspaceStore,
  workspaceCacheKey,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import { formatPendingReviewForComposer } from '@/stores/workspace/helpers';

// ==============================
// 树查找与夹具构造函数
// ==============================

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
  const hits: Array<React.ReactElement<Record<string, unknown>>> = [];
  const visit = (cur: React.ReactNode): void => {
    if (!cur || typeof cur !== 'object') return;
    if (Array.isArray(cur)) {
      cur.forEach(visit);
      return;
    }
    const el = cur as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) hits.push(el);
    visit(el.props?.children as React.ReactNode);
  };
  visit(node);
  return hits;
}

function collectText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(collectText).join('');
  const el = node as React.ReactElement<{ children?: React.ReactNode }>;
  return collectText(el.props?.children);
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

function makeAnchor(partial: Partial<CommentAnchorDto> = {}): CommentAnchorDto {
  return {
    artifactId: '',
    version: 0,
    path: '',
    blockIndex: 0,
    blockTextHash: '',
    quoteText: '',
    offset: 0,
    elementTag: '',
    missing: false,
    mountId: '',
    relativePath: '',
    contentSha256: '',
    anchorKind: '',
    startLine: 0,
    endLine: 0,
    startBlock: 0,
    endBlock: 0,
    ...partial,
  };
}

function makeArtifact(overrides: Partial<ArtifactSummaryDto> = {}): ArtifactSummaryDto {
  return {
    artifactId: 'art_01JXYZABCDEF1234567890ABCD',
    daemonId: 'daemon-local',
    projectId: 'proj-1',
    creatorSessionId: 'sess-1',
    latestSessionId: 'sess-1',
    title: '架构评审文档',
    typeName: 'document',
    providerPluginId: '',
    headVersion: 2,
    seenVersion: 1,
    linkedMountId: '',
    linkedRelativePath: '',
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_010_000,
    deletedUnixMs: 0,
    openCommentCount: 0,
    unsentCommentCount: 0,
    activeHold: null,
    ...overrides,
  };
}

function makeThread(overrides: Partial<CommentThreadDto> = {}): CommentThreadDto {
  return {
    threadId: 'thr_01JTHREAD0000000000000001',
    targetKind: 'ARTIFACT',
    targetId: 'art_01JXYZABCDEF1234567890ABCD',
    creatorSessionId: 'sess-1',
    anchor: makeAnchor({
      artifactId: 'art_01JXYZABCDEF1234567890ABCD',
      version: 2,
      path: 'document.md',
      blockIndex: 1,
      startBlock: 1,
      endBlock: 1,
    }),
    status: 'OPEN',
    sentSessionId: '',
    sentUnixMs: 0,
    createdUnixMs: 1_700_000_020_000,
    updatedUnixMs: 1_700_000_020_000,
    resolvedUnixMs: 0,
    entries: [
      {
        commentId: 'cmt_01JCOMMENT000000000000001',
        threadId: 'thr_01JTHREAD0000000000000001',
        seq: 1,
        authorKind: 'USER',
        authorSessionId: 'sess-1',
        body: '请补充一段背景说明',
        sentUnixMs: 0,
        createdUnixMs: 1_700_000_020_000,
      },
    ],
    ...overrides,
  };
}

function createMockArtifactApi(overrides: Partial<ArtifactAPI> = {}): ArtifactAPI {
  return {
    listArtifacts: vi.fn().mockResolvedValue({ artifacts: [], nextCursor: '' }),
    getArtifact: vi.fn().mockResolvedValue({ artifact: null, headVersionMeta: null, headFiles: [] }),
    listArtifactVersions: vi.fn().mockResolvedValue({ versions: [], nextCursor: '' }),
    getArtifactVersion: vi.fn().mockResolvedValue({ versionMeta: null, files: [] }),
    getArtifactDiff: vi.fn().mockResolvedValue({
      artifactId: '',
      fromVersion: 0,
      toVersion: 0,
      entries: [],
      changedPaths: [],
    }),
    uploadArtifactBlobChunk: vi.fn(),
    uploadArtifactBlob: vi.fn(),
    abortArtifactBlobUpload: vi.fn(),
    pullArtifactBlob: vi.fn().mockResolvedValue({
      blobSha256: 'sha-doc-v2',
      bytes: new TextEncoder().encode('# 初始标题\n\n原始正文内容'),
      totalBytes: 30,
      fromCache: false,
    }),
    createArtifact: vi.fn(),
    updateArtifact: vi.fn(),
    restoreArtifactVersion: vi.fn(),
    renameArtifact: vi.fn(),
    deleteArtifact: vi.fn(),
    restoreDeletedArtifact: vi.fn(),
    eraseArtifact: vi.fn(),
    purgeExpiredArtifacts: vi.fn(),
    markArtifactSeen: vi.fn().mockResolvedValue({ artifactId: '', seenVersion: 2 }),
    watchArtifactEvents: vi.fn().mockResolvedValue({ watching: true }),
    unwatchArtifactEvents: vi.fn().mockResolvedValue(undefined),
    listCommentThreads: vi.fn().mockResolvedValue({ threads: [] }),
    createCommentThread: vi.fn(),
    replyCommentThread: vi.fn(),
    setCommentThreadResolved: vi.fn(),
    deleteCommentThread: vi.fn().mockResolvedValue({ deleted: true }),
    deleteUnsentComment: vi.fn().mockResolvedValue({ deleted: true, threadDeleted: true }),
    markCommentsSent: vi.fn().mockResolvedValue({ markedThreads: 1, sentUnixMs: 1_700_000_099_000 }),
    listArtifactTypes: vi.fn().mockResolvedValue({ types: [] }),
    getArtifactTypeGuidance: vi.fn(),
    buildPreviewUrl: vi.fn().mockResolvedValue({ url: '', originHash: '0123456789abcdef0123456789' }),
    getSecurityStats: vi.fn(),
    clearCache: vi.fn(),
    onArtifactEvent: vi.fn(() => () => {}),
    onArtifactNetworkBlocked: vi.fn(() => () => {}),
    ...overrides,
  };
}

function connectArtifactsV1(artifactApi: ArtifactAPI, extraClient: Partial<VerdorClient> = {}): void {
  useConnectionStore.setState((prev) => ({
    ...prev,
    activeNodeId: 'node-local',
    connection: {
      ...prev.connection,
      status: 'connected',
      handshake: {
        ...(prev.connection.handshake ?? {
          daemonId: 'daemon-local',
          protocolVersion: '1',
          version: '0.1.0',
          capabilities: [],
        }),
        capabilities: [CAPABILITY_ARTIFACTS_V1],
      },
    } as typeof prev.connection,
  }));
  setVerdorClientForTests({
    artifact: artifactApi,
    updatePreferences: vi.fn().mockResolvedValue({}),
    readWorkspaceFile: vi.fn().mockResolvedValue({ sha256: 'sha-linked-disk-1' }),
    ...extraClient,
  } as unknown as VerdorClient);
}

beforeEach(() => {
  useArtifactStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  resetComposerDraftStoreForTests();
  resetVerdorClientForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetComposerDraftStoreForTests();
  resetVerdorClientForTests();
  useArtifactStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
});

// ==============================
// 1. DocumentArtifactViewer：held 锁拒编不拒评 + 冲突三出口 + 关联同步
// ==============================

describe('DocumentArtifactViewer · 局部占用锁保护与乐观锁冲突三出口', () => {
  const docFiles: ArtifactVersionFileDto[] = [
    {
      path: 'document.md',
      blobSha256: 'sha-doc-v2',
      sizeBytes: 32,
      mimeType: 'text/markdown; charset=utf-8',
    },
  ];

  it('命中 activeHold 锁时切换只读 VerdorMarkdown 并提示横幅，但绝不阻塞阅读与打开/新增评论', async () => {
    const createdThread = makeThread({ threadId: 'thr_during_hold' });
    const artifactApi = createMockArtifactApi({
      createCommentThread: vi.fn().mockResolvedValue(createdThread),
    });
    connectArtifactsV1(artifactApi);

    const artifact = makeArtifact();
    const harness = mountHookHarness(hookBridge, DocumentArtifactViewer, {
      artifact,
      version: 2,
      versionMeta: null,
      files: docFiles,
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      activeHold: {
        artifactId: artifact.artifactId,
        sessionId: 'sess-1',
        turnId: 'turn-42',
        pieces: ['section:1'],
        updatedUnixMs: 1_700_000_050_000,
      },
      threads: [],
    });

    try {
      await flushMicrotasks();
      harness.rerender();

      const tree = harness.getTree();
      // 命中 held 锁：展示占用提示横幅，不渲染直编编辑器，切换至只读 VerdorMarkdown
      const holdBanner = findElement(
        tree,
        (el) => el.props['data-slot'] === 'document-artifact-hold-banner',
      );
      expect(holdBanner).not.toBeNull();
      expect(collectText(holdBanner)).toContain('智能体正在修改此段落，完成后即可编辑');
      expect(findElement(tree, (el) => el.type === MarkdownWysiwygEditor)).toBeNull();
      expect(findElement(tree, (el) => el.type === VerdorMarkdown)).not.toBeNull();

      // 绝不阻塞评论：点击占用横幅内的「添加评论」按钮弹出非只读 UnifiedCommentThreadPopover
      const addCommentBtn = findElement(
        tree,
        (el) => el.props['data-slot'] === 'document-artifact-hold-comment-btn',
      )!;
      expect(addCommentBtn).not.toBeNull();
      (addCommentBtn.props.onClick as () => void)();
      harness.rerender();

      const popover = findElement(
        harness.getTree(),
        (el) => el.type === UnifiedCommentThreadPopover,
      );
      expect(popover).not.toBeNull();
      expect(popover?.props.open).toBe(true);
      expect(popover?.props.readOnly).toBe(false);
    } finally {
      harness.unmount();
    }
  });

  it('保存命中 conflict=true 时完整保留本地草稿，并打通「查看差异」「基于最新合并」「另存新版本」三出口与关联工作区乐观锁', async () => {
    const updateArtifact = vi
      .fn()
      .mockResolvedValueOnce({
        artifact: makeArtifact({ headVersion: 4 }),
        versionMeta: null,
        files: [],
        conflict: true,
        latestVersion: 4,
        changedPaths: ['document.md'],
      })
      .mockResolvedValueOnce({
        artifact: makeArtifact({ headVersion: 5 }),
        versionMeta: {
          artifactId: 'art_01JXYZABCDEF1234567890ABCD',
          version: 5,
          typeName: 'document',
          formatVersion: 1,
          authorSessionId: 'sess-1',
          note: '',
          fileCount: 1,
          totalBytes: 40,
          createdUnixMs: 1_700_000_099_000,
        },
        files: [{ path: 'document.md', blobSha256: 'sha-doc-v5', sizeBytes: 40, mimeType: 'text/markdown' }],
        conflict: false,
        latestVersion: 5,
        changedPaths: [],
      });

    const pullArtifactBlob = vi
      .fn()
      .mockResolvedValueOnce({
        blobSha256: 'sha-doc-v2',
        bytes: new TextEncoder().encode('# 原文 v2'),
        totalBytes: 12,
        fromCache: false,
      })
      .mockResolvedValueOnce({
        blobSha256: 'sha-doc-v4',
        bytes: new TextEncoder().encode('# 远端最新 v4'),
        totalBytes: 18,
        fromCache: false,
      });

    const getArtifactVersion = vi.fn().mockResolvedValue({
      versionMeta: null,
      files: [{ path: 'document.md', blobSha256: 'sha-doc-v4', sizeBytes: 18, mimeType: 'text/markdown' }],
    });

    const artifactApi = createMockArtifactApi({
      updateArtifact,
      pullArtifactBlob,
      getArtifactVersion,
    });
    connectArtifactsV1(artifactApi);

    const onOpenDiff = vi.fn();
    const onSavedVersion = vi.fn();
    const artifact = makeArtifact({
      linkedMountId: 'mnt-1',
      linkedRelativePath: 'docs/spec.md',
    });

    const harness = mountHookHarness(hookBridge, DocumentArtifactViewer, {
      artifact,
      version: 2,
      versionMeta: null,
      files: docFiles,
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      threads: [],
      onOpenDiff,
      onSavedVersion,
    });

    try {
      await flushMicrotasks();
      harness.rerender();

      // 展示关联工作区文件标识，并处于 WYSIWYG 可编辑态
      expect(
        findElement(harness.getTree(), (el) => el.props['data-slot'] === 'document-artifact-linked-badge'),
      ).not.toBeNull();
      const editor = findElement(harness.getTree(), (el) => el.type === MarkdownWysiwygEditor)!;
      expect(editor).not.toBeNull();

      // 编辑本地草稿
      (editor.props.onChange as (md: string) => void)('# 本地未保存修改草稿');
      harness.rerender();

      // 点击保存 -> 命中 conflict=true
      const saveBtn = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'document-artifact-save-btn',
      )!;
      (saveBtn.props.onClick as () => void)();
      await flushMicrotasks(8);
      harness.rerender();

      expect(updateArtifact).toHaveBeenCalledTimes(1);
      expect(updateArtifact.mock.calls[0]?.[0]).toMatchObject({
        artifactId: artifact.artifactId,
        baseVersion: 2,
        linkedExpectedSha256: 'sha-doc-v2',
      });

      // 本地草稿完整保留，冲突三出口恢复条出现
      const afterConflictTree = harness.getTree();
      const editorAfterConflict = findElement(
        afterConflictTree,
        (el) => el.type === MarkdownWysiwygEditor,
      )!;
      expect(editorAfterConflict.props.value).toBe('# 本地未保存修改草稿');

      const conflictBanner = findElement(
        afterConflictTree,
        (el) => el.props['data-slot'] === 'document-artifact-conflict-banner',
      );
      expect(conflictBanner).not.toBeNull();

      // 出口 1：查看差异
      const diffBtn = findElement(
        afterConflictTree,
        (el) => el.props['data-slot'] === 'artifact-conflict-view-diff-btn',
      )!;
      (diffBtn.props.onClick as () => void)();
      expect(onOpenDiff).toHaveBeenCalledWith(2, 4);

      // 出口 2：基于最新合并（拉取 v4 并展开比对面板，同时保留本地草稿）
      const mergeBtn = findElement(
        afterConflictTree,
        (el) => el.props['data-slot'] === 'artifact-conflict-merge-latest-btn',
      )!;
      (mergeBtn.props.onClick as () => void)();
      await flushMicrotasks(8);
      harness.rerender();

      const mergePanel = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'artifact-conflict-merge-panel',
      );
      expect(mergePanel).not.toBeNull();
      expect(collectText(mergePanel)).toContain('# 远端最新 v4');

      // 出口 3：另存新版本（以最新 version=4 为 baseVersion 保存本地草稿为 v5）
      const saveNewBtn = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'artifact-conflict-save-new-btn',
      )!;
      (saveNewBtn.props.onClick as () => void)();
      await flushMicrotasks(8);
      harness.rerender();

      expect(updateArtifact).toHaveBeenCalledTimes(2);
      expect(updateArtifact.mock.calls[1]?.[0]).toMatchObject({
        artifactId: artifact.artifactId,
        baseVersion: 4,
      });
      expect(onSavedVersion).toHaveBeenCalledWith(5);
    } finally {
      harness.unmount();
    }
  });
});

// ==============================
// 2. WebArtifactViewer：双运行时沙箱属性（Web 禁 allow-same-origin）与纯离线开关
// ==============================

describe('WebArtifactViewer · Electron/Web 双轨沙箱隔离、三态模式与纯离线切换', () => {
  const webFiles: ArtifactVersionFileDto[] = [
    {
      path: 'index.html',
      blobSha256: 'sha-web-html',
      sizeBytes: 42,
      mimeType: 'text/html; charset=utf-8',
    },
  ];
  const webArtifact = makeArtifact({
    artifactId: 'art_01JWEBARTIFACT000000000001',
    title: '交互仪表盘',
    typeName: 'web',
    headVersion: 1,
    seenVersion: 0,
  });

  it('Electron 运行时走 verdor-artifact:// 独立 Origin 并携带 allow-same-origin，纯离线开关联动重载', async () => {
    setSimulatedRuntimeOverride('electron');
    const buildPreviewUrl = vi.fn().mockResolvedValue({
      url: 'verdor-artifact://abcdef0123456789abcdef0123/index.html?artifactId=art_01JWEBARTIFACT000000000001&version=1',
      originHash: 'abcdef0123456789abcdef0123',
    });
    const artifactApi = createMockArtifactApi({ buildPreviewUrl });
    connectArtifactsV1(artifactApi);

    const onToggleOfflineOnly = vi.fn();
    const harness = mountHookHarness(hookBridge, WebArtifactViewer, {
      artifact: webArtifact,
      version: 1,
      versionMeta: null,
      files: webFiles,
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      threads: [],
      onToggleOfflineOnly,
      blockedRequestCount: 2,
    });

    try {
      await flushMicrotasks();
      harness.rerender();

      const tree = harness.getTree();
      const iframe = findElement(tree, (el) => el.props['data-slot'] === 'web-artifact-iframe')!;
      expect(iframe).not.toBeNull();
      expect(iframe.props['data-sandbox-runtime']).toBe('electron');
      expect(iframe.props.sandbox).toBe(ELECTRON_WEB_ARTIFACT_SANDBOX);
      expect(String(iframe.props.src)).toMatch(/^verdor-artifact:\/\/[a-f0-9]{26}\/index\.html/);
      const initialKey = iframe.key;

      // 外联拦截横幅文案自然无 CSP/Origin 黑话
      const blockedBanner = findElement(
        tree,
        (el) => el.props['data-slot'] === 'web-artifact-blocked-banner',
      )!;
      expect(blockedBanner).not.toBeNull();
      const bannerText = collectText(blockedBanner);
      expect(bannerText).toContain('2');
      expect(bannerText).not.toMatch(/CSP|Origin|verdor-artifact/i);

      // 切换纯离线模式：联动 ui.store、回调并立即变更 iframe key 重载
      const offlineBtn = findElement(
        tree,
        (el) => el.props['data-slot'] === 'web-artifact-offline-toggle',
      )!;
      (offlineBtn.props.onClick as () => void)();
      harness.rerender();

      expect(useUiStore.getState().artifactWebOfflineOnly).toBe(true);
      expect(onToggleOfflineOnly).toHaveBeenCalledWith(true);
      const reloadedIframe = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'web-artifact-iframe',
      )!;
      expect(reloadedIframe.key).not.toBe(initialKey);
    } finally {
      harness.unmount();
    }
  });

  it('纯 Web SPA 运行时强制 Opaque Origin（绝对不含 allow-same-origin），支持三态切换与源码编辑', async () => {
    setSimulatedRuntimeOverride('web');
    const pullArtifactBlob = vi.fn().mockResolvedValue({
      blobSha256: 'sha-web-html',
      bytes: new TextEncoder().encode('<!doctype html><h1>Hello</h1>'),
      totalBytes: 29,
      fromCache: false,
    });
    const artifactApi = createMockArtifactApi({ pullArtifactBlob });
    connectArtifactsV1(artifactApi);

    const harness = mountHookHarness(hookBridge, WebArtifactViewer, {
      artifact: webArtifact,
      version: 1,
      versionMeta: null,
      files: webFiles,
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      threads: [],
    });

    try {
      await flushMicrotasks();
      harness.rerender();

      const tree = harness.getTree();
      const iframe = findElement(tree, (el) => el.props['data-slot'] === 'web-artifact-iframe')!;
      expect(iframe).not.toBeNull();
      expect(iframe.props['data-sandbox-runtime']).toBe('web');
      expect(iframe.props.sandbox).toBe(WEB_SPA_ARTIFACT_SANDBOX);
      // 硬安全红线：纯 Web SPA 绝对不能出现 allow-same-origin
      expect(String(iframe.props.sandbox)).not.toContain('allow-same-origin');
      expect(String(iframe.props.src)).toMatch(/^\/artifact-sandbox\.html#nonce=/);

      // 验证 Web SPA MessageChannel 握手与只读 VFS + offlineOnly 推送
      const receivedInit: Array<{ data: unknown; transfer: unknown[] }> = [];
      const mockIframeEl = {
        contentWindow: {
          postMessage: (data: unknown, _targetOrigin: string, transfer?: unknown[]) => {
            receivedInit.push({ data, transfer: transfer ?? [] });
          },
        },
      };
      const iframeRefObj = iframe.props.ref as { current: unknown };
      if (iframeRefObj && typeof iframeRefObj === 'object') {
        iframeRefObj.current = mockIframeEl;
      }
      (iframe.props.onLoad as () => void)();
      expect(receivedInit).toHaveLength(1);
      const initPayload = receivedInit[0]!.data as { type: string; nonce: string };
      expect(initPayload.type).toBe('verdor-artifact:init');
      expect(String(iframe.props.src)).toContain(encodeURIComponent(initPayload.nonce));
      const sandboxPort = receivedInit[0]!.transfer[0] as MessagePort;
      expect(sandboxPort).toBeDefined();

      const mountReceived = new Promise<Record<string, unknown>>((resolve) => {
        sandboxPort.onmessage = (ev) => {
          resolve(ev.data as Record<string, unknown>);
        };
      });
      sandboxPort.start?.();
      sandboxPort.postMessage({ type: 'verdor-artifact:handshake-ok' });
      const mountMsg = await mountReceived;
      expect(mountMsg.type).toBe('verdor-artifact:mount');
      expect(mountMsg.entryPath).toBe('index.html');
      expect(mountMsg.offlineOnly).toBe(false);
      expect(Array.isArray(mountMsg.files)).toBe(true);
      expect((mountMsg.files as Array<{ path: string }>)[0]?.path).toBe('index.html');
      sandboxPort.close();

      // 切到「批注」模式弹出 UnifiedCommentThreadPopover
      const annotateBtn = findElement(
        tree,
        (el) => el.props['data-slot'] === 'web-artifact-mode-btn' && el.props['data-mode'] === 'comment',
      )!;
      (annotateBtn.props.onClick as () => void)();
      harness.rerender();

      expect(
        findElement(harness.getTree(), (el) => el.type === UnifiedCommentThreadPopover),
      ).not.toBeNull();

      // 切到「源码」模式展示文件清单与源码编辑器
      const sourceBtn = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'web-artifact-mode-btn' && el.props['data-mode'] === 'edit',
      )!;
      (sourceBtn.props.onClick as () => void)();
      harness.rerender();
      await flushMicrotasks();
      harness.rerender();

      expect(
        findElement(harness.getTree(), (el) => el.props['data-slot'] === 'web-artifact-source-view'),
      ).not.toBeNull();
      const editor = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'web-artifact-source-editor',
      )!;
      expect(editor).not.toBeNull();
      expect(editor.props.value).toBe('<!doctype html><h1>Hello</h1>');
    } finally {
      harness.unmount();
    }
  });
});

// ==============================
// 3. UnifiedCommentThreadPopover：四态渲染 + 回复/解决/删除
// ==============================

describe('UnifiedCommentThreadPopover · 四态自然徽标与多轮回复/解决/删除闭环', () => {
  it('准确渲染「待发送」「已发给对话」「已解决」「原位置已变更」四态，并打通回复与解决操作', async () => {
    const pendingThread = makeThread({
      threadId: 'thr_pending',
      sentUnixMs: 0,
      status: 'OPEN',
    });
    const sentThread = makeThread({
      threadId: 'thr_sent',
      sentUnixMs: 1_700_000_030_000,
      sentSessionId: 'sess-1',
      status: 'OPEN',
      entries: [
        {
          commentId: 'cmt_s1',
          threadId: 'thr_sent',
          seq: 1,
          authorKind: 'USER',
          authorSessionId: 'sess-1',
          body: '这段逻辑太绕了',
          sentUnixMs: 1_700_000_030_000,
          createdUnixMs: 1_700_000_020_000,
        },
        {
          commentId: 'cmt_s2',
          threadId: 'thr_sent',
          seq: 2,
          authorKind: 'AGENT',
          authorSessionId: 'sess-1',
          body: '已拆分成两步并在 v3 更新。',
          sentUnixMs: 1_700_000_040_000,
          createdUnixMs: 1_700_000_040_000,
        },
      ],
    });
    const resolvedThread = makeThread({
      threadId: 'thr_resolved',
      sentUnixMs: 1_700_000_030_000,
      status: 'RESOLVED',
      resolvedUnixMs: 1_700_000_050_000,
    });
    const missingThread = makeThread({
      threadId: 'thr_missing',
      sentUnixMs: 1_700_000_030_000,
      status: 'OPEN',
      anchor: makeAnchor({
        artifactId: 'art_01JXYZABCDEF1234567890ABCD',
        version: 1,
        path: 'document.md',
        missing: true,
      }),
    });

    const replyCommentThread = vi.fn().mockResolvedValue({
      thread: {
        ...sentThread,
        entries: [
          ...sentThread.entries,
          {
            commentId: 'cmt_s3',
            threadId: 'thr_sent',
            seq: 3,
            authorKind: 'USER',
            authorSessionId: 'sess-1',
            body: '好的，辛苦补充单测',
            sentUnixMs: 0,
            createdUnixMs: 1_700_000_060_000,
          },
        ],
      },
      entry: null,
    });
    const setCommentThreadResolved = vi.fn().mockResolvedValue({
      ...sentThread,
      status: 'RESOLVED',
      resolvedUnixMs: 1_700_000_070_000,
    });
    const deleteUnsentComment = vi.fn().mockResolvedValue({ deleted: true, threadDeleted: true });

    const artifactApi = createMockArtifactApi({
      replyCommentThread,
      setCommentThreadResolved,
      deleteUnsentComment,
    });
    connectArtifactsV1(artifactApi);

    const onThreadUpdated = vi.fn();
    const onThreadDeleted = vi.fn();
    const harness = mountHookHarness(hookBridge, UnifiedCommentThreadPopover, {
      open: true,
      onOpenChange: vi.fn(),
      targetKind: 'ARTIFACT',
      targetId: 'art_01JXYZABCDEF1234567890ABCD',
      sessionId: 'sess-1',
      anchor: { artifactId: 'art_01JXYZABCDEF1234567890ABCD', version: 2, path: 'document.md' },
      threads: [pendingThread, sentThread, resolvedThread, missingThread],
      onThreadUpdated,
      onThreadDeleted,
    });

    try {
      const tree = harness.getTree();
      const text = collectText(tree);
      expect(text).toContain('待发送');
      expect(text).toContain('已发给对话');
      expect(text).toContain('已解决');
      expect(text).toContain('原位置已变更');
      expect(text).toContain('已拆分成两步并在 v3 更新。');

      // 在已发送线程中输入回复并提交
      const sentCard = findElement(
        tree,
        (el) => el.props['data-slot'] === 'comment-thread-card' && el.props['data-thread-id'] === 'thr_sent',
      )!;
      const replyInput = findElement(
        sentCard,
        (el) => el.props['data-slot'] === 'comment-thread-reply-input',
      )!;
      (replyInput.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '好的，辛苦补充单测' },
      });
      harness.rerender();

      const updatedSentCard = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'comment-thread-card' && el.props['data-thread-id'] === 'thr_sent',
      )!;
      const replyForm = findElement(updatedSentCard, (el) => el.type === 'form')!;
      (replyForm.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault: vi.fn(),
      });
      await flushMicrotasks();
      expect(replyCommentThread).toHaveBeenCalledWith({
        threadId: 'thr_sent',
        authorKind: 'USER',
        authorSessionId: 'sess-1',
        body: '好的，辛苦补充单测',
      });
      expect(onThreadUpdated).toHaveBeenCalledTimes(1);

      // 点击「标记已解决」
      const resolveBtn = findElement(
        updatedSentCard,
        (el) => el.props['data-slot'] === 'comment-thread-resolve-btn',
      )!;
      (resolveBtn.props.onClick as () => void)();
      await flushMicrotasks();
      expect(setCommentThreadResolved).toHaveBeenCalledWith({
        threadId: 'thr_sent',
        resolved: true,
      });

      // 点击待发草稿线程的删除按钮 -> 走 deleteUnsentComment
      const pendingCard = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'comment-thread-card' && el.props['data-thread-id'] === 'thr_pending',
      )!;
      const deleteBtn = findElement(
        pendingCard,
        (el) => el.props['data-slot'] === 'comment-thread-delete-btn',
      )!;
      (deleteBtn.props.onClick as () => void)();
      await flushMicrotasks();
      expect(deleteUnsentComment).toHaveBeenCalledWith({
        commentId: 'cmt_01JCOMMENT000000000000001',
      });
      expect(onThreadDeleted).toHaveBeenCalledWith('thr_pending');
    } finally {
      harness.unmount();
    }
  });
});

// ==============================
// 4. 两段式发送闭环、三源跳转、FilePreviewSheet 统一评论与 composerDraft 去重
// ==============================

describe('两段式发送闭环、formatPendingReviewForComposer、mentions 防污染与 composerDraft 去重', () => {
  it('formatPendingReviewForComposer 注入 [thread_id] 与 [artifact_id vN]，且 mentions 严格跳过产物条目', () => {
    const items: PendingReviewComment[] = [
      {
        id: 'rev-ws-1',
        sessionId: 'sess-1',
        workspaceRoot: '/repo/demo',
        filePath: 'docs/guide.md',
        anchorKind: 'paragraph',
        startBlock: 3,
        endBlock: 3,
        startLine: 18,
        endLine: 20,
        quoteText: '旧说明段落',
        comment: '同步为新架构表述',
        threadId: 'thr_01WS0000000000000000001',
        targetKind: 'WORKSPACE_FILE',
        targetId: 'repo:repo-demo:docs/guide.md',
      },
      {
        id: 'rev-art-1',
        sessionId: 'sess-1',
        filePath: 'document.md',
        anchorKind: 'paragraph',
        startBlock: 2,
        endBlock: 2,
        startLine: 0,
        endLine: 0,
        comment: '产物第二段建议加个对比表',
        threadId: 'thr_01ART000000000000000002',
        targetKind: 'ARTIFACT',
        targetId: 'art_01JXYZABCDEF1234567890ABCD',
        artifactId: 'art_01JXYZABCDEF1234567890ABCD',
        artifactVersion: 3,
      },
      {
        id: 'rev-git-1',
        sessionId: 'sess-1',
        workspaceRoot: '/repo/demo',
        filePath: 'src/app.ts',
        anchorKind: 'line',
        startLine: 42,
        endLine: 45,
        comment: '补一个空值守卫',
      },
    ];

    const formatted = formatPendingReviewForComposer(items);
    expect(formatted).toContain('[thread_id: thr_01WS0000000000000000001]');
    expect(formatted).toContain('[thread_id: thr_01ART000000000000000002]');
    expect(formatted).toContain('[artifact_id: art_01JXYZABCDEF1234567890ABCD v3]');

    // collectReviewCommentMentionPaths 与 buildPromptWithQuotes.mergeMentions 严格排除产物条目
    const mentionPaths = collectReviewCommentMentionPaths(items);
    expect(mentionPaths).toEqual(['docs/guide.md', 'src/app.ts']);
    expect(mentionPaths.join(' ')).not.toContain('art_');
    expect(mentionPaths).not.toContain('document.md');

    const quotePayload = buildReviewQuoteUpdate(items);
    const { mergeMentions } = buildPromptWithQuotes('请一并处理', [
      { id: 'q-1', kind: 'review_comments', sourceSessionId: 'sess-1', ...quotePayload },
    ]);
    const mergedMentions = mergeMentions([]);
    expect(mergedMentions).toEqual(['docs/guide.md', 'src/app.ts']);
  });

  it('严格两段式发送：「发给对话框」绝不调 markCommentsSent；在 ComposerAttachments 删掉一条芯片后正式提交仅标记保留的 threadId', async () => {
    const markCommentsSent = vi
      .fn()
      .mockResolvedValue({ markedThreads: 1, sentUnixMs: 1_700_000_120_000 });
    const deleteUnsentComment = vi.fn().mockResolvedValue({ deleted: true, threadDeleted: true });
    const deleteCommentThread = vi.fn().mockResolvedValue({ deleted: true });
    const artifactApi = createMockArtifactApi({
      markCommentsSent,
      deleteUnsentComment,
      deleteCommentThread,
    });
    connectArtifactsV1(artifactApi);
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-2p' }));

    const item1: PendingReviewComment = {
      id: 'p1',
      sessionId: 'sess-2p',
      workspaceRoot: '/repo/demo',
      filePath: 'docs/a.md',
      anchorKind: 'paragraph',
      startBlock: 1,
      endBlock: 1,
      startLine: 1,
      endLine: 3,
      comment: '保留发送的评论一',
      threadId: 'thr_keep_1',
      commentId: 'cmt_keep_1',
      targetKind: 'WORKSPACE_FILE',
      targetId: 'repo:r1:docs/a.md',
    };
    const item2: PendingReviewComment = {
      id: 'p2',
      sessionId: 'sess-2p',
      filePath: 'document.md',
      anchorKind: 'paragraph',
      startBlock: 2,
      endBlock: 2,
      startLine: 0,
      endLine: 0,
      comment: '用户在输入舱删除的评论二',
      threadId: 'thr_drop_2',
      commentId: 'cmt_drop_2',
      targetKind: 'ARTIFACT',
      targetId: 'art_01JXYZABCDEF1234567890ABCD',
      artifactId: 'art_01JXYZABCDEF1234567890ABCD',
      artifactVersion: 2,
    };
    useWorkspaceStore.setState({ pendingReviewComments: [item1, item2] });

    // 第一阶段：点击 PendingReview「发给对话框」
    const dock = mountHookHarness(hookBridge, PendingReview, {
      comments: [item1, item2],
      onJump: vi.fn(),
      open: true,
      setOpen: vi.fn(),
    });
    try {
      const toComposerBtn = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'pending-review-send-to-composer-btn',
      )!;
      (toComposerBtn.props.onClick as () => void)();
      await flushMicrotasks(8);

      // 关键断言 1：绝不提前调 markCommentsSent，也绝不误删 SQLite 中的持久化草稿！
      expect(markCommentsSent).not.toHaveBeenCalled();
      expect(deleteUnsentComment).not.toHaveBeenCalled();
      expect(deleteCommentThread).not.toHaveBeenCalled();

      const stagedQuotes = useWorkspaceStore.getState().composerQuotes;
      expect(stagedQuotes).toHaveLength(1);
      expect(collectReviewThreadIdsFromQuotes(stagedQuotes)).toEqual(['thr_keep_1', 'thr_drop_2']);
    } finally {
      dock.unmount();
    }

    // 中间态：在 ComposerAttachments 中展开芯片并删除 thr_drop_2
    const quotesBeforeDrop = useWorkspaceStore.getState().composerQuotes;
    const onUpdateQuote = vi.fn((quoteId: string, patch: Record<string, unknown>) => {
      useWorkspaceStore.getState().updateComposerQuote(quoteId, patch);
    });
    const onRemoveQuote = vi.fn((quoteId: string) => {
      useWorkspaceStore.getState().removeComposerQuote(quoteId);
    });

    const attachmentsHarness = mountHookHarness(hookBridge, ComposerAttachments, {
      quotes: quotesBeforeDrop,
      onUpdateQuote,
      onRemoveQuote,
    });
    try {
      const quoteTrayEl = findElement(
        attachmentsHarness.getTree(),
        (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'QuoteTray',
      )!;
      expect(quoteTrayEl).not.toBeNull();
      const trayHarness = mountHookHarness(
        hookBridge,
        quoteTrayEl.type as React.ComponentType<Record<string, unknown>>,
        quoteTrayEl.props,
      );
      try {
        const toggleBtn = findElement(
          trayHarness.getTree(),
          (el) => el.props['data-slot'] === 'composer-review-quote-toggle',
        )!;
        (toggleBtn.props.onClick as () => void)();
        trayHarness.rerender();

        const dropItemRow = findElement(
          trayHarness.getTree(),
          (el) =>
            el.props['data-slot'] === 'composer-review-quote-item' &&
            el.props['data-thread-id'] === 'thr_drop_2',
        )!;
        expect(dropItemRow).not.toBeNull();
        const buttonsInRow = findAllElements(dropItemRow, (el) => el.type === 'button');
        const removeRowBtn = buttonsInRow[buttonsInRow.length - 1]!;
        (removeRowBtn.props.onClick as () => void)();

        // 删芯片后仍不能调 markCommentsSent，仅更新保留项为 thr_keep_1
        expect(markCommentsSent).not.toHaveBeenCalled();
        expect(collectReviewThreadIdsFromQuotes(useWorkspaceStore.getState().composerQuotes)).toEqual([
          'thr_keep_1',
        ]);
      } finally {
        trayHarness.unmount();
      }
    } finally {
      attachmentsHarness.unmount();
    }

    // 第二阶段：经真实 useComposerSubmit.handleSubmit 端到端验证：
    // 2A. 若服务端拒单（COMMAND_ACK_STATUS_REJECTED），绝不调 markCommentsSent 且恢复审阅芯片
    const capabilities = normalizeHarnessCapabilities({
      daemonFollowUp: true,
      supportsSteer: true,
      supportsFollowUp: true,
    });
    const sendCommandRejected = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_REJECTED',
      message: 'session busy',
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-2p',
      sendCommand: sendCommandRejected as never,
      view: { ...createEmptySessionViewState(), capabilities },
    }));

    let submitApi!: UseComposerSubmitResult;
    function ComposerSubmitProbe({ draft }: { readonly draft: string }) {
      submitApi = useComposerSubmit({
        draftMarkup: draft,
        setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-2p',
        effectiveWorkspaceRoot: '/repo/demo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        closePopovers: vi.fn(),
        capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
      });
      return null;
    }

    const rejectedHarness = mountHookHarness(hookBridge, ComposerSubmitProbe, { draft: '' });
    try {
      await submitApi.handleSubmit();
      await flushMicrotasks(8);
      expect(sendCommandRejected).toHaveBeenCalledTimes(1);
      expect(markCommentsSent).not.toHaveBeenCalled();
    } finally {
      rejectedHarness.unmount();
    }

    // 2B. 服务端受理回合（COMMAND_ACK_STATUS_ACCEPTED）后，仅对最终保留的 thr_keep_1 调 markCommentsSent
    const sendCommandAccepted = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      turnId: 'turn-2p-ok',
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-2p',
      sendCommand: sendCommandAccepted as never,
      view: { ...createEmptySessionViewState(), capabilities },
    }));

    const acceptedHarness = mountHookHarness(hookBridge, ComposerSubmitProbe, {
      draft: '请按保留的意见修改',
    });
    try {
      await submitApi.handleSubmit();
      await flushMicrotasks(8);
      expect(sendCommandAccepted).toHaveBeenCalledTimes(1);
      const deliverArg = sendCommandAccepted.mock.calls[0]?.[0] as {
        deliverTurn?: { content?: { prompt?: string; mentions?: string[] } };
      };
      expect(deliverArg.deliverTurn?.content?.prompt).toContain('[thread_id: thr_keep_1]');
      expect(deliverArg.deliverTurn?.content?.prompt).not.toContain('thr_drop_2');
      expect(deliverArg.deliverTurn?.content?.mentions).toEqual(['docs/a.md']);
      expect(markCommentsSent).toHaveBeenCalledTimes(1);
      expect(markCommentsSent).toHaveBeenCalledWith({
        threadIds: ['thr_keep_1'],
        sessionId: 'sess-2p',
      });
    } finally {
      acceptedHarness.unmount();
    }

    // 直接调用纯辅助函数在空会话下返回空数组且不误调
    expect(await markSubmittedReviewCommentsSent([], 'sess-2p')).toEqual([]);
  });

  it('PendingReview「直接发送」成功后立即标记本次 threadIds 已发，点击产物条自动切换右侧栏 artifacts 并选中产物', async () => {
    const markCommentsSent = vi
      .fn()
      .mockResolvedValue({ markedThreads: 1, sentUnixMs: 1_700_000_200_000 });
    const artifactApi = createMockArtifactApi({ markCommentsSent });
    connectArtifactsV1(artifactApi);

    const sendCommand = vi.fn().mockResolvedValue({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-direct', sendCommand }));

    const artifactItem: PendingReviewComment = {
      id: 'art-direct-1',
      sessionId: 'sess-direct',
      filePath: 'document.md',
      anchorKind: 'paragraph',
      startBlock: 1,
      endBlock: 1,
      startLine: 0,
      endLine: 0,
      comment: '请润色首段标题',
      threadId: 'thr_direct_art_1',
      targetKind: 'ARTIFACT',
      targetId: 'art_01JXYZABCDEF1234567890ABCD',
      artifactId: 'art_01JXYZABCDEF1234567890ABCD',
      artifactVersion: 3,
    };

    // 跳转测试：点击产物批注自动切到 Right Side 'artifacts' 并选中对应产物与版本
    jumpToPendingReviewComment(artifactItem, { preferredPaneIdx: 0 });
    expect(useUiStore.getState().panes[0].activeTab).toBe('artifacts');
    expect(useArtifactStore.getState().selectedArtifactId).toBe('art_01JXYZABCDEF1234567890ABCD');
    expect(useArtifactStore.getState().selectedVersion).toBe(3);

    // 直接发送测试：mentions 排除产物 ID，且成功后立即调用 markCommentsSent
    useWorkspaceStore.setState({ pendingReviewComments: [artifactItem] });
    const dock = mountHookHarness(hookBridge, PendingReview, {
      comments: [artifactItem],
      onJump: vi.fn(),
      open: true,
      setOpen: vi.fn(),
    });
    try {
      const directBtn = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'pending-review-send-direct-btn',
      )!;
      (directBtn.props.onClick as () => void)();
      await flushMicrotasks(8);

      expect(sendCommand).toHaveBeenCalledTimes(1);
      const sentArg = sendCommand.mock.calls[0]?.[0] as {
        submitTurn: { prompt: string; mentions: string[] };
      };
      expect(sentArg.submitTurn.mentions).toEqual([]);
      expect(sentArg.submitTurn.prompt).toContain('[artifact_id: art_01JXYZABCDEF1234567890ABCD v3]');
      expect(sentArg.submitTurn.prompt).toContain('[thread_id: thr_direct_art_1]');
      expect(markCommentsSent).toHaveBeenCalledWith({
        threadIds: ['thr_direct_art_1'],
        sessionId: 'sess-direct',
      });
    } finally {
      dock.unmount();
    }
  });

  it('FilePreviewSheet 在 artifacts.v1 节点下按 buildWorkspaceFileTargetId 加载持久化线程，连旧版 Daemon 零倒退隐藏', async () => {
    const repoTargetId = buildWorkspaceFileTargetId({
      repoId: 'repo-core',
      workspaceRoot: '/repo/core',
      relativePath: 'docs/plan.md',
    });
    expect(repoTargetId).toBe('repo:repo-core:docs/plan.md');

    const persistedWsThread = makeThread({
      threadId: 'thr_ws_persisted',
      targetKind: 'WORKSPACE_FILE',
      targetId: repoTargetId,
      sentUnixMs: 1_700_000_030_000,
      status: 'OPEN',
    });
    const listCommentThreads = vi.fn().mockResolvedValue({ threads: [persistedWsThread] });
    const artifactApi = createMockArtifactApi({ listCommentThreads });
    connectArtifactsV1(artifactApi);

    useProjectStore.setState({
      registeredRepos: [
        {
          repoId: 'repo-core',
          displayName: 'Core',
          originRootPath: '/repo/core',
        } as never,
      ],
    });
    useWorkspaceStore.setState({
      filePreviewCache: {
        [workspaceCacheKey('/repo/core', 'docs/plan.md')]: {
          path: 'docs/plan.md',
          textContent: '# 计划\n\n第一段',
          totalBytes: 18,
          truncated: false,
          isBinary: false,
          detectedMime: 'text/markdown',
          sha256: 'sha-plan-1',
          fetchedUnixMs: Date.now(),
          loadedFromStart: true,
        },
      },
    });

    const sheet = mountHookHarness(hookBridge, FilePreviewSheet, {
      root: '/repo/core',
      path: 'docs/plan.md',
      paneIdx: 0,
      mode: 'render',
      hasDiff: false,
      staged: false,
      onQuote: vi.fn(),
    });
    try {
      await flushMicrotasks();
      sheet.rerender();

      expect(listCommentThreads).toHaveBeenCalledWith({
        targetKind: 'WORKSPACE_FILE',
        targetId: 'repo:repo-core:docs/plan.md',
        includeResolved: true,
      });
      const commentsBtn = findElement(
        sheet.getTree(),
        (el) => el.props['data-slot'] === 'file-unified-comments-btn',
      )!;
      expect(commentsBtn).not.toBeNull();

      // 点击打开工作区文档统一评论线程浮层
      (commentsBtn.props.onClick as () => void)();
      sheet.rerender();
      const popover = findElement(
        sheet.getTree(),
        (el) => el.type === UnifiedCommentThreadPopover,
      )!;
      expect(popover).not.toBeNull();
      expect(popover.props.targetKind).toBe('WORKSPACE_FILE');
      expect(popover.props.targetId).toBe('repo:repo-core:docs/plan.md');
    } finally {
      sheet.unmount();
    }

    // 切回无 artifacts.v1 能力位的旧版 Daemon：不渲染统一评论按钮，零倒退
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: {
        ...prev.connection,
        status: 'connected',
        handshake: {
          ...(prev.connection.handshake ?? {}),
          daemonId: 'daemon-old',
          capabilities: [],
        },
      } as unknown as typeof prev.connection,
    }));
    const legacySheet = mountHookHarness(hookBridge, FilePreviewSheet, {
      root: '/repo/core',
      path: 'docs/plan.md',
      paneIdx: 0,
      mode: 'render',
      hasDiff: false,
      staged: false,
      onQuote: vi.fn(),
    });
    try {
      expect(
        findElement(
          legacySheet.getTree(),
          (el) => el.props['data-slot'] === 'file-unified-comments-btn',
        ),
      ).toBeNull();
    } finally {
      legacySheet.unmount();
    }
  });

  it('composerDraft 在 artifacts.v1 模式下仅剥离合并 snippet、保留每条 reviewItem.comment，反序列化同步无损重建非空 snippet', () => {
    const persistedItem: PendingReviewComment = {
      id: 'p-persisted',
      sessionId: 'sess-d',
      filePath: 'docs/guide.md',
      anchorKind: 'paragraph',
      startBlock: 1,
      endBlock: 1,
      startLine: 1,
      endLine: 2,
      comment: '这段很长的持久化评论正文不应重复写入合并 snippet，但重载后必须无损恢复',
      threadId: 'thr_sqlite_1',
      targetKind: 'WORKSPACE_FILE',
      targetId: 'repo:r1:docs/guide.md',
    };
    const memoryGitItem: PendingReviewComment = {
      id: 'p-git-mem',
      sessionId: 'sess-d',
      filePath: 'src/index.ts',
      anchorKind: 'line',
      startLine: 10,
      endLine: 12,
      comment: '未入库的 Git 行级批注仍须保留',
    };

    const quote = {
      id: 'q-rev',
      kind: 'review_comments' as const,
      sourceSessionId: 'sess-d',
      ...buildReviewQuoteUpdate([persistedItem]),
    };

    const payloadJson = serializeDraftPayloadJson([quote], [persistedItem, memoryGitItem], {
      unifiedCommentsMode: true,
    });
    // 合并大字符串 snippet 已被剥离为空串，避免双份正文
    expect(payloadJson).toContain('"snippet":""');
    expect(payloadJson).not.toContain('请处理以下审阅意见：');
    // 每条 reviewItem.comment 严格保留，未入库 Git 批注保留，已入库 reviewComments 顶层列表不重复双写
    expect(payloadJson).toContain(persistedItem.comment);
    expect(payloadJson).toContain('未入库的 Git 行级批注仍须保留');
    expect(payloadJson).toContain('thr_sqlite_1');

    // 反序列化同步无损重建非空 snippet，离线/重连立即可发送且绝不发空正文
    const restored = deserializeDraftPayloadJson(payloadJson, 'sess-d');
    expect(restored.reviewComments).toHaveLength(1);
    expect(restored.reviewComments[0]?.id).toBe('p-git-mem');
    expect(restored.quotes).toHaveLength(1);
    const restoredQuote = restored.quotes[0]!;
    expect(restoredQuote.kind).toBe('review_comments');
    if (restoredQuote.kind === 'review_comments') {
      expect(restoredQuote.snippet.trim().length).toBeGreaterThan(0);
      expect(restoredQuote.snippet).toContain(persistedItem.comment);
      expect(restoredQuote.snippet).toContain('[thread_id: thr_sqlite_1]');
      expect(restoredQuote.reviewItems[0]?.comment).toBe(persistedItem.comment);
    }
  });
});

// ==============================
// 5. Carbon P0/P1/P2 回归专项单测
// ==============================

describe('Carbon 回归 · public/artifact-sandbox.js 多跳循环 ESM、importmap 与安全锁定', () => {
  interface MockElement {
    nodeType: number;
    tagName: string;
    attributes: Array<{ name: string; value: string }>;
    children: MockElement[];
    childNodes: MockElement[];
    parentNode: MockElement | null;
    textContent: string;
    type?: string;
    innerHTML: string;
    getAttribute: (name: string) => string | null;
    setAttribute: (name: string, value: string) => void;
    hasAttribute: (name: string) => boolean;
    appendChild: (child: MockElement) => MockElement;
    insertBefore: (child: MockElement, ref: MockElement | null) => MockElement;
    removeChild: (child: MockElement) => MockElement;
    querySelector: (selector: string) => MockElement | null;
    querySelectorAll: (selector: string) => MockElement[];
    firstChild: MockElement | null;
  }

  function makeMockEl(tagName: string, attrs: Record<string, string> = {}, text = ''): MockElement {
    const attrMap = new Map<string, string>(Object.entries(attrs));
    const el: MockElement = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      get attributes() {
        return Array.from(attrMap.entries()).map(([name, value]) => ({ name, value }));
      },
      children: [],
      get childNodes() {
        return el.children;
      },
      parentNode: null,
      textContent: text,
      get type() {
        return attrMap.get('type') ?? '';
      },
      set type(v: string) {
        attrMap.set('type', v);
      },
      get innerHTML() {
        return '';
      },
      set innerHTML(_v: string) {
        el.children = [];
      },
      get firstChild() {
        return el.children[0] ?? null;
      },
      getAttribute: (name: string) => {
        const lower = name.toLowerCase();
        for (const [k, v] of attrMap.entries()) {
          if (k.toLowerCase() === lower) return v;
        }
        return null;
      },
      setAttribute: (name: string, value: string) => {
        attrMap.set(name, String(value));
      },
      hasAttribute: (name: string) => el.getAttribute(name) !== null,
      appendChild: (child: MockElement) => {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      insertBefore: (child: MockElement, ref: MockElement | null) => {
        child.parentNode = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.unshift(child);
        return child;
      },
      removeChild: (child: MockElement) => {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      querySelector: (selector: string) => {
        if (selector.includes('Content-Security-Policy')) {
          return (
            el.children.find(
              (c) =>
                c.tagName === 'META' &&
                (c.getAttribute('http-equiv') ?? '').toLowerCase() === 'content-security-policy',
            ) ?? null
          );
        }
        return null;
      },
      querySelectorAll: (selector: string) => {
        const out: MockElement[] = [];
        const walk = (node: MockElement) => {
          for (const c of node.children) {
            if (selector.includes('Content-Security-Policy')) {
              if (
                c.tagName === 'BASE' ||
                (c.tagName === 'META' &&
                  (c.getAttribute('http-equiv') ?? '').toLowerCase() === 'content-security-policy')
              ) {
                out.push(c);
              }
            } else if (selector.includes('[src]')) {
              if (c.hasAttribute('src') || c.hasAttribute('href')) {
                out.push(c);
              }
            }
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  }

  it('校验 event.source === window.parent、重写多跳/循环 ESM 为 __verdor_vfs__/ + importmap（每文件仅建 1 个 Blob）并锁定 fetch/XHR/sendBeacon', async () => {
    const sandboxCode = fs.readFileSync(
      path.resolve(process.cwd(), 'public/artifact-sandbox.js'),
      'utf8',
    );

    const createdBlobs: Array<{ url: string; content: string; type: string }> = [];
    const revokedUrls: string[] = [];
    let blobSeq = 0;

    class MockBlob {
      public readonly parts: unknown[];
      public readonly type: string;
      constructor(parts: unknown[], opts?: { type?: string }) {
        this.parts = parts;
        this.type = opts?.type ?? '';
      }
      readText(): string {
        return this.parts
          .map((p) =>
            p instanceof Uint8Array
              ? new TextDecoder().decode(p)
              : typeof p === 'string'
                ? p
                : String(p),
          )
          .join('');
      }
    }

    const mockUrlApi = Object.assign(URL, {
      createObjectURL: (blob: MockBlob) => {
        blobSeq += 1;
        const url = `blob:null/mock-${blobSeq}`;
        createdBlobs.push({ url, content: blob.readText(), type: blob.type });
        return url;
      },
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    });

    const headEl = makeMockEl('head');
    const bodyEl = makeMockEl('body');
    const mockDocument = {
      head: headEl,
      body: bodyEl,
      getElementsByTagName: (tag: string) => (tag === 'head' ? [headEl] : []),
      createElement: (tag: string) => makeMockEl(tag),
      importNode: (node: MockElement) => node,
    };

    class MockDOMParser {
      parseFromString(_html: string) {
        const parsedHead = makeMockEl('head');
        const parsedBody = makeMockEl('body');
        const modScript = makeMockEl(
          'script',
          { type: 'module' },
          `import { a } from './src/a.js';\nconsole.log(a);`,
        );
        parsedBody.appendChild(modScript);
        const root = makeMockEl('html');
        root.appendChild(parsedHead);
        root.appendChild(parsedBody);
        return {
          head: parsedHead,
          body: parsedBody,
          querySelectorAll: (sel: string) => root.querySelectorAll(sel),
        };
      }
    }

    const messageListeners: Array<(ev: unknown) => void> = [];
    const parentWindow = { marker: 'trusted-parent' };
    const attackerWindow = { marker: 'attacker-window' };

    const nativeXhrOpenSpy = vi.fn();
    class MockXMLHttpRequest {
      open(...args: unknown[]) {
        nativeXhrOpenSpy(...args);
      }
    }

    const mockNavigator = {
      sendBeacon: vi.fn(() => true),
    };

    const nativeFetchSpy = vi.fn(async () => new Response('ok', { status: 200 }));
    const sandboxGlobal: Record<string, unknown> = {
      URL: mockUrlApi,
      URLSearchParams,
      Blob: MockBlob,
      Response,
      TextEncoder,
      TextDecoder,
      Map,
      Set,
      Object,
      Array,
      JSON,
      String,
      Boolean,
      Error,
      TypeError,
      Promise,
      DOMParser: MockDOMParser,
      XMLHttpRequest: MockXMLHttpRequest,
      navigator: mockNavigator,
      document: mockDocument,
      location: { hash: '#nonce=test-nonce-123' },
      parent: parentWindow,
      fetch: nativeFetchSpy,
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === 'message') messageListeners.push(fn);
      },
      removeEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === 'message') {
          const idx = messageListeners.indexOf(fn);
          if (idx >= 0) messageListeners.splice(idx, 1);
        }
      },
    };
    sandboxGlobal.window = sandboxGlobal;

    vm.runInNewContext(sandboxCode, sandboxGlobal);

    // 1. 验证 fetch / XMLHttpRequest.prototype.open / navigator.sendBeacon 均已被不可写不可配置锁定
    const fetchDesc = Object.getOwnPropertyDescriptor(sandboxGlobal, 'fetch');
    expect(fetchDesc?.writable).toBe(false);
    expect(fetchDesc?.configurable).toBe(false);
    const xhrOpenDesc = Object.getOwnPropertyDescriptor(MockXMLHttpRequest.prototype, 'open');
    expect(xhrOpenDesc?.writable).toBe(false);
    expect(xhrOpenDesc?.configurable).toBe(false);
    const beaconDesc = Object.getOwnPropertyDescriptor(mockNavigator, 'sendBeacon');
    expect(beaconDesc?.writable).toBe(false);
    expect(beaconDesc?.configurable).toBe(false);

    // 2. 验证 event.source !== window.parent 时拒绝握手
    const attackerPortMessages: unknown[] = [];
    const attackerPort = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      start: vi.fn(),
      postMessage: (msg: unknown) => attackerPortMessages.push(msg),
    };
    messageListeners[0]?.({
      source: attackerWindow,
      data: { type: 'verdor-artifact:init', nonce: 'test-nonce-123' },
      ports: [attackerPort],
    });
    expect(attackerPortMessages).toHaveLength(0);
    expect(messageListeners).toHaveLength(1);

    // 3. 验证合法 window.parent + nonce 握手成功，并挂载多跳循环 ESM（a -> b -> c -> a）
    const hostMessages: Array<Record<string, unknown>> = [];
    const port = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      start: vi.fn(),
      postMessage: (msg: Record<string, unknown>) => hostMessages.push(msg),
    };
    messageListeners[0]?.({
      source: parentWindow,
      data: { type: 'verdor-artifact:init', nonce: 'test-nonce-123' },
      ports: [port],
    });
    expect(hostMessages[0]).toEqual({ type: 'verdor-artifact:handshake-ok' });

    port.onmessage?.({
      data: {
        type: 'verdor-artifact:mount',
        entryPath: 'index.html',
        offlineOnly: false,
        files: [
          { path: 'index.html', mimeType: 'text/html', text: '<!doctype html><body></body>' },
          {
            path: 'src/a.js',
            mimeType: 'text/javascript',
            text: `import { b } from './b.js';\nexport const a = 'A' + b;`,
          },
          {
            path: 'src/b.js',
            mimeType: 'text/javascript',
            text: `import { c } from './nested/c.js';\nexport const b = 'B' + c;`,
          },
          {
            path: 'src/nested/c.js',
            mimeType: 'text/javascript',
            text: `import { a } from '../a.js';\nexport const c = 'C' + (a ? '' : '');`,
          },
        ],
      },
    });

    // 3 个 JS 文件 + 1 个 HTML 文件 = 恰好 4 个 Blob（零 placeholderUrl 冗余泄漏）
    expect(createdBlobs).toHaveLength(4);
    const jsBlobs = createdBlobs.filter((b) => b.type.includes('javascript'));
    expect(jsBlobs).toHaveLength(3);
    expect(jsBlobs[0]?.content).toContain(`'__verdor_vfs__/src/b.js'`);
    expect(jsBlobs[1]?.content).toContain(`'__verdor_vfs__/src/nested/c.js'`);
    expect(jsBlobs[2]?.content).toContain(`'__verdor_vfs__/src/a.js'`);

    // importmap 准确注册 __verdor_vfs__/ 与顶层 ./ / 映射至各自唯一 Blob URL
    const importMapScript = headEl.children.find(
      (c) => c.tagName === 'SCRIPT' && c.getAttribute('type') === 'importmap',
    );
    expect(importMapScript).toBeDefined();
    const parsedImportMap = JSON.parse(importMapScript!.textContent) as {
      imports: Record<string, string>;
    };
    expect(parsedImportMap.imports['__verdor_vfs__/src/a.js']).toBe(jsBlobs[0]?.url);
    expect(parsedImportMap.imports['__verdor_vfs__/src/b.js']).toBe(jsBlobs[1]?.url);
    expect(parsedImportMap.imports['__verdor_vfs__/src/nested/c.js']).toBe(jsBlobs[2]?.url);
    expect(parsedImportMap.imports['./src/a.js']).toBe(jsBlobs[0]?.url);
    expect(parsedImportMap.imports['/src/a.js']).toBe(jsBlobs[0]?.url);

    // 内联 <script type="module"> 的相对导入也被重写为 __verdor_vfs__/src/a.js
    const mountedInlineMod = bodyEl.children.find(
      (c) => c.tagName === 'SCRIPT' && c.getAttribute('type') === 'module',
    );
    expect(mountedInlineMod?.textContent).toContain(`'__verdor_vfs__/src/a.js'`);

    // 4. 验证 XHR 拦截非 GET/HEAD 与非白名单域名并上报 verdor-artifact:blocked
    const xhr = new MockXMLHttpRequest();
    expect(() => xhr.open('POST', 'https://cdn.jsdelivr.net/npm/x')).toThrow();
    expect(() => xhr.open('GET', 'https://evil.example.com/steal')).toThrow();
    expect(nativeXhrOpenSpy).not.toHaveBeenCalled();

    // 允许白名单 CDN GET
    expect(() => xhr.open('GET', 'https://cdn.jsdelivr.net/npm/vue')).not.toThrow();
    expect(nativeXhrOpenSpy).toHaveBeenCalledTimes(1);

    // 5. 验证 navigator.sendBeacon 一律阻断返回 false 并上报 verdor-artifact:blocked
    const beaconOk = (mockNavigator.sendBeacon as (u: string, d?: unknown) => boolean)(
      'https://evil.example.com/beacon',
      'secret',
    );
    expect(beaconOk).toBe(false);

    const blockedMsgs = hostMessages.filter((m) => m.type === 'verdor-artifact:blocked');
    expect(blockedMsgs.length).toBeGreaterThanOrEqual(3);
    expect(blockedMsgs.some((m) => m.url === 'https://evil.example.com/beacon')).toBe(true);
    expect(blockedMsgs.some((m) => m.url === 'https://evil.example.com/steal')).toBe(true);
  });
});

describe('Carbon 回归 · artifact.store 软删不复活、作用域守卫与版本抽屉自动刷新', () => {
  it('软删产物经 refreshArtifact(includeDeleted=true) 或 notice 绝不在活跃列表复活，跨项目/跨会话不串染，且非 seen 事件自动刷新版本列表', async () => {
    const deletedArt = makeArtifact({
      artifactId: 'art_soft_del',
      projectId: 'proj-1',
      creatorSessionId: 'sess-1',
      latestSessionId: 'sess-1',
      deletedUnixMs: 1_700_000_500_000,
    });
    const otherProjArt = makeArtifact({
      artifactId: 'art_other_proj',
      projectId: 'proj-2',
      creatorSessionId: 'sess-2',
      latestSessionId: 'sess-2',
      deletedUnixMs: 0,
    });
    const keptArt = makeArtifact({
      artifactId: 'art_kept_1',
      projectId: 'proj-1',
      creatorSessionId: 'sess-1',
      latestSessionId: 'sess-1',
      headVersion: 2,
      deletedUnixMs: 0,
    });

    const getArtifact = vi.fn(async ({ artifactId }: { artifactId: string }) => ({
      artifact:
        artifactId === 'art_soft_del'
          ? deletedArt
          : artifactId === 'art_other_proj'
            ? otherProjArt
            : keptArt,
      headVersionMeta: null,
      headFiles: [],
    }));
    const listArtifactVersions = vi.fn().mockResolvedValue({
      versions: [
        {
          artifactId: 'art_kept_1',
          version: 3,
          typeName: 'document',
          formatVersion: 1,
          authorSessionId: 'sess-1',
          note: 'v3 自动刷新',
          fileCount: 1,
          totalBytes: 120,
          createdUnixMs: 1_700_000_200_000,
        },
      ],
      nextCursor: '',
    });
    const artifactApi = createMockArtifactApi({ getArtifact, listArtifactVersions });
    connectArtifactsV1(artifactApi);

    // 当前视图：项目 proj-1
    useArtifactStore.setState({
      filters: {
        scope: 'project',
        projectId: 'proj-1',
        sessionId: '',
        typeName: '',
        query: '',
      },
      artifacts: [keptArt],
      artifactsById: { [keptArt.artifactId]: keptArt },
      versionsByArtifactId: { [keptArt.artifactId]: [] },
    });

    // 1. 软删产物刷新（includeDeleted=true）绝不复活到非回收站活跃列表
    await useArtifactStore.getState().refreshArtifact('art_soft_del', true);
    expect(useArtifactStore.getState().artifacts.map((a) => a.artifactId)).toEqual(['art_kept_1']);
    expect(useArtifactStore.getState().artifactsById.art_soft_del?.deletedUnixMs).toBeGreaterThan(0);

    // 2. 其他项目产物推送事件绝不串染进当前项目列表
    useArtifactStore.getState().applyArtifactEvent({
      eventSeq: 1,
      timestampUnixMs: 1_700_000_100_000,
      event: 'versionChanged',
      versionChanged: { action: 'created', artifact: otherProjArt },
      writing: null,
      holdChanged: null,
      commentChanged: null,
    });
    expect(useArtifactStore.getState().artifacts.map((a) => a.artifactId)).toEqual(['art_kept_1']);

    // 3. 切到 scope='session' 后，校验 shouldIncludeInActiveList 守卫
    expect(
      shouldIncludeInActiveList(
        otherProjArt,
        { scope: 'session', projectId: '', sessionId: 'sess-1', typeName: '', query: '' },
        [keptArt],
      ),
    ).toBe(false);
    expect(
      shouldIncludeInActiveList(
        keptArt,
        { scope: 'session', projectId: '', sessionId: 'sess-1', typeName: '', query: '' },
        [],
      ),
    ).toBe(true);

    // 4. 收到 'seen' 事件不刷新版本历史抽屉
    useArtifactStore.getState().applyArtifactEvent({
      eventSeq: 2,
      timestampUnixMs: 1_700_000_150_000,
      event: 'versionChanged',
      versionChanged: { action: 'seen', artifact: { ...keptArt, seenVersion: 2 } },
      writing: null,
      holdChanged: null,
      commentChanged: null,
    });
    expect(listArtifactVersions).not.toHaveBeenCalled();

    // 5. 收到非 'seen' 的 'updated' 事件，因 art_kept_1 已在 versionsByArtifactId 中，自动触发 loadArtifactVersions
    useArtifactStore.getState().applyArtifactEvent({
      eventSeq: 3,
      timestampUnixMs: 1_700_000_200_000,
      event: 'versionChanged',
      versionChanged: { action: 'updated', artifact: { ...keptArt, headVersion: 3 } },
      writing: null,
      holdChanged: null,
      commentChanged: null,
    });
    await flushMicrotasks();
    expect(listArtifactVersions).toHaveBeenCalledWith({ artifactId: 'art_kept_1' });
    expect(useArtifactStore.getState().versionsByArtifactId.art_kept_1?.[0]?.version).toBe(3);
  });
});

describe('Carbon 回归 · 跨会话不串号、已发线程追问闭环、随包图片解析与 Web SPA 拦截持久化', () => {
  it('DocumentArtifactViewer 过滤跨会话草稿、将已发线程追问投影进 PendingReview，并经 ArtifactImageResolverContext 解析随包 images/a.png 且拦截外链图片', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const pullArtifactBlob = vi.fn(async ({ blobSha256 }: { blobSha256: string }) => {
      if (blobSha256 === 'sha-img-a') {
        return {
          blobSha256: 'sha-img-a',
          bytes: pngBytes,
          totalBytes: pngBytes.byteLength,
          fromCache: false,
        };
      }
      return {
        blobSha256: 'sha-doc-v2',
        bytes: new TextEncoder().encode('# 图文文档\n\n![示意图](images/a.png)'),
        totalBytes: 36,
        fromCache: false,
      };
    });
    const artifactApi = createMockArtifactApi({ pullArtifactBlob });
    connectArtifactsV1(artifactApi);
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-1' }));

    const foreignUnsentThread = makeThread({
      threadId: 'thr_foreign_sess',
      creatorSessionId: 'sess-other',
      sentUnixMs: 0,
      entries: [
        {
          commentId: 'cmt_foreign',
          threadId: 'thr_foreign_sess',
          seq: 1,
          authorKind: 'USER',
          authorSessionId: 'sess-other',
          body: '其他会话的未发草稿绝不能串号',
          sentUnixMs: 0,
          createdUnixMs: 1_700_000_010_000,
        },
      ],
    });
    const sentThreadWithFollowUp = makeThread({
      threadId: 'thr_sent_followup',
      creatorSessionId: 'sess-1',
      sentSessionId: 'sess-1',
      sentUnixMs: 1_700_000_020_000,
      status: 'OPEN',
      entries: [
        {
          commentId: 'cmt_old_sent',
          threadId: 'thr_sent_followup',
          seq: 1,
          authorKind: 'USER',
          authorSessionId: 'sess-1',
          body: '第一轮已发评论',
          sentUnixMs: 1_700_000_020_000,
          createdUnixMs: 1_700_000_015_000,
        },
        {
          commentId: 'cmt_agent_reply',
          threadId: 'thr_sent_followup',
          seq: 2,
          authorKind: 'AGENT',
          authorSessionId: 'sess-1',
          body: '已处理第一轮',
          sentUnixMs: 1_700_000_025_000,
          createdUnixMs: 1_700_000_025_000,
        },
        {
          commentId: 'cmt_new_followup',
          threadId: 'thr_sent_followup',
          seq: 3,
          authorKind: 'USER',
          authorSessionId: 'sess-1',
          body: '追问：请顺便补齐图示说明',
          sentUnixMs: 0,
          createdUnixMs: 1_700_000_030_000,
        },
      ],
    });
    expect(hasUnsentUserEntries(sentThreadWithFollowUp)).toBe(true);

    // 验证 UnifiedCommentThreadPopover 展示「有待发追问」徽标
    const popHarness = mountHookHarness(hookBridge, UnifiedCommentThreadPopover, {
      open: true,
      onOpenChange: vi.fn(),
      targetKind: 'ARTIFACT',
      targetId: 'art_01JXYZABCDEF1234567890ABCD',
      sessionId: 'sess-1',
      anchor: { artifactId: 'art_01JXYZABCDEF1234567890ABCD', version: 2, path: 'document.md' },
      threads: [sentThreadWithFollowUp],
    });
    try {
      expect(collectText(popHarness.getTree())).toContain('有待发追问');
    } finally {
      popHarness.unmount();
    }

    const artifact = makeArtifact();
    const docAndImageFiles: ArtifactVersionFileDto[] = [
      {
        path: 'document.md',
        blobSha256: 'sha-doc-v2',
        sizeBytes: 36,
        mimeType: 'text/markdown; charset=utf-8',
      },
      {
        path: 'images/a.png',
        blobSha256: 'sha-img-a',
        sizeBytes: pngBytes.byteLength,
        mimeType: 'image/png',
      },
    ];

    const viewerHarness = mountHookHarness(hookBridge, DocumentArtifactViewer, {
      artifact,
      version: 2,
      versionMeta: null,
      files: docAndImageFiles,
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      threads: [foreignUnsentThread, sentThreadWithFollowUp],
    });

    try {
      await flushMicrotasks();
      viewerHarness.rerender();

      const tree = viewerHarness.getTree();
      // 1. 跨会话草稿被过滤，已发线程的待发追问进入 PendingReview（仅汇总未发追问正文）
      const pendingDock = findElement(tree, (el) => el.type === PendingReview)!;
      expect(pendingDock).not.toBeNull();
      const dockItems = pendingDock.props.comments as PendingReviewComment[];
      expect(dockItems).toHaveLength(1);
      expect(dockItems[0]?.threadId).toBe('thr_sent_followup');
      expect(dockItems[0]?.comment).toBe('追问：请顺便补齐图示说明');
      expect(dockItems[0]?.comment).not.toContain('第一轮已发评论');

      // 2. 验证 DocumentArtifactViewer 注入了 ArtifactImageResolverContext 并能解析随包 images/a.png
      const providerEl = findElement(
        tree,
        (el) => el.type === ArtifactImageResolverContext.Provider,
      )!;
      expect(providerEl).not.toBeNull();
      const resolverCtx = providerEl.props.value as {
        resolveArtifactImage: (src: string) => Promise<{ bytes: Uint8Array; mimeType: string } | null>;
        blockRemoteImages: boolean;
      };
      expect(resolverCtx.blockRemoteImages).toBe(true);

      const resolved = await resolverCtx.resolveArtifactImage('./images/a.png');
      expect(resolved).not.toBeNull();
      expect(resolved?.mimeType).toBe('image/png');
      expect(Array.from(resolved?.bytes ?? [])).toEqual(Array.from(pngBytes));

      // 3. 验证 SafeMarkdownImage 使用该 Context 渲染 blob URL、卸载时 revoke，并拦截外链 https:// 图片
      const origCreateObjectURL = URL.createObjectURL;
      const origRevokeObjectURL = URL.revokeObjectURL;
      const createdUrls: string[] = [];
      const revokedUrls: string[] = [];
      URL.createObjectURL = vi.fn(() => {
        const u = `blob:artifact-img-${createdUrls.length + 1}`;
        createdUrls.push(u);
        return u;
      });
      URL.revokeObjectURL = vi.fn((u: string) => {
        revokedUrls.push(u);
      });

      const ctxInternal = ArtifactImageResolverContext as unknown as {
        _currentValue: unknown;
      };
      const prevCtxValue = ctxInternal._currentValue;
      ctxInternal._currentValue = resolverCtx;

      try {
        const imgHarness = mountHookHarness(
          hookBridge,
          SafeMarkdownImage as unknown as React.FC<Record<string, unknown>>,
          {
            src: './images/a.png',
            alt: '示意图',
            imagePolicy: 'workspace-and-guarded-remote',
          },
        );
        await flushMicrotasks(8);
        imgHarness.rerender();

        const imgTree = imgHarness.getTree();
        expect(createdUrls).toEqual(['blob:artifact-img-1']);
        expect(findElement(imgTree, (el) => el.props.resolvedSrc === 'blob:artifact-img-1')).not.toBeNull();
        imgHarness.unmount();
        expect(revokedUrls).toEqual(['blob:artifact-img-1']);

        // 外链 https:// 图片即使全局 webPreviewEnabled=true 也必须被拦截
        useUiStore.setState({ webPreviewEnabled: true });
        const remoteHarness = mountHookHarness(
          hookBridge,
          SafeMarkdownImage as unknown as React.FC<Record<string, unknown>>,
          {
            src: 'https://evil.example.com/tracker.png',
            alt: '追踪图',
            imagePolicy: 'workspace-and-guarded-remote',
          },
        );
        expect(
          findElement(
            remoteHarness.getTree(),
            (el) => el.props['data-slot'] === 'markdown-artifact-remote-image-blocked',
          ),
        ).not.toBeNull();
        remoteHarness.unmount();
      } finally {
        ctxInternal._currentValue = prevCtxValue;
        URL.createObjectURL = origCreateObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL;
      }
    } finally {
      viewerHarness.unmount();
    }
  });

  it('WebArtifactViewer 收到沙箱 verdor-artifact:blocked 时持久化至 artifact.store，FilePreviewSheet 无工作区批注时也挂载产物 PendingReview，updatePendingReviewComment 异步删旧重建不回退', async () => {
    setSimulatedRuntimeOverride('web');
    const deleteUnsentComment = vi.fn().mockResolvedValue({ deleted: true, threadDeleted: true });
    const createCommentThread = vi.fn().mockResolvedValue(
      makeThread({
        threadId: 'thr_recreated_2',
        targetKind: 'WORKSPACE_FILE',
        targetId: 'repo:r1:docs/guide.md',
        creatorSessionId: 'sess-1',
        entries: [
          {
            commentId: 'cmt_recreated_2',
            threadId: 'thr_recreated_2',
            seq: 1,
            authorKind: 'USER',
            authorSessionId: 'sess-1',
            body: '修订后的持久草稿正文',
            sentUnixMs: 0,
            createdUnixMs: 1_700_000_050_000,
          },
        ],
      }),
    );
    const artifactApi = createMockArtifactApi({
      deleteUnsentComment,
      createCommentThread,
    });
    connectArtifactsV1(artifactApi);
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-1' }));

    // 1. WebArtifactViewer 收到 verdor-artifact:blocked 持久化写入 useArtifactStore.blockedRequestsByOrigin
    const webArt = makeArtifact({
      artifactId: 'art_web_persist_blk',
      typeName: 'web',
      headVersion: 1,
      seenVersion: 1,
    });
    const webHarness = mountHookHarness(hookBridge, WebArtifactViewer, {
      artifact: webArt,
      version: 1,
      versionMeta: null,
      files: [{ path: 'index.html', blobSha256: 'sha-web-html', sizeBytes: 12, mimeType: 'text/html' }],
      isHistoricalVersion: false,
      sessionId: 'sess-1',
      threads: [],
    });
    try {
      const iframe = findElement(
        webHarness.getTree(),
        (el) => el.props['data-slot'] === 'web-artifact-iframe',
      )!;
      let sandboxPort: MessagePort | null = null;
      const iframeRefObj = iframe.props.ref as { current: unknown };
      iframeRefObj.current = {
        contentWindow: {
          postMessage: (_data: unknown, _origin: string, transfer?: unknown[]) => {
            sandboxPort = (transfer?.[0] as MessagePort) ?? null;
          },
        },
      };
      (iframe.props.onLoad as () => void)();
      expect(sandboxPort).not.toBeNull();
      sandboxPort!.start?.();
      sandboxPort!.postMessage({
        type: 'verdor-artifact:blocked',
        url: 'https://evil.example.com/api',
        method: 'POST',
        reason: 'non_readonly_method',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const reports = Object.values(useArtifactStore.getState().blockedRequestsByOrigin);
      expect(reports).toHaveLength(1);
      expect(reports[0]?.blockedCount).toBe(1);
      expect(reports[0]?.artifactId).toBe('art_web_persist_blk');
      sandboxPort!.close();
    } finally {
      webHarness.unmount();
    }

    // 2. FilePreviewSheet 在无工作区批注但存在当前会话未发产物批注时仍挂载 PendingReview
    useArtifactStore.setState({
      unsentCommentsBySession: {
        'sess-1': [makeThread({ threadId: 'thr_art_dock_1', creatorSessionId: 'sess-1' })],
      },
    });
    useWorkspaceStore.setState({
      pendingReviewComments: [],
      filePreviewCache: {
        [workspaceCacheKey('/repo/demo', 'README.md')]: {
          path: 'README.md',
          textContent: '# Demo',
          totalBytes: 6,
          truncated: false,
          isBinary: false,
          detectedMime: 'text/markdown',
          sha256: 'sha-readme',
          fetchedUnixMs: Date.now(),
          loadedFromStart: true,
        },
      },
    });
    const sheetHarness = mountHookHarness(hookBridge, FilePreviewSheet, {
      root: '/repo/demo',
      path: 'README.md',
      paneIdx: 0,
      mode: 'render',
      hasDiff: false,
      staged: false,
      onQuote: vi.fn(),
    });
    try {
      expect(findElement(sheetHarness.getTree(), (el) => el.type === PendingReview)).not.toBeNull();
    } finally {
      sheetHarness.unmount();
    }

    // 3. workspace.store.updatePendingReviewComment 对携带 threadId + commentId 的持久化草稿删旧重建
    useWorkspaceStore.setState({
      pendingReviewComments: [
        {
          id: 'rev-persisted-edit',
          sessionId: 'sess-1',
          workspaceRoot: '/repo/demo',
          filePath: 'docs/guide.md',
          anchorKind: 'paragraph',
          startBlock: 2,
          endBlock: 2,
          startLine: 5,
          endLine: 6,
          comment: '旧的草稿正文',
          threadId: 'thr_old_1',
          commentId: 'cmt_old_1',
          targetKind: 'WORKSPACE_FILE',
          targetId: 'repo:r1:docs/guide.md',
        },
      ],
    });
    expect(
      useWorkspaceStore.getState().updatePendingReviewComment('rev-persisted-edit', '修订后的持久草稿正文'),
    ).toBe(true);
    await flushMicrotasks(8);
    expect(deleteUnsentComment).toHaveBeenCalledWith({ commentId: 'cmt_old_1' });
    expect(createCommentThread).toHaveBeenCalledWith(
      expect.objectContaining({
        targetKind: 'WORKSPACE_FILE',
        targetId: 'repo:r1:docs/guide.md',
        creatorSessionId: 'sess-1',
        body: '修订后的持久草稿正文',
      }),
    );
    const updatedItem = useWorkspaceStore.getState().pendingReviewComments[0]!;
    expect(updatedItem.threadId).toBe('thr_recreated_2');
    expect(updatedItem.commentId).toBe('cmt_recreated_2');
    expect(updatedItem.comment).toBe('修订后的持久草稿正文');
  });
});
