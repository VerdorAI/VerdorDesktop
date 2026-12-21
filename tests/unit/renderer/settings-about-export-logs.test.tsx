import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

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
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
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

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-mock-dialog': 'open' }, children) : null,
  DialogContent: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
  DialogHeader: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
  DialogTitle: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('h2', rest, children as React.ReactNode),
  DialogDescription: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('p', rest, children as React.ReactNode),
}));

import type { DesktopDiagnosticsBridge, VerdorClient } from '@shared/contracts/desktop-api';
import {
  clearRendererLogBuffer,
  getRendererLogSnapshot,
  recordRendererLog,
} from '@/lib/rendererLogBuffer';
import {
  createPlatformCapabilities,
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
  UnsupportedInWebRuntimeError,
} from '@/platform';
import { WebDiagnosticsBridge } from '@/platform/web/diagnostics';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { ShortcutsAboutSection } from '@/features/settings/sections/ShortcutsAboutSection';
import { ExportLogsDialog } from '@/features/settings/components/ExportLogsDialog';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function installMockClient(diagnostics: DesktopDiagnosticsBridge): void {
  const client = {
    diagnostics,
    getDiagnostics: vi.fn(async () => ({
      daemonDir: '',
      socketPath: '',
      databasePath: '',
      databaseOk: true,
      instructionSource: 'INSTRUCTION_SOURCE_NONE',
      instructionPath: '',
      instructionError: '',
      checks: [],
    })),
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
}

afterEach(() => {
  hookBridge.current = null;
  clearRendererLogBuffer();
  resetVerdorClientForTests();
  setSimulatedRuntimeOverride(null);
  useUiStore.getState().setExportLogsModalOpen(false);
  useConnectionStore.setState({
    connection: {
      status: 'disconnected',
      mode: null,
      isLocalTransport: false,
      transportLabel: '',
      endpointAddress: '',
      clientId: 'test',
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    },
  });
});

describe('Settings About diagnostic log export UI & Web bridge', () => {
  it('renders export entry in About section and indexes search queries', () => {
    setSimulatedRuntimeOverride('electron');
    const html = renderToStaticMarkup(React.createElement(ShortcutsAboutSection));
    expect(html).toContain('data-slot="settings-export-logs-btn"');
    expect(html).toContain('data-settings-row-id="settings-row-export-logs"');
    expect(html).toContain('导出诊断日志');

    const electronHits = searchSettingsItems('导出 日志', createPlatformCapabilities('electron'));
    expect(electronHits.some((item) => item.id === 'about-export-logs')).toBe(true);
    const webHits = searchSettingsItems('zip', createPlatformCapabilities('web'));
    expect(webHits.some((item) => item.rowId === 'settings-row-export-logs')).toBe(true);
  });

  it('adapts ExportLogsDialog options cleanly between Electron and disconnected Web runtime', () => {
    installMockClient({
      exportLogs: vi.fn(async () => ({ status: 'cancelled' as const })),
      openLogsDir: vi.fn(async () => {}),
      revealLastExport: vi.fn(async () => {}),
    });

    // Electron + 本机断连态：保留「打开日志目录」与「服务运行日志（本机离线日志）」，隐藏「扩展运行日志」。
    setSimulatedRuntimeOverride('electron');
    useUiStore.getState().setExportLogsModalOpen(true);
    const electronHtml = renderToStaticMarkup(React.createElement(ExportLogsDialog));
    expect(electronHtml).toContain('data-slot="export-logs-open-dir-btn"');
    expect(electronHtml).toContain('data-slot="export-logs-scope-service"');
    expect(electronHtml).toContain('本机离线日志');
    expect(electronHtml).not.toContain('data-slot="export-logs-scope-plugins"');
    expect(electronHtml).toContain('隐藏路径中的用户名');

    // 纯 Web + 未连接态：不渲染「打开日志目录」「服务运行日志」与「扩展运行日志」，零置灰死胡同。
    setSimulatedRuntimeOverride('web');
    const webHtml = renderToStaticMarkup(React.createElement(ExportLogsDialog));
    expect(webHtml).not.toContain('data-slot="export-logs-open-dir-btn"');
    expect(webHtml).not.toContain('data-slot="export-logs-scope-service"');
    expect(webHtml).not.toContain('data-slot="export-logs-scope-plugins"');
    expect(webHtml).toContain('data-slot="export-logs-scope-app"');
    expect(webHtml).toContain('data-slot="export-logs-scope-diagnostics"');
  });

  it('submits export with defaults and transitions to partial success state cleanly', async () => {
    const exportLogs = vi.fn(async () => ({
      status: 'exported' as const,
      fileName: 'verdor-logs-20261221-221000.zip',
      archiveBytes: 24_576,
      fileCount: 4,
      totalRedactionCount: 7,
      partial: true,
      warnings: ['remote_daemon_logs_unavailable'],
      manifestPreviewJson: '{"schemaVersion":1,"partial":true}',
    }));
    setSimulatedRuntimeOverride('electron');
    installMockClient({
      exportLogs,
      openLogsDir: vi.fn(async () => {}),
      revealLastExport: vi.fn(async () => {}),
    });

    useUiStore.getState().setExportLogsModalOpen(true);
    const harness = mountHookHarness(hookBridge, () => ExportLogsDialog({}), {});
    const tree1 = harness.getTree();
    const submitBtn = findElement(
      tree1,
      (el) => (el.props as Record<string, unknown>)['data-slot'] === 'export-logs-submit-btn',
    );
    expect(submitBtn).not.toBeNull();
    (submitBtn!.props as { onClick: () => void }).onClick();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(exportLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        timeRange: '24h',
        includeAppLogs: true,
        includeServiceLogs: true,
        includeDiagnostics: true,
        maskHomeDir: true,
      }),
    );

    const tree2 = harness.rerender();
    expect(
      findElement(
        tree2,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'export-logs-stage-success',
      ),
    ).not.toBeNull();
    expect(
      findElement(
        tree2,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'export-logs-partial-note',
      ),
    ).not.toBeNull();
    harness.unmount();
  });

  it('redacts entries in RendererLogBuffer and downloads valid zip via WebDiagnosticsBridge', async () => {
    recordRendererLog('error', 'test', 'failed with Bearer sk-ant-SECRET_RENDERER_1');
    const snap = getRendererLogSnapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0]!.message).not.toContain('SECRET_RENDERER_1');
    expect(snap[0]!.message).toContain('[REDACTED]');

    let downloadedName = '';
    let downloadedBytes: Uint8Array | null = null;
    const webBridge = new WebDiagnosticsBridge({
      getConnectionState: () => ({
        status: 'connected',
        mode: 'remote',
        isLocalTransport: false,
        transportLabel: 'Mac Studio',
        endpointAddress: 'https://node.example.com',
        clientId: 'web-1',
        handshake: null,
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      }),
      isConnected: () => true,
      exportDaemonLogsRpc: async () => ({
        generatedAtUnixMs: String(Date.now()),
        daemonId: 'dmn_remote',
        daemonVersion: '0.2.3',
        daemonEpoch: 'ep_1',
        goos: 'darwin',
        goarch: 'arm64',
        files: [
          {
            name: 'daemon.log',
            content: 'time=2026-12-21T12:00:00Z level=INFO msg="remote-ok"\n',
            originalBytes: '52',
            truncated: false,
            redactionCount: 0,
            modifiedUnixMs: String(Date.now()),
          },
        ],
        diagnostics: null,
        warnings: [],
        totalRedactionCount: 0,
      }),
      getDaemonDiagnosticsRpc: async () => ({
        daemonDir: '~/.verdor/daemon',
        socketPath: '',
        databasePath: '',
        databaseOk: true,
        instructionSource: 'INSTRUCTION_SOURCE_NONE',
        instructionPath: '',
        instructionError: '',
        checks: [],
      }),
      getDaemonIdentityRpc: async () => ({
        daemonId: 'dmn_remote',
        hostHash: 'abcd1234abcd1234',
        hostname: 'Mac Studio',
        staticPublicKeyHex: '',
        staticPublicKeyFingerprint: '',
        directCertSha256: '',
      }),
      triggerDownload: (name, bytes) => {
        downloadedName = name;
        downloadedBytes = bytes;
      },
    });

    const result = await webBridge.exportLogs({
      timeRange: '24h',
      includeAppLogs: true,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: false,
      maskHomeDir: true,
      rendererLogs: snap,
    });

    expect(result.status).toBe('exported');
    expect(result.partial).toBe(false);
    expect(downloadedName).toMatch(/^verdor-logs-\d{8}-\d{6}\.zip$/);
    expect(downloadedBytes).not.toBeNull();
    // ZIP Local File Header 魔数 PK\x03\x04
    expect(Array.from(downloadedBytes!.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    await expect(webBridge.openLogsDir()).rejects.toBeInstanceOf(UnsupportedInWebRuntimeError);
    await expect(webBridge.revealLastExport()).rejects.toBeInstanceOf(UnsupportedInWebRuntimeError);
  });
});
