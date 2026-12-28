// @vitest-environment node
/**
 * `BUG 0192` & `BUG 0193` 桌面端 SDUI 原语回归测试：
 * - `SduiDeviceAuthCardNode` 三模式登录展示、连接方式徽标与旧版插件 `connected: undefined` 向后兼容；
 * - `SduiCompactListNode` 在空数据切片失败时保留合规 L1 提示并挂载可折叠 L3 技术详情区，
 *   已有缓存数据时过滤无匹配则正确显示空匹配文案而非加载失败。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import { SduiDeviceAuthCardNode } from '@/features/plugins/sdui/primitives/SduiDeviceAuthCardNode';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';

afterEach(() => {
  vi.restoreAllMocks();
});

function makeAuthNode(props: Record<string, unknown>): PluginViewNodeDto {
  return {
    id: 'gh-device-auth-card',
    kind: 'device_auth_card',
    label: '连接 GitHub 账号',
    text: String(props.message ?? ''),
    stateKey: '',
    visibleWhen: '',
    disabledWhen: '',
    actionId: 'start_device_auth',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: JSON.stringify(props),
    children: [],
    clientOnly: false,
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
  };
}

describe('BUG 0193 SduiDeviceAuthCardNode three-mode auth', () => {
  it('renders browser OAuth primary button, local gh button, PAT toggle, and custom Client ID toggle when idle', () => {
    const props = {
      provider: 'github',
      host: 'github.com',
      status: 'idle',
      connected: false,
      message: '支持浏览器 OAuth 设备码授权、自动读取本机已登录 gh 或个人访问令牌。',
      startLabel: '通过浏览器 OAuth 登录',
      startActionId: 'start_device_auth',
      localCliAvailable: true,
      localCliLogin: 'xiaolfeng',
      localCliActionId: 'use_gh_cli_auth',
      localCliLabel: '使用本机 gh 账号（@xiaolfeng）',
      allowManualPat: true,
      savePatActionId: 'save_manual_pat',
      patToggleLabel: '改用个人访问令牌（PAT）',
      saveOAuthClientIdActionId: 'save_oauth_client_id',
      oauthClientIdToggleLabel: '自定义 OAuth Client ID',
    };
    const html = renderToStaticMarkup(
      React.createElement(SduiDeviceAuthCardNode, {
        node: makeAuthNode(props),
        props,
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(html).toContain('data-auth-status="idle"');
    expect(html).toContain('data-sdui-device-start="true"');
    expect(html).toContain('通过浏览器 OAuth 登录');
    expect(html).toContain('data-sdui-local-cli-auth="true"');
    expect(html).toContain('使用本机 gh 账号（@xiaolfeng）');
    expect(html).toContain('data-sdui-pat-toggle="true"');
    expect(html).toContain('data-sdui-oauth-client-toggle="true"');
  });

  it('renders connected badge with authMethodLabel (gh_cli / oauth_device) and disconnect action', () => {
    const props = {
      provider: 'github',
      host: 'github.com',
      status: 'connected',
      connected: true,
      accountLogin: 'xiaolfeng',
      authMethod: 'gh_cli',
      authMethodLabel: '本机 gh',
      disconnectActionId: 'disconnect_auth',
      disconnectLabel: '断开连接',
    };
    const html = renderToStaticMarkup(
      React.createElement(SduiDeviceAuthCardNode, {
        node: makeAuthNode(props),
        props,
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(html).toContain('data-auth-status="connected"');
    expect(html).toContain('@xiaolfeng');
    expect(html).toContain('data-sdui-auth-method="gh_cli"');
    expect(html).toContain('本机 gh');
    expect(html).toContain('data-sdui-auth-disconnect="true"');
  });

  it('renders device code and copy-and-open button during pending OAuth Device Flow', () => {
    const props = {
      provider: 'github',
      host: 'github.com',
      status: 'pending',
      connected: false,
      userCode: 'VERD-2026',
      verificationUri: 'https://github.com/login/device',
      expiresInSec: 900,
      copyAndOpenLabel: '复制设备码并前往授权',
      cancelActionId: 'cancel_device_auth',
      cancelLabel: '取消',
    };
    const html = renderToStaticMarkup(
      React.createElement(SduiDeviceAuthCardNode, {
        node: makeAuthNode(props),
        props,
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="sdui-device-user-code"');
    expect(html).toContain('VERD-2026');
    expect(html).toContain('data-sdui-device-copy-open="true"');
  });

  it('keeps backward compatibility when legacy plugin omits connected prop', () => {
    const props = {
      provider: 'legacy',
      status: 'connected',
      accountLogin: 'legacy_dev',
      disconnectActionId: 'disconnect_auth',
    };
    const html = renderToStaticMarkup(
      React.createElement(SduiDeviceAuthCardNode, {
        node: makeAuthNode(props),
        props,
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );
    expect(html).toContain('data-auth-status="connected"');
    expect(html).toContain('@legacy_dev');
  });
});

describe('BUG 0192 SduiCompactListNode L3 diagnostic detail', () => {
  it('shows compliant L1 fallback copy plus collapsible L3 detail disclosure on slice failure', () => {
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
      data: null,
      loading: false,
      errorReason: 'PLUGIN_DATA_QUERY_FAILED',
      errorDetail: 'netproxy: target resolves to a blocked private or reserved ip',
      reload: vi.fn(),
    });

    const node: PluginViewNodeDto = {
      id: 'gh-pr-list',
      kind: 'compact_list',
      label: '',
      text: '',
      stateKey: '',
      visibleWhen: '',
      disabledWhen: '',
      actionId: '',
      actionKind: '',
      actionPayloadJson: '',
      propsJson: '{}',
      children: [],
      clientOnly: true,
      linkTargetId: '',
      optimisticSheetJson: '',
      dataKey: 'repo:prs',
    };

    const html = renderToStaticMarkup(
      React.createElement(SduiCompactListNode, {
        node,
        props: {},
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(html).toContain('列表加载失败，请点击右上角刷新重试');
    expect(html).toContain('data-slot="sdui-slice-error-detail"');
    expect(html).toContain('查看技术详情');
    expect(html).toContain('netproxy: target resolves to a blocked private or reserved ip');
  });

  it('shows filtered empty copy instead of load failure when cached items exist but filter has zero matches', () => {
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
      data: { items: [{ id: '1', title: 'Fix SSRF Fake-IP' }] },
      loading: false,
      errorReason: 'PLUGIN_DATA_QUERY_FAILED',
      errorDetail: 'stale background refresh failed',
      reload: vi.fn(),
    });

    const node: PluginViewNodeDto = {
      id: 'gh-pr-list',
      kind: 'compact_list',
      label: '',
      text: '',
      stateKey: '',
      visibleWhen: '',
      disabledWhen: '',
      actionId: '',
      actionKind: '',
      actionPayloadJson: '',
      propsJson: JSON.stringify({ filterStateKey: 'q', localFilterFields: ['title'] }),
      children: [],
      clientOnly: true,
      linkTargetId: '',
      optimisticSheetJson: '',
      dataKey: 'repo:prs',
    };

    const html = renderToStaticMarkup(
      React.createElement(SduiCompactListNode, {
        node,
        props: { filterStateKey: 'q', localFilterFields: ['title'] },
        state: { q: 'no-such-keyword' },
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(html).toContain('没有匹配的条目');
    expect(html).not.toContain('data-slot="sdui-slice-error-detail"');
  });
});
