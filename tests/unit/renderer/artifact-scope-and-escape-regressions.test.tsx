import { EventEmitter } from 'node:events';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useSyncExternalStore') {
        return [
          name,
          (...args: unknown[]) =>
            hookBridge.current
              ? (args[1] as () => unknown)()
              : Reflect.apply(original as (...a: unknown[]) => unknown, null, args),
        ];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [
        name,
        (...args: unknown[]) =>
          Reflect.apply(hookBridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
      ];
    }),
  );
  return { ...hooks, default: hooks };
});

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => null,
}));

import { normalizePendingApproval } from '@shared/types/index';
import type { ArtifactSummaryDto } from '@shared/types/artifact';
import {
  openMediaLightbox,
  useMediaLightboxStore,
} from '@/components/common/mediaLightbox.store';
import { QuickLookPreviewBubble } from '@/components/common/QuickLookPreviewBubble';
import { ApprovalDock } from '@/features/approval/ApprovalDock';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { TimelineMediaStack } from '@/features/chat-timeline/TimelineMediaStack';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import { RightArtifactsPane } from '@/features/right-side/artifacts/RightArtifactsPane';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { shouldIncludeInActiveList, useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { createDefaultPane, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

function makeArtifact(overrides: Partial<ArtifactSummaryDto> = {}): ArtifactSummaryDto {
  return {
    artifactId: 'art_01JTESTARTIFACT0000000001',
    daemonId: 'daemon-local',
    projectId: 'proj-1',
    creatorSessionId: 'sess-1',
    latestSessionId: 'sess-1',
    title: '系统架构规范',
    typeName: 'document',
    providerPluginId: '',
    headVersion: 2,
    seenVersion: 1,
    linkedMountId: '',
    linkedRelativePath: '',
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_120_000,
    deletedUnixMs: 0,
    openCommentCount: 0,
    unsentCommentCount: 0,
    activeHold: null,
    ...overrides,
  };
}

beforeEach(() => {
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useArtifactStore.getState().reset();
  useConnectionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useMediaLightboxStore.getState().close();
  useUiStore.setState({
    hoverCardOpenCount: 0,
    hoverCardOpen: false,
    popoverOpenCount: 0,
    modalOpenCount: 0,
    commandPaletteOpen: false,
    diagnosticsModalOpen: false,
    settingsModalOpen: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DSK-01 · Escape 悬浮预览防误拒审批/误退子代理与 TimelineMediaStack 工作区路径', () => {
  it('[DSK-01] QuickLook / HoverCard / Popover 打开时按 Escape 不误拒审批也不退出子代理视图，且附件透传 workspaceRoot', () => {
    const winEmitter = new EventEmitter();
    const listeners: Array<{ fn: (e: unknown) => void; capture: boolean }> = [];
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: (type: string, fn: (e: unknown) => void, opts?: boolean | AddEventListenerOptions) => {
        if (type === 'keydown') {
          listeners.push({ fn, capture: typeof opts === 'boolean' ? opts : Boolean(opts?.capture) });
        } else {
          winEmitter.on(type, fn);
        }
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        const idx = listeners.findIndex((item) => item.fn === fn);
        if (idx >= 0) listeners.splice(idx, 1);
        winEmitter.off(type, fn);
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });

    const onResolve = vi.fn();
    const onBack = vi.fn();
    const onCloseQuickLook = vi.fn();
    const approval = normalizePendingApproval({
      approvalId: 'ap-1',
      sessionId: 'sess-1',
      toolCallId: 'tc-1',
      toolName: 'bash',
      inputJson: '{"cmd":"ls"}',
    });

    const approvalHarness = mountHookHarness(hookBridge, ApprovalDock, {
      approvals: [approval],
      onResolve,
    });
    const subagentHarness = mountHookHarness(hookBridge, SubagentConversationView, {
      subagentId: 'sub-1',
      onBack,
    });
    const quickLookHarness = mountHookHarness(hookBridge, QuickLookPreviewBubble, {
      target: {
        item: { id: 'img-1', kind: 'image', name: 'preview.png', src: 'data:image/png;base64,AA==' },
        anchorElement: {} as HTMLElement,
      },
      onOpenFullscreen: vi.fn(),
      onClose: onCloseQuickLook,
    });

    const fireEscape = () => {
      const ev = {
        key: 'Escape',
        defaultPrevented: false,
        repeat: false,
        isComposing: false,
        target: { tagName: 'DIV', isContentEditable: false, closest: () => null },
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      };
      for (const l of [...listeners].filter((x) => x.capture)) l.fn(ev);
      for (const l of [...listeners].filter((x) => !x.capture)) l.fn(ev);
    };

    fireEscape();
    expect(onCloseQuickLook).toHaveBeenCalledTimes(1);
    expect(onResolve).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    quickLookHarness.unmount();
    useUiStore.setState({ hoverCardOpenCount: 0, popoverOpenCount: 1 });
    fireEscape();
    expect(onResolve).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    approvalHarness.unmount();
    subagentHarness.unmount();

    useWorkspaceStore.setState({ workspaceRoot: '/workspace/verdor-desktop' });
    const mediaHarness = mountHookHarness(hookBridge, TimelineMediaStack, {
      attachments: [
        {
          name: 'diagram.png',
          mimeType: 'image/png',
          kind: 'ATTACHMENT_KIND_IMAGE',
          sizeBytes: 2048,
          localPath: 'docs/diagram.png',
        },
      ],
    });
    const cardBtn = findElement(
      mediaHarness.getTree(),
      (el) => el.props?.['data-slot'] === 'user-message-attachment',
    );
    (cardBtn!.props.onClick as () => void)();
    const lightboxItem = useMediaLightboxStore.getState().items[0];
    expect(lightboxItem && 'workspaceRoot' in lightboxItem ? lightboxItem.workspaceRoot : '').toBe(
      '/workspace/verdor-desktop',
    );
    openMediaLightbox([], 0);
    useMediaLightboxStore.getState().close();
    mediaHarness.unmount();
  });
});

describe('DSK-04 / BUG 0186 · 对话内产物面板严格单会话隔离与去除裸 art_<ULID> 副顶栏', () => {
  it('[DSK-04 & BUG 0186] 顶栏不泄漏裸 art_<ULID>，新对话草稿零全量拉取且不回退全局选中产物，慢回包代次防串写', async () => {
    const headerPane = {
      ...createDefaultPane(['artifacts'], 'artifacts'),
      sheetOpen: true,
      selectedItemPath: 'art_01JRAWULIDSHOULDNOTSHOW',
    };
    const headerHtml = renderToStaticMarkup(
      <RightSideCardHeader
        paneIdx={0}
        pane={headerPane}
        effectiveActiveTab="artifacts"
        registeredPluginSlots={[]}
        activePluginSlot={null}
        isMobileViewport={false}
        isMobileFullscreenSheet={false}
        headerTitleRef={{ current: null }}
      />,
    );
    expect(headerHtml).not.toContain('art_01JRAWULIDSHOULDNOTSHOW');

    const crossArt = makeArtifact({
      artifactId: 'art_other_session',
      creatorSessionId: 'sess-other',
      latestSessionId: 'sess-other',
    });
    expect(
      shouldIncludeInActiveList(
        crossArt,
        { scope: 'session', sessionId: 'sess-current', projectId: '', typeName: '', query: '' },
        [crossArt],
      ),
    ).toBe(false);

    let resolveSlow!: (val: unknown) => void;
    const listArtifacts = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }))
      .mockImplementationOnce(async () => ({
        artifacts: [makeArtifact({ artifactId: 'art_sess_2', creatorSessionId: 'sess-2', latestSessionId: 'sess-2' })],
        nextCursor: '',
      }));
    const markArtifactSeen = vi.fn(async () => ({ artifactId: 'art_other_session', seenVersion: 2 }));
    setVerdorClientForTests({
      artifact: {
        listArtifacts,
        markArtifactSeen,
        listArtifactTypes: vi.fn(async () => ({ types: [] })),
        watchArtifactEvents: vi.fn(async () => ({ watching: true })),
      },
    } as never);
    useConnectionStore.setState({
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        handshake: { daemonId: 'd1', capabilities: ['artifacts.v1'] } as never,
      },
    });

    const pSlow = useArtifactStore.getState().loadArtifacts({ sessionId: 'sess-1' });
    await useArtifactStore.getState().loadArtifacts({ sessionId: 'sess-2' });
    resolveSlow({ artifacts: [crossArt], nextCursor: '' });
    await pSlow;
    expect(useArtifactStore.getState().artifacts.map((a) => a.artifactId)).toEqual(['art_sess_2']);

    listArtifacts.mockClear();
    useArtifactStore.setState({
      artifacts: [crossArt],
      artifactsById: { [crossArt.artifactId]: crossArt },
      selectedArtifactId: crossArt.artifactId,
      typesLoaded: true,
      watching: true,
    });
    useSessionStore.setState({ activeSessionId: null, activeSessionKey: null });
    const draftHarness = mountHookHarness(hookBridge, RightArtifactsPane, {
      paneIdx: 0,
      pane: { ...headerPane, selectedItemPath: crossArt.artifactId },
      inlineDetail: true,
      isMobileViewport: false,
    });
    await Promise.resolve();
    expect(listArtifacts).not.toHaveBeenCalled();
    expect(markArtifactSeen).not.toHaveBeenCalled();
    draftHarness.unmount();
  });
});
