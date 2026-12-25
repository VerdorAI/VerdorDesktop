// @vitest-environment node
/**
 * `plan/0079` Stage 2B 专项回归测试（<= 400 行）：
 * 1. 98 Reason 权威集合与 zh-CN / en-US `errors.json` 键/占位符 100% 对齐；
 * 2. `ProjectLibraryModals` 自环目录 `fieldErrors.origin_root_path` 标红、双语切换与 `PROJECT_REPO_IN_USE` 展示；
 * 3. `PluginPaneContent` 命中 `PLUGIN_SECRET_REQUIRED` 恢复按钮联动与 `WORKTREE_DIRTY` 精确识别；
 * 4. 流式/通知/插件响应客户端按当前 locale 本地渲染与老版本兜底。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
    useDeferredValue: (<T,>(val: T) => val) as typeof actual.useDeferredValue,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', () => ({ useRouter: () => null }));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-slot': 'mock-dialog' }, children) : null,
  DialogContent: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) => React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) => React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
}));

import {
  ERROR_REASONS,
  normalizePluginInfo,
  normalizePreviewLinkResponse,
  type ErrorWithStructuredInfo,
  type NoticeFrame__Output,
  type RegisteredRepo__Output,
  type SessionServerFrame__Output,
} from '@shared/types/index';
import zhErrors from '@shared/i18n/locales/zh-CN/errors.json';
import enErrors from '@shared/i18n/locales/en-US/errors.json';
import { applySessionFrames, createEmptySessionViewState } from '@/entities/timeline/index';
import { TimelineErrorCard } from '@/features/chat-timeline/TimelineErrorCard';
import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { buildPluginViewCacheKey } from '@/features/plugins/sdui/viewCache';
import { isWorktreeDirtyError } from '@/features/project-library/ProjectMountCapsule';
import { AddProjectDialog, RemoveProjectDialog } from '@/features/projects/ProjectLibraryModals';
import { changeRendererLanguage } from '@/i18n';
import { presentError, presentStructuredError, resolveSystemNoticeMessage } from '@/lib/presentError';
import { normalizeNoticeFrame, normalizeSessionServerFrame } from '@/platform/web/streams';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import { upsertBootstrapStep } from '@/stores/session/bootstrap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const extractPlaceholders = (tpl: string) =>
  Array.from(new Set(Array.from(tpl.matchAll(/\{\{(\w+)\}\}/g), (m) => m[1]))).sort();

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

afterEach(async () => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  useUiStore.setState({ toasts: [] });
  usePluginStore.getState().reset();
  await changeRendererLanguage('zh-CN', 'zh-CN');
});

describe('Stage 2B · Reason 对账、表单 fieldErrors 标红、恢复按钮与流/通知/插件本地渲染', () => {
  it('ERROR_REASONS 与 zh-CN / en-US errors.json 严格保持全量键与占位符 100% 对齐', async () => {
    const reasonKeys = Object.keys(ERROR_REASONS).sort();
    expect(reasonKeys.length).toBeGreaterThanOrEqual(113);
    expect(Object.keys(zhErrors.reasons).sort()).toEqual(reasonKeys);
    expect(Object.keys(enErrors.reasons).sort()).toEqual(reasonKeys);

    const sampleMeta = {
      workspace_name: 'Core', mount_alias: 'VerdorDesktop', relative_path: 'nested/repo',
      target_name: 'VerdorDesktop', runtime_dir_name: '.verdor', repo_name: 'VerdorDesktop',
      project_count: '3', branch: 'feat/i18n', plugin_name: 'GitHub', skipped_count: '2', limit: '50',
    };
    for (const key of reasonKeys) {
      const zhTpl = zhErrors.reasons[key as keyof typeof zhErrors.reasons];
      const enTpl = enErrors.reasons[key as keyof typeof enErrors.reasons];
      expect(extractPlaceholders(enTpl)).toEqual(extractPlaceholders(zhTpl));

      await changeRendererLanguage('zh-CN', 'zh-CN');
      const zhMsg = presentStructuredError({ errorReason: key, errorMetadata: sampleMeta }).message;
      expect(zhMsg.length).toBeGreaterThan(0);
      expect(zhMsg).not.toMatch(/\{\{.*?\}\}/);

      await changeRendererLanguage('en-US', 'en-US');
      const enMsg = presentStructuredError({ errorReason: key, errorMetadata: sampleMeta }).message;
      expect(enMsg.length).toBeGreaterThan(0);
      expect(enMsg).not.toMatch(/\{\{.*?\}\}/);
    }
  });

  it('ProjectLibraryModals 登记自环目录时 origin_root_path 就地标红、展示真实原因并随中/英双语热切', async () => {
    const recursiveErr = Object.assign(new Error('[gRPC INVALID_ARGUMENT] recursive root'), {
      grpcCode: 3,
      errorReason: ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT,
      errorDomain: 'verdor.core.v1',
      errorMetadata: { target_name: 'VerdorDesktop', runtime_dir_name: '.verdor' },
      fieldViolations: [{ field: 'origin_root_path', description: '目录包含当前运行数据目录' }],
    }) as ErrorWithStructuredInfo;

    useConnectionStore.setState({ refreshConfigSummary: vi.fn().mockResolvedValue(null) as never });
    useProjectStore.setState({ registerRepo: vi.fn().mockRejectedValue(recursiveErr) as never });

    const harness = mountHookHarness(hookBridge, AddProjectDialog, {
      open: true, onOpenChange: vi.fn(), existingTags: [], workspaces: [],
    });

    const pathInput = findElement(harness.getTree(), (el) => el.props.id === 'verdor-add-repo-path');
    (pathInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '/Users/dev/VerdorDesktop' },
    });
    harness.rerender();

    const form = findElement(harness.getTree(), (el) => el.type === 'form');
    await (form!.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: () => {},
    });
    await flushMicrotasks();
    harness.rerender();

    const markedInput = findElement(harness.getTree(), (el) => el.props.id === 'verdor-add-repo-path');
    expect(markedInput?.props['aria-invalid']).toBe(true);
    expect(markedInput?.props['data-field-error']).toBe('origin_root_path');
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'field-error-origin_root_path')).not.toBeNull();

    const zhHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(zhHtml).toContain('无法登记「VerdorDesktop」');
    expect(zhHtml).toContain('递归循环');
    expect(zhHtml).toContain('目录包含当前运行数据目录');

    await changeRendererLanguage('en-US', 'en-US');
    harness.rerender();
    const enHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(enHtml).toContain('Cannot register &quot;VerdorDesktop&quot;');
    expect(enHtml).toContain('recursive loop');
    harness.unmount();
  });

  it('RemoveProjectDialog 遇到 PROJECT_REPO_IN_USE 时展示活跃占用数量与指引，WORKTREE_DIRTY 精确识别', async () => {
    const inUseErr = Object.assign(new Error('[gRPC FAILED_PRECONDITION] repo in use'), {
      grpcCode: 9,
      errorReason: ERROR_REASONS.PROJECT_REPO_IN_USE,
      errorMetadata: { repo_name: 'VerdorDesktop', project_count: '3' },
    });
    useProjectStore.setState({ unregisterRepo: vi.fn().mockRejectedValue(inUseErr) as never });

    const repo = {
      repoId: 'repo-1', displayName: 'VerdorDesktop',
      originRootPath: '/Users/dev/VerdorDesktop', revision: '1', tags: [],
    } as unknown as RegisteredRepo__Output;

    const harness = mountHookHarness(hookBridge, RemoveProjectDialog, {
      repo, affectedWorkspaces: [], onOpenChange: vi.fn(),
    });
    const confirmBtn = findElement(
      harness.getTree(),
      (el) => el.props.variant === 'destructive' && typeof el.props.onClick === 'function',
    );
    await (confirmBtn!.props.onClick as () => Promise<void>)();
    await flushMicrotasks();
    harness.rerender();

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('data-slot="project-repo-in-use-hint"');
    expect(html).toContain('3');
    expect(html).toContain('VerdorDesktop');
    harness.unmount();

    const dirtyErr = Object.assign(new Error('[gRPC FAILED_PRECONDITION] dirty'), {
      grpcCode: 9,
      errorReason: ERROR_REASONS.WORKTREE_DIRTY,
      errorMetadata: { mount_alias: 'VerdorDesktop' },
    });
    expect(isWorktreeDirtyError(dirtyErr)).toBe(true);
    expect(presentError(dirtyErr).message).toContain('强制切换');
  });

  it('PluginPaneContent 命中 PLUGIN_SECRET_REQUIRED 渲染本地化文案与配置令牌按钮并触发详情跳转', async () => {
    const onOpenPluginDetail = vi.fn();
    const plugin = normalizePluginInfo({
      pluginId: 'github-issues', displayName: 'GitHub', version: '1.0.0', description: 'GitHub',
      runtimeKind: 'PLUGIN_RUNTIME_KIND_BUILTIN', source: 'PLUGIN_SOURCE_BUILTIN', workspaceRoot: '',
      trusted: true, enabled: true, state: 'PLUGIN_STATE_READY', lastError: '', manifestHash: 'abc',
      permissions: ['secret:github_token'], grantedPermissions: ['secret:github_token'],
      abilitiesProvides: ['ui.sdui@v1'], abilitiesUses: [],
    });
    const viewKey = buildPluginViewCacheKey('github-issues', 'main', 'compact');
    usePluginStore.setState({
      plugins: [plugin],
      views: {
        [viewKey]: {
          key: viewKey, pluginId: 'github-issues', viewId: 'main', slot: 'compact',
          layoutHash: 'h1', dataRev: 1, state: {}, updatedAt: Date.now(),
          document: {
            viewId: 'main', title: 'GitHub', subtitle: '',
            layoutHash: 'h1', dataRev: 1, stateJson: '{}',
            root: { id: 'root', kind: 'stack', children: [] },
            footerActions: [],
          },
        },
      },
      loadPluginView: vi.fn().mockResolvedValue(null) as never,
      invokePluginAction: vi.fn().mockResolvedValue({
        ok: false, resultJson: '', errorMessage: 'Legacy fallback message',
        errorReason: ERROR_REASONS.PLUGIN_SECRET_REQUIRED, errorMetadata: { plugin_name: 'GitHub' },
        patches: [], updatedDocument: null, composeQuote: '', openSheet: false, closeSheet: false, focusItemId: '',
      }) as never,
    });

    const harness = mountHookHarness(hookBridge, PluginPaneContent, {
      pluginId: 'github-issues', slot: 'compact', onOpenPluginDetail,
    });
    const sdui = findElement(harness.getTree(), (el) => typeof el.props.onAction === 'function');
    (sdui!.props.onAction as (act: Record<string, string>) => void)({
      actionKind: 'call_plugin_action', actionId: 'sync_issues', payloadJson: '{}',
    });
    await flushMicrotasks();
    harness.rerender();

    const zhHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(zhHtml).toContain('「GitHub」插件详情中配置访问令牌');
    expect(zhHtml).toContain('前往配置令牌');

    const configBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-secret-config-btn',
    );
    (configBtn!.props.onClick as () => void)();
    expect(onOpenPluginDetail).toHaveBeenCalledWith('github-issues');

    await changeRendererLanguage('en-US', 'en-US');
    harness.rerender();
    const enHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(enHtml).toContain('Configure an access token in &quot;GitHub&quot; settings');
    expect(enHtml).toContain('Configure access token');
    harness.unmount();
  });

  it('TurnSettled / SystemNotice / DaemonStatus / Bootstrap / Compaction / PreviewLink 按语种渲染并兼容老版本兜底', async () => {
    const settledFrame = normalizeSessionServerFrame({
      session_id: 's1', seq: '5', turn_id: 't1', timestamp_unix_ms: '1700000000000',
      turn_settled: {
        status: 'TURN_STATUS_FAILED', error_message: 'old daemon auth error',
        error_reason: ERROR_REASONS.SESSION_AUTH_REQUIRED, error_metadata: {}, undo_count: 0,
      },
    });
    const nextView = applySessionFrames(
      {
        ...createEmptySessionViewState(),
        activeTurn: { turnId: 't1', status: 'running', items: [], startedUnixMs: 1700000000000 },
      },
      [settledFrame],
    );
    expect(nextView.committedTurns[0]?.errorReason).toBe('SESSION_AUTH_REQUIRED');
    expect(nextView.lastErrorReason).toBe('SESSION_AUTH_REQUIRED');

    const zhCard = renderToStaticMarkup(
      React.createElement(TimelineErrorCard, {
        title: '失败',
        errorMessage: nextView.committedTurns[0]?.errorMessage,
        errorReason: nextView.committedTurns[0]?.errorReason,
        errorMetadata: nextView.committedTurns[0]?.errorMetadata,
      }),
    );
    expect(zhCard).toContain('当前执行引擎需要先完成账号登录后才能继续对话');

    await changeRendererLanguage('en-US', 'en-US');
    const enCard = renderToStaticMarkup(
      React.createElement(TimelineErrorCard, {
        title: 'Failed',
        errorMessage: nextView.committedTurns[0]?.errorMessage,
        errorReason: nextView.committedTurns[0]?.errorReason,
        errorMetadata: nextView.committedTurns[0]?.errorMetadata,
      }),
    );
    expect(enCard).toContain('Sign in to the selected execution engine before continuing.');
    expect(presentStructuredError({ fallbackMessage: 'Legacy plain error text' }).message).toBe(
      'Legacy plain error text',
    );

    expect(
      resolveSystemNoticeMessage({
        code: ERROR_REASONS.PLUGIN_SECRET_REQUIRED,
        params: { plugin_name: 'Linear' },
        fallbackMessage: 'old chinese fallback',
      }),
    ).toBe('Configure an access token in "Linear" settings before running this action.');
    expect(resolveSystemNoticeMessage({ code: 'daemon_ready', fallbackMessage: '后台服务已就绪' })).toBe(
      'Background service is ready',
    );
    expect(resolveSystemNoticeMessage({ code: 'unknown_legacy_code', fallbackMessage: 'Legacy notice' })).toBe(
      'Legacy notice',
    );

    const daemonNotice = normalizeNoticeFrame({
      notice_id: '10', timestamp_unix_ms: '1700000000100',
      daemon_status: {
        daemon_epoch: 'e1', level: 'error', message: '旧版锁冲突中文文案',
        error_reason: ERROR_REASONS.CONFIG_DAEMON_LOCKED, error_metadata: {},
      },
    }) as NoticeFrame__Output;
    useSessionStore.getState().handleNotice(daemonNotice);
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe(
      'Another background service instance is already running and holds the host lock.',
    );

    const steps = upsertBootstrapStep([], {
      phase: 'acp_handshake', status: 'BOOTSTRAP_STEP_STATUS_FAILED', target: 'Antigravity',
      detail: '', durationMs: '120', errorMessage: 'old msg',
      errorReason: ERROR_REASONS.SESSION_AUTH_REQUIRED, errorMetadata: {},
    });
    expect(steps[0]?.errorReason).toBe('SESSION_AUTH_REQUIRED');

    const compactionFrame = normalizeSessionServerFrame({
      session_id: 's1', seq: '6', turn_id: 't1', timestamp_unix_ms: '1700000000200',
      compaction_updated: {
        compaction_id: 'c1', status: 'failed', summary: '',
        error_message: 'legacy compact err', error_reason: ERROR_REASONS.DEADLINE_EXCEEDED, error_metadata: {},
      },
    }) as SessionServerFrame__Output;
    const afterCompaction = applySessionFrames(nextView, [compactionFrame]);
    const compItem = afterCompaction.items.find((i) => i.id === 'compaction-err-6');
    expect(compItem?.kind === 'system' ? compItem.noticeCode : '').toBe('DEADLINE_EXCEEDED');

    const previewRes = normalizePreviewLinkResponse({
      ok: false, source: 'PREVIEW_LINK_SOURCE_PLUGIN', pluginId: 'github-issues', card: null,
      failureReason: 'old failure', errorReason: ERROR_REASONS.PLUGIN_SECRET_REQUIRED,
      errorMetadata: { plugin_name: 'GitHub' },
    });
    expect(previewRes.errorReason).toBe('PLUGIN_SECRET_REQUIRED');
    expect(
      presentStructuredError({
        errorReason: previewRes.errorReason,
        errorMetadata: previewRes.errorMetadata,
        fallbackMessage: previewRes.failureReason,
      }).message,
    ).toBe('Configure an access token in "GitHub" settings before running this action.');
  });
});
