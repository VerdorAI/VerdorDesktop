/**
 * 全局「产物」画布（`/nodes/$nodeId/artifacts`）路由校验、侧栏导航与画布降级/展示回归测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactSummaryDto } from '@shared/types/artifact';
import { isRightSideRouteVisible } from '@/app/layout/WorkbenchShell';
import { validateArtifactsSearch } from '@/app/routes';
import { ArtifactsCanvas, ArtifactsSidebarPanel } from '@/features/artifacts';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const mockNavigate = vi.hoisted(() => vi.fn());
const mockLocation = vi.hoisted(() => ({
  pathname: '/nodes/demo/artifacts',
  search: {} as Record<string, unknown>,
}));

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => mockNavigate,
  useLocation: () => mockLocation,
  useRouter: () => ({ navigate: mockNavigate, state: { location: mockLocation } }),
}));

vi.mock('@/stores/connection.store', async (original) => {
  const actual = await original<typeof import('@/stores/connection.store')>();
  const { useConnectionStore: store } = actual;
  return {
    ...actual,
    useConnectionStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/artifact.store', async (original) => {
  const { useArtifactStore: store } = await original<typeof import('@/stores/artifact.store')>();
  return {
    ...await original<typeof import('@/stores/artifact.store')>(),
    useArtifactStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/session.store', async (original) => {
  const { useSessionStore: store } = await original<typeof import('@/stores/session.store')>();
  return {
    ...await original<typeof import('@/stores/session.store')>(),
    useSessionStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

function makeSummary(overrides: Partial<ArtifactSummaryDto> = {}): ArtifactSummaryDto {
  return {
    artifactId: 'art_doc_01',
    daemonId: 'daemon-local',
    projectId: 'proj-1',
    creatorSessionId: 'sess-origin',
    latestSessionId: 'sess-origin',
    title: '系统架构设计书',
    typeName: 'document',
    providerPluginId: '',
    headVersion: 3,
    seenVersion: 2,
    linkedMountId: '',
    linkedRelativePath: '',
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_010_000,
    deletedUnixMs: 0,
    openCommentCount: 1,
    unsentCommentCount: 0,
    activeHold: null,
    ...overrides,
  };
}

function setConnectedWithArtifacts(enabled: boolean) {
  useConnectionStore.setState({
    activeNodeId: 'demo',
    connection: {
      ...useConnectionStore.getState().connection,
      status: 'connected',
      handshake: {
        daemonId: 'daemon-local',
        daemonEpoch: 'ep-1',
        daemonVersion: '0.2.3',
        protocolVersion: 1,
        ephemeral: false,
        capabilities: enabled ? ['artifacts.v1'] : [],
      } as never,
    },
  });
}

afterEach(() => {
  mockNavigate.mockReset();
  mockLocation.pathname = '/nodes/demo/artifacts';
  mockLocation.search = {};
  useArtifactStore.setState(useArtifactStore.getInitialState(), true);
  useConnectionStore.setState(useConnectionStore.getInitialState(), true);
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
});

describe('全局产物路由与双栏工作台', () => {
  it('validateArtifactsSearch 严格校验白名单字段与版本号正整数', () => {
    expect(
      validateArtifactsSearch({
        artifact: ' art_abc123 ',
        version: '4',
        view: 'diff',
        type: 'web',
      }),
    ).toEqual({
      artifact: 'art_abc123',
      version: 4,
      view: 'diff',
      type: 'web',
    });

    expect(
      validateArtifactsSearch({
        artifact: '   ',
        version: -2,
        view: 'invalid',
        type: 'x'.repeat(200),
      }),
    ).toEqual({});
  });

  it('独立 /artifacts 路由隐藏右侧协作面板', () => {
    expect(isRightSideRouteVisible('/nodes/demo/artifacts', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/demo/sessions/s-1', false)).toBe(true);
  });

  it('旧版后台不支持 artifacts.v1 时展示柔和升级提示而不报错', () => {
    setConnectedWithArtifacts(false);
    const canvasHtml = renderToStaticMarkup(<ArtifactsCanvas />);
    expect(canvasHtml).toContain('data-slot="artifacts-canvas-unsupported"');
    expect(canvasHtml).toContain('当前服务版本暂不支持产物功能');

    const sidebarHtml = renderToStaticMarkup(<ArtifactsSidebarPanel integrated />);
    expect(sidebarHtml).toContain('当前服务版本暂不支持产物功能');
  });

  it('已支持 artifacts.v1 时左侧栏分组展示未读与全部产物，右侧画布渲染详情与来源对话直达入口', () => {
    setConnectedWithArtifacts(true);
    const doc = makeSummary();
    const web = makeSummary({
      artifactId: 'art_web_02',
      title: '交互原型演示页',
      typeName: 'web',
      headVersion: 1,
      seenVersion: 1,
      openCommentCount: 0,
    });
    useSessionStore.setState({
      sessions: [
        {
          sessionId: 'sess-origin',
          title: '梳理产物子系统方案',
          workspaceRoot: '/tmp/demo',
          effectiveCwd: '/tmp/demo',
          harnessKind: 'bamboo',
          model: 'demo-model',
          status: 'idle',
          createdUnixMs: 1_700_000_000_000,
          updatedUnixMs: 1_700_000_010_000,
        } as never,
      ],
    });
    useArtifactStore.setState({
      artifacts: [doc, web],
      artifactsById: { [doc.artifactId]: doc, [web.artifactId]: web },
      selectedArtifactId: doc.artifactId,
    });

    const sidebarHtml = renderToStaticMarkup(<ArtifactsSidebarPanel integrated />);
    expect(sidebarHtml).toContain('data-slot="artifacts-sidebar-panel"');
    expect(sidebarHtml).toContain('有新版本');
    expect(sidebarHtml).toContain('系统架构设计书');
    expect(sidebarHtml).toContain('交互原型演示页');
    expect(sidebarHtml).toContain('data-slot="artifacts-sidebar-unread-dot"');

    const canvasHtml = renderToStaticMarkup(<ArtifactsCanvas />);
    expect(canvasHtml).toContain('data-slot="artifacts-canvas"');
    expect(canvasHtml).toContain('data-slot="artifacts-detail-header"');
    expect(canvasHtml).toContain('系统架构设计书');
    expect(canvasHtml).toContain('data-slot="artifacts-open-source-session-btn"');
    expect(canvasHtml).toContain('梳理产物子系统方案');
    expect(canvasHtml).toContain('共 2 项');
    expect(canvasHtml).toContain('1 项未读更新');
  });

  it('当 URL 携带 ?view=trash 时在主画布呈现回收站视图', () => {
    setConnectedWithArtifacts(true);
    mockLocation.search = { view: 'trash' };

    const canvasHtml = renderToStaticMarkup(<ArtifactsCanvas />);
    expect(canvasHtml).toContain('data-slot="artifacts-canvas-trash"');
  });
});
