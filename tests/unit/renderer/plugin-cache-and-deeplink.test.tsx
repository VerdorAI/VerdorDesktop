// @vitest-environment node
/**
 * Stage 3A 插件 SDUI 缓存键跨设备隔离、OriginHash 协议源隔离与 direct_pair 确认弹窗单元测试。
 */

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

// 在 Node 测试环境将 Dialog 容器透传为普通容器以便直查弹窗树与静态 HTML
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-mock-dialog': 'root' }, children),
  DialogContent: ({
    children,
    showCloseButton: _showCloseButton,
    onEscapeKeyDown: _onEscapeKeyDown,
    ...rest
  }: {
    children?: React.ReactNode;
    showCloseButton?: boolean;
    onEscapeKeyDown?: unknown;
  } & Record<string, unknown>) => React.createElement('div', rest, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('header', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('footer', null, children),
}));

import { computePluginOriginHash } from '@shared/types/index';
import type { ConfirmableDeepLinkEvent } from '@/features/connection/DeepLinkConfirmDialog';
import { DeepLinkConfirmDialog } from '@/features/connection/DeepLinkConfirmDialog';
import { buildSafePluginCanvasIframeSrc } from '@/features/link-preview/UniversalLinkCard';
import { resolvePluginIframeTarget } from '@/features/plugins/PluginIframeHost';
import {
  buildPluginViewCacheKey,
  PluginViewCache,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import { setSimulatedRuntimeOverride } from '@/platform/runtime';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeCachedEntry(
  daemonId: string,
  pluginId: string,
  title: string,
): CachedPluginViewEntry {
  const key = buildPluginViewCacheKey(pluginId, 'main', 'compact', daemonId);
  return {
    key,
    daemonId,
    pluginId,
    viewId: 'main',
    slot: 'compact',
    layoutHash: `hash-${daemonId}`,
    dataRev: 1,
    document: {
      viewId: 'main',
      layoutHash: `hash-${daemonId}`,
      dataRev: 1,
      title,
      subtitle: '',
      stateJson: JSON.stringify({ origin: daemonId }),
      root: null,
      footerActions: [],
    },
    state: { origin: daemonId },
    updatedAt: 1_700_000_000_000,
  };
}

afterEach(() => {
  hookBridge.current = null;
  setSimulatedRuntimeOverride(null);
  vi.restoreAllMocks();
});

describe('Stage 3A · 插件跨设备缓存隔离、OriginHash 协议源与 direct_pair 确认弹窗', () => {
  it('sdui/viewCache：daemon-A 与 daemon-B 相同 (pluginId, viewId, slot) 存储在独立键下不碰撞', () => {
    const keyA = buildPluginViewCacheKey('linear-sync', 'main', 'compact', 'daemon-A');
    const keyB = buildPluginViewCacheKey('linear-sync', 'main', 'compact', 'daemon-B');
    const keyFallback = buildPluginViewCacheKey('linear-sync', '', 'compact');

    expect(keyA).toBe('daemon-A::__global__::linear-sync::main::compact');
    expect(keyB).toBe('daemon-B::__global__::linear-sync::main::compact');
    expect(keyFallback).toBe('local::__global__::linear-sync::main::compact');
    expect(keyA).not.toBe(keyB);

    const cache = new PluginViewCache();
    cache.set(makeCachedEntry('daemon-A', 'linear-sync', 'Linear (A)'));
    cache.set(makeCachedEntry('daemon-B', 'linear-sync', 'Linear (B)'));

    expect(cache.getSync(keyA)?.document.title).toBe('Linear (A)');
    expect(cache.getSync(keyB)?.document.title).toBe('Linear (B)');
    expect(cache.getSync(keyA)?.state.origin).toBe('daemon-A');
    expect(cache.getSync(keyB)?.state.origin).toBe('daemon-B');
  });

  it('computePluginOriginHash / iframe URL：相同 pluginId 在 daemon-A 与 daemon-B 生成不同 verdor-plugin://<originHash>', () => {
    setSimulatedRuntimeOverride('electron');

    const hashA = computePluginOriginHash('daemon-A', 'chart-plugin');
    const hashB = computePluginOriginHash('daemon-B', 'chart-plugin');
    expect(hashA).not.toBe(hashB);
    expect(hashA).toMatch(/^[a-f0-9]{26}$/);
    expect(hashB).toMatch(/^[a-f0-9]{26}$/);

    const targetA = resolvePluginIframeTarget('chart-plugin', './ui/index.html', '', 'daemon-A');
    const targetB = resolvePluginIframeTarget('chart-plugin', './ui/index.html', '', 'daemon-B');

    expect(targetA.src).toBe(`verdor-plugin://${hashA}/index.html`);
    expect(targetB.src).toBe(`verdor-plugin://${hashB}/index.html`);
    expect(targetA.expectedOrigin).toBe(`verdor-plugin://${hashA}`);
    expect(targetB.expectedOrigin).toBe(`verdor-plugin://${hashB}`);
    expect(targetA.src).not.toBe(targetB.src);
    expect(targetA.src).not.toContain('verdor-plugin://chart-plugin');

    const canvasA = buildSafePluginCanvasIframeSrc(
      'chart-plugin',
      'widgets/preview.html',
      'daemon-A',
    );
    const canvasB = buildSafePluginCanvasIframeSrc(
      'chart-plugin',
      'widgets/preview.html',
      'daemon-B',
    );
    expect(canvasA).toBe(`verdor-plugin://${hashA}/widgets/preview.html`);
    expect(canvasB).toBe(`verdor-plugin://${hashB}/widgets/preview.html`);
    expect(canvasA).not.toBe(canvasB);
  });

  it('DeepLinkConfirmDialog：完整展示 direct_pair 候选地址、64 位指纹、脱敏前缀与别名并回调 confirmDirectPair', () => {
    const fingerprint = 'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
    const event: Extract<ConfirmableDeepLinkEvent, { readonly kind: 'direct_pair' }> = {
      kind: 'direct_pair',
      requestId: 'req-dp-1',
      daemonId: 'daemon-office',
      addrs: ['192.168.1.20:7443', '10.0.0.5:7443'],
      certSha256: fingerprint,
      codePrefix: 'VDPR-8F2K...',
      label: 'Office Studio',
    };

    const onConfirmHubPair = vi.fn();
    const onConfirmDirectPair = vi.fn();
    const onSwitchHubPairToLogin = vi.fn();
    const onConfirmHubLogin = vi.fn();
    const onConfirmConnect = vi.fn();
    const onDismiss = vi.fn();

    const baseProps = {
      event,
      hasPersistentLocalDaemon: true,
      submitting: false,
      error: null,
      pairConsumed: false,
      onConfirmHubPair,
      onConfirmDirectPair,
      onSwitchHubPairToLogin,
      onConfirmHubLogin,
      onConfirmConnect,
      onDismiss,
    };

    // 1. 静态渲染核验候选地址列表、64 位证书指纹、脱敏码前缀与默认别名输入框
    const html = renderToStaticMarkup(React.createElement(DeepLinkConfirmDialog, baseProps));
    expect(html).toContain('192.168.1.20:7443');
    expect(html).toContain('10.0.0.5:7443');
    expect(html).toContain(fingerprint);
    expect(html).toContain('VDPR-8F2K...');
    expect(html).toContain('data-slot="deep-link-direct-fingerprint"');
    expect(html).toContain('data-slot="deep-link-code-prefix"');
    expect(html).toContain('data-slot="deep-link-direct-alias-input"');

    // 2. 交互核验：修改可选别名后点击确认 -> 精准回调 onConfirmDirectPair(requestId, alias)
    const harness = mountHookHarness(hookBridge, DeepLinkConfirmDialog, baseProps);
    const aliasInput = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'deep-link-direct-alias-input',
    );
    expect(aliasInput).not.toBeNull();
    (aliasInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '  My Workstation  ' },
    });
    harness.rerender(baseProps);

    const confirmBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'deep-link-confirm-btn',
    );
    expect(confirmBtn).not.toBeNull();
    (confirmBtn!.props.onClick as () => void)();
    expect(onConfirmDirectPair).toHaveBeenCalledTimes(1);
    expect(onConfirmDirectPair).toHaveBeenCalledWith('req-dp-1', 'My Workstation');

    // 3. 点击取消 -> 调用 onDismiss(requestId)
    const cancelBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'deep-link-cancel-btn',
    );
    expect(cancelBtn).not.toBeNull();
    (cancelBtn!.props.onClick as () => void)();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith('req-dp-1');

    harness.unmount();
  });
});
