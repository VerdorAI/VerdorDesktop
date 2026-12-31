import * as grpc from '@grpc/grpc-js';
import { describe, expect, it, vi } from 'vitest';
import {
  formatWelcomeBrowserSessionId,
  isWelcomeBrowserSessionId,
  normalizeEvaluatePluginActivationsResponse,
  normalizePluginInfo,
  normalizePluginUiEffectNotice,
} from '../../../src/shared/types';
import { normalizeHandshakeResponse } from '../../../src/renderer/platform/web/connection';
import {
  evaluatePluginActivationsViaConnect,
  getPluginViewViaConnect,
  invokePluginActionViaConnect,
  queryPluginDataViaConnect,
} from '../../../src/renderer/platform/web/plugin-rpc';
import { PluginRpcService } from '../../../src/main/rpc/services/plugin.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';

describe('Welcome Browser & Handshake / Plugin Activation Normalizers', () => {
  it('正确识别欢迎态浏览器桶前缀并构造规范桶键', () => {
    const id = formatWelcomeBrowserSessionId('node-alpha');
    expect(id).toBe('__welcome__::node-alpha');
    expect(formatWelcomeBrowserSessionId('   ')).toBe('__welcome__::local');
    expect(isWelcomeBrowserSessionId(id)).toBe(true);
    expect(isWelcomeBrowserSessionId('sess-123')).toBe(false);
    expect(isWelcomeBrowserSessionId(null)).toBe(false);
    expect(isWelcomeBrowserSessionId(undefined)).toBe(false);
  });

  it('Web normalizeHandshakeResponse 精确保留 homeDir 与 snake_case home_dir', () => {
    expect(normalizeHandshakeResponse({ daemonId: 'd-1', homeDir: '/Users/dev' }).homeDir).toBe(
      '/Users/dev',
    );
    expect(
      normalizeHandshakeResponse({
        daemonId: 'd-2',
        home_dir: '/home/remote',
      } as never).homeDir,
    ).toBe('/home/remote');
    expect(normalizeHandshakeResponse({ daemonId: 'd-3' }).homeDir).toBe('');
  });

  it('normalizePluginInfo 精确保真 allowArchivedSession=false、省略默认 true、无 activation 保持 undefined', () => {
    const explicitFalse = normalizePluginInfo({
      pluginId: 'demo-plugin',
      rightSide: {
        register: true,
        title: 'Demo',
        activation: {
          contexts: ['welcome', 'session', 'welcome'],
          allow_archived_session: false,
          requires_workspace: false,
          any_of: [
            { requires_git_repo: true, git_host_kinds: ['github'] },
            { required_settings: ['default_repo:{project_id}'] },
          ],
          dynamic_check: false,
          inactive_hint: '选择项目后可用',
          inactive_action: 'select_project',
        },
      },
    });
    expect(explicitFalse.rightSide?.activation).toEqual({
      contexts: ['welcome', 'session'],
      allowArchivedSession: false,
      requiresWorkspace: false,
      requiresGitRepo: false,
      gitHostKinds: [],
      anyWorkspaceFiles: [],
      allWorkspaceFiles: [],
      requiredSettings: [],
      requiredSecrets: [],
      anyOf: [
        {
          requiresWorkspace: true,
          requiresGitRepo: true,
          gitHostKinds: ['github'],
          anyWorkspaceFiles: [],
          allWorkspaceFiles: [],
          requiredSettings: [],
          requiredSecrets: [],
        },
        {
          requiresWorkspace: false,
          requiresGitRepo: false,
          gitHostKinds: [],
          anyWorkspaceFiles: [],
          allWorkspaceFiles: [],
          requiredSettings: ['default_repo:{project_id}'],
          requiredSecrets: [],
        },
      ],
      dynamicCheck: false,
      inactiveHint: '选择项目后可用',
      inactiveAction: 'select_project',
      requiresDaemonEvaluation: true,
    });

    const omittedArchived = normalizePluginInfo({
      pluginId: 'omitted-archived',
      rightSide: {
        register: true,
        activation: {
          contexts: [],
          gitHostKinds: ['github'],
        },
      },
    });
    expect(omittedArchived.rightSide?.activation?.contexts).toEqual(['session']);
    expect(omittedArchived.rightSide?.activation?.allowArchivedSession).toBe(true);
    expect(omittedArchived.rightSide?.activation?.requiresGitRepo).toBe(true);
    expect(omittedArchived.rightSide?.activation?.requiresWorkspace).toBe(true);
    expect(omittedArchived.rightSide?.activation?.requiresDaemonEvaluation).toBe(false);

    const legacyNoActivation = normalizePluginInfo({
      pluginId: 'legacy-plugin',
      rightSide: { register: true, title: 'Legacy' },
    });
    expect(legacyNoActivation.rightSide?.activation).toBeUndefined();
  });

  it('normalizePluginUiEffectNotice 保留 refreshActivation（兼容 camelCase 与 snake_case）', () => {
    expect(
      normalizePluginUiEffectNotice({
        pluginId: 'verdor-github',
        refreshActivation: true,
      }).refreshActivation,
    ).toBe(true);
    expect(
      normalizePluginUiEffectNotice({
        plugin_id: 'verdor-github',
        refresh_activation: true,
      }).refreshActivation,
    ).toBe(true);
    expect(
      normalizePluginUiEffectNotice({
        pluginId: 'verdor-github',
      }).refreshActivation,
    ).toBeUndefined();
  });

  it('normalizeEvaluatePluginActivationsResponse 兼容双命名并过滤空 pluginId', () => {
    const out = normalizeEvaluatePluginActivationsResponse({
      results: [
        {
          plugin_id: 'verdor-github',
          active: false,
          reason_code: 'setting_required',
          reason_message: '请先配置插件',
          inactive_action: 'open_settings',
          ttl_ms: 15000,
          degraded: false,
        },
        {
          pluginId: '   ',
          active: true,
        },
        {
          pluginId: 'ext-tool',
          active: true,
          reasonCode: '',
          reasonMessage: '',
          inactiveAction: 'invalid_action',
          ttlMs: -50,
          degraded: true,
        },
      ],
    });
    expect(out.results).toEqual([
      {
        pluginId: 'verdor-github',
        active: false,
        reasonCode: 'setting_required',
        reasonMessage: '请先配置插件',
        inactiveAction: 'open_settings',
        ttlMs: 15000,
        degraded: false,
      },
      {
        pluginId: 'ext-tool',
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
        ttlMs: 0,
        degraded: true,
      },
    ]);
  });
});

