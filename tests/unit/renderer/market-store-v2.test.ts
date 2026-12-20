/**
 * 幽篁「市场 v2」类型归一化、安全直装（Security Redline #2）、批量更新与本机技能扫描/导入状态库单测（`plan/0057` Wave 2.1）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeImportSkillResponse,
  normalizeLocalSkillCandidate,
  normalizeMarketListingSummary,
  normalizeMarketSourceInfo,
  normalizeMarketSourceScope,
  normalizePluginBundleComponents,
  normalizeScanLocalSkillsResponse,
  type MarketInspectionDto,
  type PluginInfoDto,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { buildPluginBundleFileKey, useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';

function makeInspection(overrides: Partial<MarketInspectionDto> = {}): MarketInspectionDto {
  return {
    sourceId: 'official',
    listingId: 'verdor/git-lens',
    suggestedPluginId: 'git-lens',
    displayName: 'Git 洞察',
    section: 'plugins',
    kind: 'verdor_plugin',
    version: '1.2.0',
    trustTier: 'T1',
    verificationBadge: 'official',
    selectedArtifact: {
      target: 'any',
      format: 'tar.gz',
      url: 'https://plugins.verdor.dev/a.tar.gz',
      sha256: 'deadbeef1234',
      sizeBytes: 1024,
      mirrorUrl: '',
    },
    permissions: ['net:read'],
    abilitiesProvides: ['ui.right_side@v1'],
    envRequirements: [],
    mcpServers: [],
    requiresExecutionApproval: false,
    compatWarnings: [],
    idConflict: false,
    existingPluginId: '',
    ...overrides,
  };
}

function makeInstalledPlugin(pluginId = 'git-lens'): PluginInfoDto {
  return {
    pluginId,
    displayName: 'Git 洞察',
    version: '1.2.0',
    description: '',
    source: 'global',
    workspaceRoot: '',
    runtimeKind: 'wasm',
    state: 'ready',
    trusted: true,
    enabled: true,
    manifestHash: 'hash-1',
    lastError: '',
    abilitiesProvides: [],
    abilitiesUses: [],
    permissions: [],
    grantedPermissions: [],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: [],
    supportsMention: false,
    supportsCommitMessage: false,
    tools: [],
    links: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useMarketStore.getState().reset();
  usePluginStore.getState().reset();
});

describe('Market v2 共享类型与协议归一化', () => {
  it('normalizeMarketSourceScope 放行双市场枚举并对缺省、非法值温和回退为 hybrid', () => {
    expect(normalizeMarketSourceScope('verdor_plugin')).toBe('verdor_plugin');
    expect(normalizeMarketSourceScope('agent_plugin')).toBe('agent_plugin');
    expect(normalizeMarketSourceScope('AGENT_HUB')).toBe('agent_hub');
    expect(normalizeMarketSourceScope('hybrid')).toBe('hybrid');
    expect(normalizeMarketSourceScope('')).toBe('hybrid');
    expect(normalizeMarketSourceScope(undefined)).toBe('hybrid');
    expect(normalizeMarketSourceScope('unknown_value')).toBe('hybrid');
  });

  it('normalizePluginBundleComponents 过滤无效条目并保留完整资产元数据', () => {
    expect(normalizePluginBundleComponents(undefined)).toEqual([]);
    const list = normalizePluginBundleComponents([
      {
        kind: 'skill',
        name: 'rust-doc',
        description: 'Rustdoc 规范',
        relPath: 'skills/rust-doc/SKILL.md',
        supportMode: 'native',
      },
      { kind: 'command', name: '' },
    ]);
    expect(list).toEqual([
      {
        kind: 'skill',
        name: 'rust-doc',
        description: 'Rustdoc 规范',
        relPath: 'skills/rust-doc/SKILL.md',
        supportMode: 'native',
      },
    ]);
  });

  it('normalizeMarketSourceInfo 与 normalizeMarketListingSummary 兼容旧版守护进程省略新字段', () => {
    const src = normalizeMarketSourceInfo({
      id: 'legacy-src',
      name: '旧版源',
      kind: 'http_api',
      url: 'https://example.com',
      enabled: true,
    });
    expect(src.scope).toBe('hybrid');

    const summary = normalizeMarketListingSummary({
      sourceId: 'legacy-src',
      listingId: 'acme/tool',
      displayName: '旧版条目',
    });
    expect(summary.quickInstallable).toBe(false);
    expect(summary.providesSummary).toBe('');
    expect(summary.compatOk).toBe(true);
  });

  it('normalizeScanLocalSkillsResponse 遵循 incidents/0004 归一化 Connect-Web 省略空数组', () => {
    expect(normalizeScanLocalSkillsResponse({})).toEqual({ candidates: [] });
    expect(normalizeScanLocalSkillsResponse(null)).toEqual({ candidates: [] });

    const cand = normalizeLocalSkillCandidate({
      slug: 'go-doc',
      sourcePath: '/Users/me/.claude/skills/go-doc',
      sourceOrigin: 'claude',
    });
    expect(cand).toEqual({
      slug: 'go-doc',
      name: 'go-doc',
      description: '',
      sourcePath: '/Users/me/.claude/skills/go-doc',
      sourceOrigin: 'claude',
      alreadyManaged: false,
      hasReferences: false,
    });

    const imported = normalizeImportSkillResponse({
      installedPath: '/Users/me/.agents/skills/go-doc',
      overwritten: true,
    });
    expect(imported).toEqual({
      skill: null,
      installedPath: '/Users/me/.agents/skills/go-doc',
      overwritten: true,
    });
  });
});

describe('useMarketStore v2 状态与安全红线', () => {
  it('setEcosystem 同步 filters.section 并重置 filters.kind，resetFilters 还原 ecosystem', () => {
    useMarketStore.getState().setFilters({ kind: 'mcp_server' });
    useMarketStore.getState().setEcosystem('verdor_plugin');
    expect(useMarketStore.getState().ecosystem).toBe('verdor_plugin');
    expect(useMarketStore.getState().filters.section).toBe('plugins');
    expect(useMarketStore.getState().filters.kind).toBe('');

    useMarketStore.getState().setEcosystem('agent_plugin');
    expect(useMarketStore.getState().ecosystem).toBe('agent_plugin');
    expect(useMarketStore.getState().filters.section).toBe('agent_plugins');
    expect(useMarketStore.getState().filters.kind).toBe('');

    useMarketStore.getState().setFilters({ kind: 'skill' });
    useMarketStore.getState().setEcosystem('agent_capability');
    expect(useMarketStore.getState().ecosystem).toBe('agent_capability');
    expect(useMarketStore.getState().filters.section).toBe('mcp_skills');
    expect(useMarketStore.getState().filters.kind).toBe('');

    useMarketStore.getState().resetFilters();
    expect(useMarketStore.getState().ecosystem).toBe('all');
    expect(useMarketStore.getState().filters.section).toBe('');
  });

  it('quickInstallItem 对免配安全条目先预审拿 expectedSha256 再安装', async () => {
    const inspectMarketItem = vi.fn(async () => makeInspection());
    const installMarketItem = vi.fn(async () => ({
      plugin: makeInstalledPlugin(),
      inspection: makeInspection(),
    }));
    setVerdorClientForTests({
      inspectMarketItem,
      installMarketItem,
      listPlugins: vi.fn(async () => ({ plugins: [], pluginsEnabled: true })),
      listMcpServers: vi.fn(async () => []),
      listSkills: vi.fn(async () => []),
      searchMarket: vi.fn(async () => ({
        items: [],
        nextCursor: '',
        totalEstimate: 0,
        warnings: [],
      })),
      checkMarketUpdates: vi.fn(async () => ({ updates: [], warnings: [] })),
    } as unknown as VerdorClient);

    const outcome = await useMarketStore
      .getState()
      .quickInstallItem('official', 'verdor/git-lens', '/repo');

    expect(outcome.ok).toBe(true);
    expect(outcome.result?.plugin.pluginId).toBe('git-lens');
    expect(inspectMarketItem).toHaveBeenCalledWith({
      sourceId: 'official',
      listingId: 'verdor/git-lens',
      version: '',
    });
    expect(installMarketItem).toHaveBeenCalledWith({
      sourceId: 'official',
      listingId: 'verdor/git-lens',
      expectedSha256: 'deadbeef1234',
      approvedPermissions: ['net:read'],
      approveExecution: false,
      envValues: {},
    });
    expect(useMarketStore.getState().quickInstallingKey).toBeNull();
  });

  it('quickInstallItem 严守安全红线 #2：需执行审批、需必填环境变量或 yanked/不兼容一律拦截不安装', async () => {
    const installMarketItem = vi.fn();

    // Case 1: requiresExecutionApproval === true
    setVerdorClientForTests({
      inspectMarketItem: vi.fn(async () => makeInspection({ requiresExecutionApproval: true })),
      installMarketItem,
    } as unknown as VerdorClient);
    const resApproval = await useMarketStore.getState().quickInstallItem('official', 'verdor/t3');
    expect(resApproval.ok).toBe(false);
    expect(resApproval.needsConfiguration).toBe(true);
    expect(installMarketItem).not.toHaveBeenCalled();

    // Case 2: required envRequirements
    setVerdorClientForTests({
      inspectMarketItem: vi.fn(async () =>
        makeInspection({
          envRequirements: [
            { name: 'GITHUB_TOKEN', required: true, defaultValue: '', isSet: false, referencedBy: [] },
          ],
        }),
      ),
      installMarketItem,
    } as unknown as VerdorClient);
    const resEnv = await useMarketStore.getState().quickInstallItem('official', 'verdor/gh');
    expect(resEnv.ok).toBe(false);
    expect(resEnv.needsConfiguration).toBe(true);
    expect(installMarketItem).not.toHaveBeenCalled();

    // Case 3: yanked item in catalog
    useMarketStore.setState({
      items: [
        normalizeMarketListingSummary({
          sourceId: 'official',
          listingId: 'verdor/yanked-pkg',
          yanked: true,
          compatOk: true,
        }),
      ],
    });
    setVerdorClientForTests({
      inspectMarketItem: vi.fn(async () => makeInspection({ listingId: 'verdor/yanked-pkg' })),
      installMarketItem,
    } as unknown as VerdorClient);
    const resYanked = await useMarketStore
      .getState()
      .quickInstallItem('official', 'verdor/yanked-pkg');
    expect(resYanked.ok).toBe(false);
    expect(resYanked.needsConfiguration).toBe(true);
    expect(installMarketItem).not.toHaveBeenCalled();
  });

  it('updateAllInstalled 区分安全升级、需配置项与失败项并在结束后刷新状态', async () => {
    useMarketStore.setState({
      updates: [
        {
          pluginId: 'safe-plugin',
          sourceId: 'official',
          listingId: 'verdor/safe-plugin',
          installedVersion: '1.0.0',
          latestVersion: '1.1.0',
          updateAvailable: true,
          yanked: false,
          advisorySeverity: '',
          advisoryReason: '',
        },
        {
          pluginId: 't3-plugin',
          sourceId: 'official',
          listingId: 'verdor/t3-plugin',
          installedVersion: '1.0.0',
          latestVersion: '1.2.0',
          updateAvailable: true,
          yanked: false,
          advisorySeverity: '',
          advisoryReason: '',
        },
        {
          pluginId: 'yanked-plugin',
          sourceId: 'official',
          listingId: 'verdor/yanked-plugin',
          installedVersion: '1.0.0',
          latestVersion: '1.0.1',
          updateAvailable: true,
          yanked: true,
          advisorySeverity: 'high',
          advisoryReason: 'CVE',
        },
        {
          pluginId: 'broken-plugin',
          sourceId: 'official',
          listingId: 'verdor/broken-plugin',
          installedVersion: '1.0.0',
          latestVersion: '2.0.0',
          updateAvailable: true,
          yanked: false,
          advisorySeverity: '',
          advisoryReason: '',
        },
      ],
    });

    const inspectMarketItem = vi.fn(async ({ listingId }: { listingId: string }) => {
      if (listingId === 'verdor/t3-plugin') {
        return makeInspection({ listingId, requiresExecutionApproval: true });
      }
      if (listingId === 'verdor/broken-plugin') {
        throw new Error('network error');
      }
      return makeInspection({ listingId });
    });
    const installMarketItem = vi.fn(async () => ({
      plugin: makeInstalledPlugin('safe-plugin'),
      inspection: makeInspection({ listingId: 'verdor/safe-plugin' }),
    }));
    const checkMarketUpdates = vi.fn(async () => ({ updates: [], warnings: [] }));

    setVerdorClientForTests({
      inspectMarketItem,
      installMarketItem,
      listPlugins: vi.fn(async () => ({ plugins: [], pluginsEnabled: true })),
      listMcpServers: vi.fn(async () => []),
      listSkills: vi.fn(async () => []),
      searchMarket: vi.fn(async () => ({
        items: [],
        nextCursor: '',
        totalEstimate: 0,
        warnings: [],
      })),
      checkMarketUpdates,
    } as unknown as VerdorClient);

    const summary = await useMarketStore.getState().updateAllInstalled('/repo');
    expect(summary).toEqual({ succeeded: 1, failed: 1, needsConfig: 2 });
    expect(installMarketItem).toHaveBeenCalledTimes(1);
    expect(checkMarketUpdates).toHaveBeenCalled();
    expect(useMarketStore.getState().batchUpdating).toBe(false);
  });

  it('scanLocalSkills 支持代次防串包与旧版降级，importSkill 成功后自动刷新技能与扫描候选', async () => {
    // Unimplemented degradation
    setVerdorClientForTests({
      scanLocalSkills: vi.fn(async () => ({ candidates: [], unimplemented: true })),
    } as unknown as VerdorClient);
    await useMarketStore.getState().scanLocalSkills('/repo');
    expect(useMarketStore.getState().localSkillsUnsupported).toBe(true);
    expect(useMarketStore.getState().localSkillCandidates).toEqual([]);

    // Monotonic gen guard: slow older response must not overwrite newer response
    let resolveFirst!: (val: { candidates: ReturnType<typeof normalizeLocalSkillCandidate>[] }) => void;
    let callCount = 0;
    const scanLocalSkills = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<{ candidates: ReturnType<typeof normalizeLocalSkillCandidate>[] }>(
          (resolve) => {
            resolveFirst = resolve;
          },
        );
      }
      return Promise.resolve({
        candidates: [normalizeLocalSkillCandidate({ slug: 'new-skill', sourceOrigin: 'codex' })],
      });
    });
    setVerdorClientForTests({ scanLocalSkills } as unknown as VerdorClient);

    const first = useMarketStore.getState().scanLocalSkills('/repo');
    const second = useMarketStore.getState().scanLocalSkills('/repo');
    await second;
    resolveFirst({
      candidates: [normalizeLocalSkillCandidate({ slug: 'stale-skill', sourceOrigin: 'claude' })],
    });
    await first;
    expect(useMarketStore.getState().localSkillCandidates.map((c) => c.slug)).toEqual(['new-skill']);

    // importSkill refreshes listSkills and scanLocalSkills
    const listSkills = vi.fn(async () => [
      {
        name: 'imported-skill',
        description: 'desc',
        scope: 'global',
        path: '/Users/me/.agents/skills/imported-skill/SKILL.md',
        enabled: true,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
    ]);
    const scanAfterImport = vi.fn(async () => ({
      candidates: [
        normalizeLocalSkillCandidate({
          slug: 'imported-skill',
          sourceOrigin: 'agents',
          alreadyManaged: true,
        }),
      ],
    }));
    const importSkill = vi.fn(async () => ({
      skill: {
        name: 'imported-skill',
        description: 'desc',
        scope: 'global',
        path: '/Users/me/.agents/skills/imported-skill/SKILL.md',
        enabled: true,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
      installedPath: '/Users/me/.agents/skills/imported-skill',
      overwritten: false,
    }));
    setVerdorClientForTests({
      importSkill,
      listSkills,
      scanLocalSkills: scanAfterImport,
    } as unknown as VerdorClient);

    const res = await useMarketStore.getState().importSkill({
      sourceKind: 'local',
      sourceUri: '/tmp/imported-skill',
      targetScope: 'global',
      workspaceRoot: '/repo',
    });
    expect(res.installedPath).toBe('/Users/me/.agents/skills/imported-skill');
    expect(listSkills).toHaveBeenCalledWith('/repo');
    expect(scanAfterImport).toHaveBeenCalledWith({ workspaceRoot: '/repo' });
    expect(useMarketStore.getState().skills.map((s) => s.name)).toEqual(['imported-skill']);
    expect(useMarketStore.getState().importingSkill).toBe(false);
  });

  it('loadPluginBundleFile 支持只读缓存命中与按需读取插件包内文档', async () => {
    const readPluginBundleFile = vi.fn(async () => ({
      relPath: 'README.md',
      content: '# Superpowers\n完整插件说明',
      truncated: false,
    }));
    setVerdorClientForTests({ readPluginBundleFile } as unknown as VerdorClient);

    const first = await useMarketStore.getState().loadPluginBundleFile({
      pluginId: 'superpowers',
      relPath: 'README.md',
    });
    expect(first?.content).toContain('完整插件说明');
    expect(readPluginBundleFile).toHaveBeenCalledTimes(1);

    // 二次读取命中缓存不再发 RPC
    const cached = await useMarketStore.getState().loadPluginBundleFile({
      pluginId: 'superpowers',
      relPath: 'README.md',
    });
    expect(cached?.relPath).toBe('README.md');
    expect(readPluginBundleFile).toHaveBeenCalledTimes(1);
    expect(
      useMarketStore.getState().bundleFileByKey[buildPluginBundleFileKey('superpowers', 'README.md')]
        ?.content,
    ).toContain('Superpowers');
  });
});
