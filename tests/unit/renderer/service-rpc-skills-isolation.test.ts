import { describe, expect, it, vi } from 'vitest';
import type { VerdorDesktopApi } from '@shared/contracts/desktop-api';
import {
  normalizeHarnessIsolationMode,
  normalizeProtoHarnessIsolationMode,
  parseConfirmedHarnessIsolationMode,
  toProtoHarnessIsolationMode,
} from '@shared/types/index';
import { createElectronAdapter } from '@/platform/electron-adapter';
import {
  decodeHarnessIsolationModeFromProto,
  encodeHarnessIsolationModeToProto,
  getConfigSummaryViaConnect,
  listHarnessesViaConnect,
  listSkillsViaConnect,
  normalizeConnectConfigSummary,
  normalizeConnectSkillInfo,
  normalizeConnectSkillList,
  updateHarnessConfigViaConnect,
  updateSessionSkillsViaConnect,
} from '@/platform/web/service-rpc';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Connect-Web service-rpc normalization & HarnessIsolationMode codec (incidents/0004)', () => {
  it('listSkillsViaConnect 在 proto3 省略空 skills 数组或默认布尔值时安全归一化', async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      // 场景 1：Proto3 JSON 完全省略空 repeated skills 字段
      .mockResolvedValueOnce(jsonResponse({}))
      // 场景 2：Proto3 JSON 省略 enabled=false / hasReferences=false / 空字符串
      .mockResolvedValueOnce(
        jsonResponse({
          skills: [
            { name: 'go-doc', scope: 'project', enabled: true },
            { name: 'ts-doc' },
          ],
        }),
      );

    const endpoint = {
      baseUrl: 'https://daemon.local:7443',
      bearerToken: 'tok-test',
      fetchImpl: fetchMock,
    };

    const emptyResult = await listSkillsViaConnect(endpoint, {
      sessionId: 'sess-1',
      projectId: 'proj-1',
      workspacePath: '/work/demo',
    });
    expect(emptyResult).toEqual([]);

    const [, firstInit] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(firstInit?.body))).toEqual({
      workspaceRoot: '/work/demo',
      sessionId: 'sess-1',
      projectId: 'proj-1',
    });

    const normalized = await listSkillsViaConnect(endpoint, '/work/legacy');
    expect(normalized).toEqual([
      {
        name: 'go-doc',
        description: '',
        scope: 'project',
        path: '',
        enabled: true,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
        originEcosystem: '',
        originScope: '',
        originKey: '',
        readonlyExternal: false,
        discoveryApprovalState: '',
        sourceSha256: '',
        shadowedEcosystems: [],
      },
      {
        name: 'ts-doc',
        description: '',
        scope: '',
        path: '',
        enabled: false,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
        originEcosystem: '',
        originScope: '',
        originKey: '',
        readonlyExternal: false,
        discoveryApprovalState: '',
        sourceSha256: '',
        shadowedEcosystems: [],
      },
    ]);

    expect(normalizeConnectSkillList(undefined)).toEqual([]);
    expect(normalizeConnectSkillInfo(null)).toEqual({
      name: '',
      description: '',
      scope: '',
      path: '',
      enabled: false,
      hasReferences: false,
      sourcePluginId: '',
      sourceMarketId: '',
      originEcosystem: '',
      originScope: '',
      originKey: '',
      readonlyExternal: false,
      discoveryApprovalState: '',
      sourceSha256: '',
      shadowedEcosystems: [],
    });
  });

  it('updateSessionSkillsViaConnect 在 proto3 省略空 activeSkills 时归一为 [] 并规范布尔字段', async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(
        jsonResponse({
          activeSkills: [{ name: 'rust-doc', scope: 'user', enabled: true, hasReferences: true }],
        }),
      );

    const endpoint = {
      baseUrl: 'https://daemon.local:7443',
      bearerToken: null,
      fetchImpl: fetchMock,
    };

    const emptyActive = await updateSessionSkillsViaConnect(endpoint, {
      sessionId: 'sess-2',
      disabledSkillNames: ['go-doc'],
    });
    expect(emptyActive).toEqual({ activeSkills: [] });

    const active = await updateSessionSkillsViaConnect(endpoint, {
      sessionId: 'sess-2',
      enabledSkillNames: ['rust-doc'],
    });
    expect(active.activeSkills).toEqual([
      {
        name: 'rust-doc',
        description: '',
        scope: 'user',
        path: '',
        enabled: true,
        hasReferences: true,
        sourcePluginId: '',
        sourceMarketId: '',
        originEcosystem: '',
        originScope: '',
        originKey: '',
        readonlyExternal: false,
        discoveryApprovalState: '',
        sourceSha256: '',
        shadowedEcosystems: [],
      },
    ]);
  });

  it('HarnessIsolationMode 编解码与 getConfigSummary / updateHarnessConfig 双向一致', async () => {
    // 编解码边界值全覆盖（空值/UNSPECIFIED/0/1 默认 verdor_managed；2/PASSTHROUGH 映射 passthrough）
    expect(normalizeHarnessIsolationMode(undefined)).toBe('verdor_managed');
    expect(normalizeHarnessIsolationMode('')).toBe('verdor_managed');
    expect(normalizeHarnessIsolationMode(0)).toBe('verdor_managed');
    expect(normalizeHarnessIsolationMode(1)).toBe('verdor_managed');
    expect(normalizeHarnessIsolationMode('HARNESS_ISOLATION_MODE_UNSPECIFIED')).toBe(
      'verdor_managed',
    );
    expect(normalizeHarnessIsolationMode('HARNESS_ISOLATION_MODE_VERDOR_MANAGED')).toBe(
      'verdor_managed',
    );
    expect(normalizeHarnessIsolationMode(2)).toBe('passthrough');
    expect(normalizeHarnessIsolationMode('passthrough')).toBe('passthrough');
    expect(normalizeHarnessIsolationMode('HARNESS_ISOLATION_MODE_PASSTHROUGH')).toBe('passthrough');

    expect(toProtoHarnessIsolationMode('verdor_managed')).toBe(
      'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
    );
    expect(toProtoHarnessIsolationMode('passthrough')).toBe('HARNESS_ISOLATION_MODE_PASSTHROUGH');
    expect(encodeHarnessIsolationModeToProto(undefined)).toBe(
      'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
    );
    expect(decodeHarnessIsolationModeFromProto('HARNESS_ISOLATION_MODE_PASSTHROUGH')).toBe(
      'passthrough',
    );

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      // GetConfigSummary 省略空 providers/harnesses
      .mockResolvedValueOnce(jsonResponse({ defaultModel: 'gpt-5' }))
      // UpdateHarnessConfig 回传 passthrough
      .mockResolvedValueOnce(
        jsonResponse({
          harness: {
            kind: 'HARNESS_KIND_ANTIGRAVITY',
            enabled: true,
            isolationMode: 'HARNESS_ISOLATION_MODE_PASSTHROUGH',
          },
        }),
      );

    const endpoint = {
      baseUrl: 'https://daemon.local:7443',
      bearerToken: 'tok-cfg',
      fetchImpl: fetchMock,
    };

    const summary = await getConfigSummaryViaConnect(endpoint);
    expect(summary.providers).toEqual([]);
    expect(summary.harnesses).toEqual([]);

    const updated = await updateHarnessConfigViaConnect(endpoint, {
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'passthrough',
    });
    expect(updated.isolationMode).toBe('HARNESS_ISOLATION_MODE_PASSTHROUGH');
    expect(updated.options).toEqual({});

    const [, updateInit] = fetchMock.mock.calls[1];
    expect(JSON.parse(String(updateInit?.body))).toEqual({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'HARNESS_ISOLATION_MODE_PASSTHROUGH',
    });

    const partialNormalized = normalizeConnectConfigSummary({
      providers: [{ providerId: 'anthropic' } as never],
      harnesses: [{ kind: 'HARNESS_KIND_CLAUDE_CODE' } as never],
    });
    expect(partialNormalized.bambooAssistanceSupported).toBe(false);
    expect(normalizeConnectConfigSummary({ bambooAssistanceSupported: true }).bambooAssistanceSupported).toBe(true);
    expect(partialNormalized.providers[0].models).toEqual([]);
    // 旧版 Daemon 省略 isolationMode 时诚实保留 UNSPECIFIED，供写回确认逻辑识别，展示层仍按默认 verdor_managed 解析
    expect(partialNormalized.harnesses[0].isolationMode).toBe(
      'HARNESS_ISOLATION_MODE_UNSPECIFIED',
    );
    expect(normalizeHarnessIsolationMode(partialNormalized.harnesses[0].isolationMode)).toBe(
      'verdor_managed',
    );
    expect(parseConfirmedHarnessIsolationMode(undefined)).toBeUndefined();
    expect(parseConfirmedHarnessIsolationMode('HARNESS_ISOLATION_MODE_UNSPECIFIED')).toBeUndefined();
    expect(parseConfirmedHarnessIsolationMode('HARNESS_ISOLATION_MODE_VERDOR_MANAGED')).toBe(
      'verdor_managed',
    );
    expect(parseConfirmedHarnessIsolationMode('HARNESS_ISOLATION_MODE_PASSTHROUGH')).toBe(
      'passthrough',
    );
    expect(normalizeProtoHarnessIsolationMode(undefined)).toBe('HARNESS_ISOLATION_MODE_UNSPECIFIED');

    // 旧版 Daemon 忽略 isolationMode 字段（响应中省略该字段）时，updateHarnessConfigViaConnect 必须返回 UNSPECIFIED
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        harness: {
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          enabled: true,
        },
      }),
    );
    const legacyUpdated = await updateHarnessConfigViaConnect(endpoint, {
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'passthrough',
    });
    expect(legacyUpdated.isolationMode).toBe('HARNESS_ISOLATION_MODE_UNSPECIFIED');
  });

  it('listHarnessesViaConnect 归一化 capabilities.supportsSkillIsolation 与 supportsMcpOverride', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      jsonResponse({
        harnesses: [
          {
            id: 'antigravity',
            kind: 'HARNESS_KIND_ANTIGRAVITY',
            displayName: 'Antigravity',
            available: true,
            capabilities: {
              supportsSkillIsolation: true,
              supportsMcpOverride: true,
            },
          },
          {
            id: 'acp-generic',
            kind: 'HARNESS_KIND_ACP',
            displayName: 'Generic ACP',
            available: true,
            capabilities: {
              supportsMcpOverride: true,
            },
          },
        ],
      }),
    );

    const list = await listHarnessesViaConnect(
      {
        baseUrl: 'https://daemon.local:7443',
        bearerToken: null,
        fetchImpl: fetchMock,
      },
      true,
    );

    expect(list[0].capabilities?.supportsSkillIsolation).toBe(true);
    expect(list[0].capabilities?.supportsMcpOverride).toBe(true);
    expect(list[1].capabilities?.supportsSkillIsolation).toBe(false);
    expect(list[1].capabilities?.supportsMcpOverride).toBe(true);
  });

  it('ElectronIpcAdapter 在旧版 Preload 缺少 updateSessionSkills / updateHarnessConfig 时返回可识别的 UNIMPLEMENTED 错误', async () => {
    const legacyBridge = {
      listSkills: vi.fn(async () => [{ name: 'legacy-skill' } as never]),
    } as unknown as VerdorDesktopApi;

    const adapter = createElectronAdapter(legacyBridge);
    const skills = await adapter.listSkills({ sessionId: 's-1' });
    expect(skills).toEqual([
      {
        name: 'legacy-skill',
        description: '',
        scope: '',
        path: '',
        enabled: false,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
        originEcosystem: '',
        originScope: '',
        originKey: '',
        readonlyExternal: false,
        discoveryApprovalState: '',
        sourceSha256: '',
        shadowedEcosystems: [],
      },
    ]);

    await expect(
      adapter.updateSessionSkills({ sessionId: 's-1', enabledSkillNames: ['a'] }),
    ).rejects.toThrow(/UNIMPLEMENTED/);
    await expect(
      adapter.updateHarnessConfig({
        kind: 'HARNESS_KIND_ANTIGRAVITY',
        isolationMode: 'passthrough',
      }),
    ).rejects.toThrow(/UNIMPLEMENTED/);
  });
});