describe('PluginRpcService & Web plugin-rpc 激活评估与 repoIds 透传', () => {
  it('Main PluginRpcService 转发 evaluatePluginActivations、优雅降级 UNIMPLEMENTED 并透传 repoIds', async () => {
    const calls: Record<string, unknown[]> = {
      eval: [],
      view: [],
      data: [],
      action: [],
    };
    const mockPluginClient = {
      evaluatePluginActivations: vi.fn((req, _meta, _opts, cb) => {
        calls.eval.push(req);
        if (req.pluginIds?.includes('trigger-unimpl')) {
          cb({ code: grpc.status.UNIMPLEMENTED, message: 'unimplemented' });
          return;
        }
        cb(null, {
          results: [
            {
              pluginId: 'verdor-github',
              active: true,
              reasonCode: '',
              reasonMessage: '',
              inactiveAction: '',
              ttlMs: 30000,
              degraded: false,
            },
          ],
        });
      }),
      getPluginView: vi.fn((req, _meta, _opts, cb) => {
        calls.view.push(req);
        cb(null, { notModified: false, layoutUnchanged: false, patches: [] });
      }),
      queryPluginData: vi.fn((req, _meta, _opts, cb) => {
        calls.data.push(req);
        cb(null, { notModified: false, etag: 'e1', payloadJson: '{}', staleAfterMs: 0 });
      }),
      invokePluginAction: vi.fn((req, _meta, _opts, cb) => {
        calls.action.push(req);
        cb(null, { ok: true, resultJson: '{}', errorMessage: '', patches: [] });
      }),
    };
    const fakePool = {
      get: vi.fn(() => ({
        nodeId: 'node-1',
        plugin: mockPluginClient,
        buildMetadata: () => new grpc.Metadata(),
        buildCallOptions: () => ({}),
      })),
      getClientLocale: () => 'zh-CN',
    } as unknown as GrpcClientPool;

    const svc = new PluginRpcService(fakePool);

    const res = await svc.evaluatePluginActivations({
      context: {
        surface: 'right_side',
        contextKind: 'welcome',
        repoIds: [' r1 ', '', 'r2'],
      },
      pluginIds: ['verdor-github'],
    });
    expect(res.results).toHaveLength(1);
    expect(res.results[0]?.active).toBe(true);
    expect(calls.eval[0]).toMatchObject({
      context: {
        surface: 'right_side',
        contextKind: 'welcome',
        repoIds: ['r1', 'r2'],
        isArchivedSession: false,
      },
      pluginIds: ['verdor-github'],
      locale: 'zh-CN',
    });

    const unimpl = await svc.evaluatePluginActivations({
      context: { surface: 'right_side', contextKind: 'session' },
      pluginIds: ['trigger-unimpl'],
    });
    expect(unimpl).toEqual({ results: [], unimplemented: true });

    await svc.getPluginView({ pluginId: 'verdor-github', repoIds: ['r1', ' r2 '] });
    await svc.queryPluginData({ pluginId: 'verdor-github', dataKey: 'k', repoIds: ['r1'] });
    await svc.invokePluginAction({ pluginId: 'verdor-github', actionId: 'a', repoIds: ['r2'] });
    expect((calls.view[0] as { repoIds?: string[] }).repoIds).toEqual(['r1', 'r2']);
    expect((calls.data[0] as { repoIds?: string[] }).repoIds).toEqual(['r1']);
    expect((calls.action[0] as { repoIds?: string[] }).repoIds).toEqual(['r2']);
  });

  it('Web Connect plugin-rpc 支持 EvaluatePluginActivations 降级及非空 repoIds 透传', async () => {
    const sentBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sentBodies.push({ url, body });
      if (url.endsWith('/EvaluatePluginActivations') && body.locale === 'unimpl') {
        return new Response(JSON.stringify({ code: 'unimplemented', message: 'not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/EvaluatePluginActivations')) {
        return new Response(
          JSON.stringify({
            results: [{ plugin_id: 'verdor-github', active: false, reason_code: 'workspace_required' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;

    const endpoint = {
      baseUrl: 'https://daemon.example.test',
      bearerToken: 'tok',
      clientId: 'web-1',
      fetchImpl,
    };

    const okRes = await evaluatePluginActivationsViaConnect(endpoint, {
      context: { surface: 'right_side', contextKind: 'welcome', repoIds: ['repo-a'] },
      pluginIds: ['verdor-github'],
      locale: 'zh-CN',
    });
    expect(okRes.results[0]).toMatchObject({
      pluginId: 'verdor-github',
      active: false,
      reasonCode: 'workspace_required',
    });

    const unimplRes = await evaluatePluginActivationsViaConnect(endpoint, {
      context: { surface: 'right_side', contextKind: 'session' },
      locale: 'unimpl',
    });
    expect(unimplRes).toEqual({ results: [], unimplemented: true });

    await getPluginViewViaConnect(endpoint, { pluginId: 'p', repoIds: ['r1'] });
    await getPluginViewViaConnect(endpoint, { pluginId: 'p', repoIds: [] });
    await queryPluginDataViaConnect(endpoint, { pluginId: 'p', dataKey: 'd', repoIds: ['r2'] });
    await invokePluginActionViaConnect(endpoint, { pluginId: 'p', actionId: 'act', repoIds: ['r3'] });

    expect(sentBodies[2]?.body.repoIds).toEqual(['r1']);
    expect('repoIds' in (sentBodies[3]?.body ?? {})).toBe(false);
    expect(sentBodies[4]?.body.repoIds).toEqual(['r2']);
    expect(sentBodies[5]?.body.repoIds).toEqual(['r3']);
  });
});
