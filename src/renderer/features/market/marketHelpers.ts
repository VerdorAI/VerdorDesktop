/**
 * `[Renderer]` 市场画布格式化、信任分级标签、MCP 状态解析与技能分组纯辅助模块（`design/0037`、`spec/0007`）。
 */

import {
  classifyPluginPermissionRisk,
  type ExternalPluginEcosystemDto,
  type MarketListingSummaryDto,
  type MarketSourceInfoDto,
  type MarketSourceKind,
  type MarketSourceScope,
  type McpServerSummaryDto,
  type PluginBundleComponentDto,
  type PluginInfoDto,
  type PluginPermissionRiskTier,
  type SkillInfo__Output,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function mt(key: string, options?: Record<string, unknown>): string {
  return rendererI18n.t(`market:${key}`, {
    lng: getActiveRendererLocale(),
    ...options,
  });
}

// ==============================
// 信任等级与认证来源展示映射
// ==============================

/** 服务端插件信任等级对应的面向用户白话元信息与样式令牌。 */
export interface TrustTierMeta {
  /** 原始信任等级代号（内部仅作索引，不直接向 L0–L2 裸露）。 */
  readonly code: string;
  /** 完整自然语言信任说明标签。 */
  readonly label: string;
  /** 紧凑卡片微标短文案。 */
  readonly shortLabel: string;
  /** 面向用户的权限与风险白话说明。 */
  readonly description: string;
  /** 徽标容器语义样式类名。 */
  readonly badgeClass: string;
}

/** 将服务端不可伪造 `trustTier`（T0–T3）映射为面向用户的白话能力与权限摘要（L0–L2 严禁露出 T0–T3 术语墙）。 */
export function getTrustTierMeta(rawTier: string | undefined): TrustTierMeta {
  const tier = (rawTier ?? '').trim().toUpperCase();
  switch (tier) {
    case 'T0':
      return {
        code: 'T0',
        label: mt('market.helpers.trustTier.T0.label'),
        shortLabel: mt('market.helpers.trustTier.T0.shortLabel'),
        description: mt('market.helpers.trustTier.T0.description'),
        badgeClass: 'border-emphasis/30 bg-emphasis/10 text-emphasis',
      };
    case 'T1':
      return {
        code: 'T1',
        label: mt('market.helpers.trustTier.T1.label'),
        shortLabel: mt('market.helpers.trustTier.T1.shortLabel'),
        description: mt('market.helpers.trustTier.T1.description'),
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    case 'T2':
      return {
        code: 'T2',
        label: mt('market.helpers.trustTier.T2.label'),
        shortLabel: mt('market.helpers.trustTier.T2.shortLabel'),
        description: mt('market.helpers.trustTier.T2.description'),
        badgeClass: 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]',
      };
    case 'T3':
      return {
        code: 'T3',
        label: mt('market.helpers.trustTier.T3.label'),
        shortLabel: mt('market.helpers.trustTier.T3.shortLabel'),
        description: mt('market.helpers.trustTier.T3.description'),
        badgeClass: 'border-destructive/35 bg-destructive/10 text-destructive',
      };
    default:
      return {
        code: tier || 'T0',
        label: mt('market.helpers.trustTier.default.label'),
        shortLabel: mt('market.helpers.trustTier.default.shortLabel'),
        description: mt('market.helpers.trustTier.default.description'),
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
}

/** 市场源体系归属（Verdor 插件 / Agent 插件）的展示元信息。 */
export interface MarketScopeMeta {
  /** 市场源体系归属枚举值。 */
  readonly scope: MarketSourceScope;
  /** 完整体系名称。 */
  readonly label: string;
  /** 卡片微标短标签。 */
  readonly shortLabel: string;
  /** 体系定位简述。 */
  readonly description: string;
  /** 徽标样式类名。 */
  readonly badgeClass: string;
}

/** 将市场源体系归属映射为双市场视觉徽标。 */
export function getMarketScopeMeta(rawScope: string | undefined): MarketScopeMeta {
  switch ((rawScope ?? '').trim().toLowerCase()) {
    case 'verdor_plugin':
      return {
        scope: 'verdor_plugin',
        label: mt('market.helpers.scope.verdor_plugin.label'),
        shortLabel: mt('market.helpers.scope.verdor_plugin.shortLabel'),
        description: mt('market.helpers.scope.verdor_plugin.description'),
        badgeClass: 'border-emphasis/35 bg-emphasis/10 text-emphasis',
      };
    case 'agent_plugin':
      return {
        scope: 'agent_plugin',
        label: mt('market.helpers.scope.agent_plugin.label'),
        shortLabel: mt('market.helpers.scope.agent_plugin.shortLabel'),
        description: mt('market.helpers.scope.agent_plugin.description'),
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    case 'agent_hub':
      return {
        scope: 'agent_hub',
        label: mt('market.helpers.scope.agent_hub.label'),
        shortLabel: mt('market.helpers.scope.agent_hub.shortLabel'),
        description: mt('market.helpers.scope.agent_hub.description'),
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    default:
      return {
        scope: 'hybrid',
        label: mt('market.helpers.scope.hybrid.label'),
        shortLabel: mt('market.helpers.scope.hybrid.shortLabel'),
        description: mt('market.helpers.scope.hybrid.description'),
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
}

/** 判断市场源是否属于 Claude Code / Codex Agent 插件市场。 */
export function isAgentMarketSource(source: Pick<MarketSourceInfoDto, 'kind' | 'scope'>): boolean {
  return (
    source.kind === 'agent_marketplace_git' ||
    source.kind === 'agent_marketplace_url' ||
    source.kind === 'agent_marketplace_local' ||
    source.scope === 'agent_plugin'
  );
}

/** 格式化市场源协议形态中文名。 */
export function formatMarketSourceKindLabel(kind: MarketSourceKind | string | undefined): string {
  switch ((kind ?? '').trim().toLowerCase()) {
    case 'agent_marketplace_git':
      return mt('market.helpers.sourceKind.agent_marketplace_git');
    case 'agent_marketplace_url':
      return mt('market.helpers.sourceKind.agent_marketplace_url');
    case 'agent_marketplace_local':
      return mt('market.helpers.sourceKind.agent_marketplace_local');
    case 'static_index':
      return mt('market.helpers.sourceKind.static_index');
    default:
      return mt('market.helpers.sourceKind.default');
  }
}

/** 判断已安装插件是否属于 Claude Code / Codex Agent 完整插件。 */
export function isAgentBundlePlugin(plugin: PluginInfoDto): boolean {
  if (plugin.origin && plugin.origin.ecosystem !== 'unspecified') {
    return true;
  }
  const originEco = (plugin.originEcosystem || '').trim().toLowerCase();
  if (originEco === 'claude_code' || originEco === 'codex' || originEco === 'agents') {
    return true;
  }
  const sec = (plugin.marketOrigin?.section || '').trim().toLowerCase();
  const kind = (plugin.marketOrigin?.kind || '').trim().toLowerCase();
  return sec === 'agent_plugins' || kind === 'agent_plugin';
}

/** 格式化生态名称为面向用户的展示文案。 */
export function formatEcosystemDisplayName(eco: string | undefined): string {
  switch ((eco ?? '').trim().toLowerCase()) {
    case 'claude_code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'agents':
      return '.agents';
    case 'manifestless':
      return mt('market.helpers.ecosystem.manifestless');
    case 'verdor':
      return 'Verdor';
    default:
      return mt('market.helpers.ecosystem.default');
  }
}

/** 格式化被高优先级条目去重覆盖的低优先级生态名称列表（`design/0087`）。 */
export function formatShadowedEcosystemsLabel(
  ecosystems: readonly string[] | undefined,
): string {
  if (!ecosystems || ecosystems.length === 0) return '';
  return ecosystems
    .map((raw) => {
      const clean = raw.trim();
      if (!clean) return '';
      const lower = clean.toLowerCase();
      if (lower === 'claude_code') return 'Claude Code';
      if (lower === 'codex') return 'Codex';
      if (lower === 'agents') return '.agents';
      if (lower === 'verdor') return 'Verdor';
      return clean;
    })
    .filter(Boolean)
    .join(' / ');
}

/** 判断错误是否表示旧版设备服务未实现对应 RPC（`UNIMPLEMENTED` / `HTTP 501`）。 */
export function isUnimplementedRpcError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as {
      errorReason?: unknown;
      grpcCode?: unknown;
      code?: unknown;
      rawCode?: unknown;
    };
    if (typeof errObj.errorReason === 'string' && errObj.errorReason.trim().length > 0) {
      return errObj.errorReason.trim().toUpperCase() === 'UNSUPPORTED';
    }
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    if (typeof errObj.grpcCode === 'number' && errObj.grpcCode !== 12) return false;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(msg) ||
    /\bHTTP\s*501\b/i.test(msg) ||
    /\bunknown\s+(?:service|method)\b/i.test(msg)
  );
}

/** 将完整插件内含的组件数组归纳为简洁一行中文计数摘要（如「7 个技能 · 1 个命令」）。 */
export function formatBundleComponentsSummary(
  components: readonly PluginBundleComponentDto[] | undefined,
): string {
  if (!components || components.length === 0) return '';
  let skills = 0;
  let commands = 0;
  let mcps = 0;
  let agents = 0;
  let hooks = 0;
  for (const c of components) {
    switch (c.kind) {
      case 'skill':
        skills += 1;
        break;
      case 'command':
        commands += 1;
        break;
      case 'mcp':
        mcps += 1;
        break;
      case 'agent':
        agents += 1;
        break;
      case 'hook':
        hooks += 1;
        break;
    }
  }
  const parts: string[] = [];
  if (skills > 0) parts.push(mt('market.helpers.bundleCounts.skill', { count: skills }));
  if (commands > 0) parts.push(mt('market.helpers.bundleCounts.command', { count: commands }));
  if (mcps > 0) parts.push(mt('market.helpers.bundleCounts.mcp', { count: mcps }));
  if (agents > 0) parts.push(mt('market.helpers.bundleCounts.agent', { count: agents }));
  if (hooks > 0) parts.push(mt('market.helpers.bundleCounts.hook', { count: hooks }));
  return parts.join(' · ');
}

/** 格式化市场摘要卡片上的轻量能力组成文案（Codex 风格第三行纯文本提示）。 */
export function formatListingBundleMeta(item: MarketListingSummaryDto): string {
  const parts: string[] = [];
  if ((item.skillCount ?? 0) > 0) parts.push(mt('market.helpers.bundleCounts.skill', { count: item.skillCount }));
  if ((item.commandCount ?? 0) > 0) parts.push(mt('market.helpers.bundleCounts.command', { count: item.commandCount }));
  if ((item.mcpCount ?? 0) > 0) parts.push(mt('market.helpers.bundleCounts.mcp', { count: item.mcpCount }));
  if ((item.agentCount ?? 0) > 0) parts.push(mt('market.helpers.bundleCounts.agent', { count: item.agentCount }));
  if ((item.hookCount ?? 0) > 0) parts.push(mt('market.helpers.bundleCounts.hook', { count: item.hookCount }));
  if (parts.length > 0) return parts.join(' · ');
  return formatListingCapabilitySummary(item);
}

/** 格式化单个插件内部组件类型的中文分组标题。 */
export function formatBundleComponentKindLabel(kind: string): string {
  switch (kind.trim().toLowerCase()) {
    case 'skill':
      return mt('market.helpers.componentKind.skill');
    case 'command':
      return mt('market.helpers.componentKind.command');
    case 'mcp':
      return mt('market.helpers.componentKind.mcp');
    case 'agent':
      return mt('market.helpers.componentKind.agent');
    case 'hook':
      return mt('market.helpers.componentKind.hook');
    case 'lsp':
      return mt('market.helpers.componentKind.lsp');
    case 'app':
      return mt('market.helpers.componentKind.app');
    default:
      return mt('market.helpers.componentKind.default');
  }
}

/** 格式化插件内部组件的运行支持方式中文说明。 */
export function formatSupportModeLabel(mode: string | undefined): string {
  switch ((mode ?? '').trim().toLowerCase()) {
    case 'native':
      return mt('market.helpers.supportMode.native');
    case 'bridged':
      return mt('market.helpers.supportMode.bridged');
    case 'native_only':
      return mt('market.helpers.supportMode.native_only');
    case 'unsupported':
      return mt('market.helpers.supportMode.unsupported');
    default:
      return mt('market.helpers.supportMode.default');
  }
}

/** 提取卡片底栏的白话能力与权限摘要（优先使用服务端 `providesSummary`，回退至纯中文分级说明）。 */
export function formatListingCapabilitySummary(item: MarketListingSummaryDto): string {
  const provided = (item.providesSummary ?? '').trim();
  if (provided) return provided;
  return getTrustTierMeta(item.trustTier).shortLabel;
}

/** 从用户粘贴的 `mcpServers` JSON 片段解析出的单条 MCP 服务结构。 */
export interface ParsedMcpServerEntry {
  /** 服务名称。 */
  readonly name: string;
  /** 传输方式（本地 `stdio` 或远程 HTTP/SSE 协议）。 */
  readonly transport: 'stdio' | 'http' | 'sse' | 'streamable_http';
  /** `stdio` 模式的启动命令。 */
  readonly command: string;
  /** `stdio` 模式的命令行参数列表。 */
  readonly args: readonly string[];
  /** 远程传输模式的接入地址。 */
  readonly url: string;
  /** 需单向写入的环境变量键值对。 */
  readonly env: Readonly<Record<string, string>>;
  /** 需单向写入的请求头键值对。 */
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * 解析用户粘贴的标准 `mcpServers` JSON 片段，支持三种常见格式：
 * 1. `{ "mcpServers": { "<name>": { ... } } }`（Claude Desktop / Cursor / Windsurf 标准配置）；
 * 2. `{ "<name>": { "command": "...", ... } }`（单或多个具名条目映射）；
 * 3. `{ "command": "..." | "url": "..." }`（单个匿名服务配置）。
 */
export function parseMcpServersJsonSnippet(
  rawJson: string,
): { readonly ok: true; readonly entries: readonly ParsedMcpServerEntry[] } | { readonly ok: false; readonly error: string } {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { ok: false, error: mt('market.helpers.mcpJson.empty') };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: mt('market.helpers.mcpJson.invalid') };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: mt('market.helpers.mcpJson.notObject') };
  }

  const root = parsed as Record<string, unknown>;
  const mapSource: Record<string, unknown> =
    root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : typeof root.command === 'string' || typeof root.url === 'string'
        ? { [typeof root.name === 'string' && root.name.trim() ? root.name.trim() : 'custom-mcp']: root }
        : root;

  const entries: ParsedMcpServerEntry[] = [];
  for (const [serverName, rawCfg] of Object.entries(mapSource)) {
    if (!rawCfg || typeof rawCfg !== 'object' || Array.isArray(rawCfg)) continue;
    const cfg = rawCfg as Record<string, unknown>;
    const command = typeof cfg.command === 'string' ? cfg.command.trim() : '';
    const url = typeof cfg.url === 'string' ? cfg.url.trim() : typeof cfg.serverUrl === 'string' ? cfg.serverUrl.trim() : '';
    if (!command && !url) continue;

    const rawType = String(cfg.transport ?? cfg.type ?? '').trim().toLowerCase();
    let transport: ParsedMcpServerEntry['transport'] = command ? 'stdio' : 'streamable_http';
    if (rawType === 'stdio') transport = 'stdio';
    else if (rawType === 'sse') transport = 'sse';
    else if (rawType === 'http') transport = 'http';
    else if (rawType === 'streamable_http' || rawType === 'streamable-http') transport = 'streamable_http';
    else if (!command && /\/sse\b/i.test(url)) transport = 'sse';

    const args = Array.isArray(cfg.args)
      ? cfg.args.map((a) => String(a)).filter((a) => a.length > 0)
      : [];

    const env: Record<string, string> = {};
    if (cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)) {
      for (const [k, v] of Object.entries(cfg.env as Record<string, unknown>)) {
        if (k.trim()) env[k.trim()] = v == null ? '' : String(v);
      }
    }
    const headers: Record<string, string> = {};
    if (cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)) {
      for (const [k, v] of Object.entries(cfg.headers as Record<string, unknown>)) {
        if (k.trim()) headers[k.trim()] = v == null ? '' : String(v);
      }
    }

    entries.push({
      name: serverName.trim() || 'custom-mcp',
      transport,
      command,
      args,
      url,
      env,
      headers,
    });
  }

  if (entries.length === 0) {
    return { ok: false, error: mt('market.helpers.mcpJson.noEntries') };
  }
  return { ok: true, entries };
}

/** 市场条目官方/已核验来源微标的展示文案与样式。 */
export interface VerificationBadgeMeta {
  /** 本地化核验来源标签。 */
  readonly label: string;
  /** 徽标样式类名。 */
  readonly badgeClass: string;
}

/** 将认证来源标记映射为简洁中文标识。 */
export function getVerificationBadgeMeta(raw: string | undefined): VerificationBadgeMeta {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'official':
      return {
        label: mt('market.helpers.verification.official'),
        badgeClass: 'border-emphasis/30 bg-emphasis/12 text-emphasis',
      };
    case 'verified':
      return {
        label: mt('market.helpers.verification.verified'),
        badgeClass: 'border-emphasis/25 bg-emphasis/8 text-emphasis',
      };
    default:
      return {
        label: mt('market.helpers.verification.community'),
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
}

/** 格式化市场分区中文名。 */
export function formatMarketSectionLabel(section: string | undefined): string {
  switch ((section ?? '').trim().toLowerCase()) {
    case 'plugins':
      return mt('market.helpers.section.plugins');
    case 'mcp_skills':
      return mt('market.helpers.section.mcp_skills');
    default:
      return mt('market.helpers.section.all');
  }
}

/** 格式化扩展包形态标签。 */
export function formatMarketKindLabel(kind: string | undefined): string {
  switch ((kind ?? '').trim().toLowerCase()) {
    case 'wasm_plugin':
      return mt('market.helpers.kind.wasm_plugin');
    case 'grpc_plugin':
      return mt('market.helpers.kind.grpc_plugin');
    case 'bundle_plugin':
    case 'hybrid':
      return mt('market.helpers.kind.bundle_plugin');
    case 'verdor_plugin':
      return mt('market.helpers.kind.verdor_plugin');
    case 'agent_plugin':
      return mt('market.helpers.kind.agent_plugin');
    case 'mcp_server':
      return mt('market.helpers.kind.mcp_server');
    case 'skill':
      return mt('market.helpers.kind.skill');
    case 'skill_pack':
      return mt('market.helpers.kind.skill_pack');
    default:
      return mt('market.helpers.kind.default');
  }
}

/** 格式化插件运行时形态标签（用于已安装视图）。 */
export function formatRuntimeKindLabel(runtimeKind: string | undefined): string {
  switch ((runtimeKind ?? '').trim().toLowerCase()) {
    case 'builtin':
      return mt('market.helpers.runtimeKind.builtin');
    case 'go_rpc':
    case 'grpc':
      return mt('market.helpers.runtimeKind.grpc');
    case 'wasm':
      return mt('market.helpers.runtimeKind.wasm');
    case 'mcp':
      return mt('market.helpers.runtimeKind.mcp');
    case 'assets':
      return mt('market.helpers.runtimeKind.assets');
    case 'node':
      return mt('market.helpers.runtimeKind.node');
    case 'python':
      return mt('market.helpers.runtimeKind.python');
    default:
      return runtimeKind || mt('market.helpers.runtimeKind.default');
  }
}

/** 格式化外部导入来源生态标签。 */
export function formatExternalEcosystemLabel(ecosystem: ExternalPluginEcosystemDto): string | null {
  switch (ecosystem) {
    case 'claude_code':
      return mt('market.helpers.externalEco.claude_code');
    case 'codex':
      return mt('market.helpers.externalEco.codex');
    case 'manifestless':
      return mt('market.helpers.externalEco.manifestless');
    default:
      return null;
  }
}

const PLUGIN_PERMISSION_KEY_MAP: Readonly<Record<string, string>> = {
  'workspace:list': 'workspaceList',
  'workspace:read': 'workspaceRead',
  'workspace:mention': 'workspaceMention',
  'workspace:write': 'workspaceWrite',
  'workspace:create': 'workspaceCreate',
  'git:status': 'gitStatus',
  'git:diff': 'gitDiff',
  'git:worktrees': 'gitWorktrees',
  'git:stage': 'gitStage',
  'git:commit': 'gitCommit',
  'git:worktree_create': 'gitWorktreeCreate',
  'session:context': 'sessionContext',
  'session:state': 'sessionState',
  'session:list': 'sessionList',
  'session:recap': 'sessionRecap',
  'session:commands': 'sessionCommands',
  'subsession:read': 'subsessionRead',
  'session:send': 'sessionSend',
  'session:deliver': 'sessionDeliver',
  'session:delivery_read': 'sessionDeliveryRead',
  'session:queue_read': 'sessionQueueRead',
  'project:read': 'projectRead',
  'usage:project': 'usageProject',
  'usage:global': 'usageGlobal',
  'quota:read': 'quotaRead',
  'quota:refresh': 'quotaRefresh',
  'catalog:read': 'catalogRead',
  'skills:list': 'skillsList',
  'skills:read': 'skillsRead',
  'mcp:catalog': 'mcpCatalog',
  'background:status': 'backgroundStatus',
  'storage:own': 'storageOwn',
  'ui:toast': 'uiToast',
  'ui:open_tab': 'uiOpenTab',
  'ui:open_sheet': 'uiOpenSheet',
  'ui:compose_quote': 'uiComposeQuote',
  'window:manage': 'windowManage',
  'window:pointer_vector': 'windowPointerVector',
  'window:wasm_eval': 'windowWasmEval',
  'events:session': 'eventsSession',
  'events:runtime': 'eventsRuntime',
  'events:turn': 'eventsTurn',
  'events:delivery': 'eventsDelivery',
  'events:subsession': 'eventsSubsession',
  'events:workspace': 'eventsWorkspace',
  'events:project': 'eventsProject',
  'events:quota': 'eventsQuota',
  'events:catalog': 'eventsCatalog',
  'events:background': 'eventsBackground',
  'events:approval': 'eventsApproval',
};

/** 将插件权限标识转换为按当前界面语言本地化的可读说明与风险级别（遵守 `spec/0007`）。 */
export function describePluginPermissionLocalized(permission: string): {
  readonly label: string;
  readonly risk: PluginPermissionRiskTier;
} {
  const perm = permission.trim();
  const lower = perm.toLowerCase();
  const risk = classifyPluginPermissionRisk(perm);
  if (lower.startsWith('network:')) {
    return { label: mt('plugins.permissions.network', { target: perm.slice(8) }), risk };
  }
  if (lower.startsWith('secret:')) {
    return { label: mt('plugins.permissions.secret', { key: perm.slice(7) }), risk };
  }
  const mappedKey = PLUGIN_PERMISSION_KEY_MAP[lower];
  if (mappedKey) {
    return { label: mt(`plugins.permissions.${mappedKey}`), risk };
  }
  if (lower.startsWith('events:')) {
    return { label: mt('plugins.permissions.eventsGeneric'), risk };
  }
  return {
    label:
      risk === 'high_risk'
        ? mt('plugins.permissions.highRiskGeneric')
        : mt('plugins.permissions.standardGeneric'),
    risk,
  };
}

/** 将内部权限键翻译为按当前界面语言本地化的可读说明（遵守 `spec/0007`）。 */
export function formatPermissionLabel(perm: string): string {
  const key = perm.trim().toLowerCase();
  if (key.startsWith('net:')) return mt('market.helpers.permission.net', { host: perm.slice(4) });
  if (key.startsWith('fs:read')) return mt('market.helpers.permission.fsRead');
  if (key.startsWith('fs:write')) return mt('market.helpers.permission.fsWrite');
  if (key.startsWith('exec:')) return mt('market.helpers.permission.exec');
  if (key.startsWith('env:')) return mt('market.helpers.permission.env', { name: perm.slice(4) });
  if (key.startsWith('secret:')) {
    return mt('market.helpers.permission.secret', {
      label: formatPluginSecretKeyLabel(perm.slice(7)),
    });
  }
  if (key === 'mcp:' || key.startsWith('mcp:server')) return mt('market.helpers.permission.mcp');
  const described = describePluginPermissionLocalized(perm);
  if (described.label) return described.label;
  return perm;
}

/** 从插件声明的权限清单中提取去重后的 `secret:<key>` 凭据键列表。 */
export function extractPluginSecretKeys(permissions: readonly string[] | undefined): string[] {
  if (!permissions || permissions.length === 0) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const perm of permissions) {
    const trimmed = perm.trim();
    if (!/^secret:/i.test(trimmed)) continue;
    const key = trimmed.slice(7).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

const WELL_KNOWN_SECRET_KEYS = new Set([
  'github_token',
  'gitlab_token',
  'linear_api_key',
  'jira_api_token',
  'slack_bot_token',
  'notion_api_key',
  'openai_api_key',
  'anthropic_api_key',
  'token',
  'api_key',
  'secret',
]);

function formatSecretProviderPrefix(rawPrefix: string): string {
  const parts = rawPrefix
    .split(/[-_\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';
  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === 'github') return 'GitHub';
      if (lower === 'gitlab') return 'GitLab';
      if (lower === 'api') return 'API';
      if (lower === 'oauth') return 'OAuth';
      if (lower === 'ssh') return 'SSH';
      if (lower === 'mcp') return 'MCP';
      if (lower === 'ai') return 'AI';
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/** 将插件凭据键名格式化为面向用户的自然中文标注（遵守 `spec/0007`）。 */
export function formatPluginSecretKeyLabel(secretKey: string): string {
  const key = secretKey.trim();
  const lower = key.toLowerCase();
  if (!lower) return mt('market.helpers.secretLabels.default');
  if (WELL_KNOWN_SECRET_KEYS.has(lower)) {
    return mt(`market.helpers.secretLabels.${lower}`);
  }
  if (lower.endsWith('_api_key')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_api_key'.length));
    return prefix
      ? mt('market.helpers.secretLabels.providerApiKey', { prefix })
      : mt('market.helpers.secretLabels.api_key');
  }
  if (lower.endsWith('_token')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_token'.length));
    return prefix
      ? mt('market.helpers.secretLabels.providerToken', { prefix })
      : mt('market.helpers.secretLabels.token');
  }
  if (lower.endsWith('_secret')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_secret'.length));
    return prefix
      ? mt('market.helpers.secretLabels.providerSecret', { prefix })
      : mt('market.helpers.secretLabels.secret');
  }
  const readable = formatSecretProviderPrefix(lower);
  return readable
    ? mt('market.helpers.secretLabels.providerCredential', { prefix: readable })
    : mt('market.helpers.secretLabels.default');
}

/** 判断托管插件是否处于待确认信任状态（只读外部发现项由 `discoveryApprovalState` 单独治理）。 */
export function isUntrustedPlugin(plugin: PluginInfoDto): boolean {
  if (plugin.readonlyExternal) return false;
  return !plugin.trusted || plugin.state === 'untrusted';
}

/** 判断只读外部自动发现能力是否处于待首次确认状态（`design/0087`）。 */
export function isExternalNeedsApproval(
  readonlyExternal?: boolean,
  approvalState?: string,
): boolean {
  return Boolean(readonlyExternal) && (approvalState ?? '').trim().toLowerCase() === 'needs_approval';
}

/** 判断只读外部自动发现能力当前在幽篁侧是否处于启用状态（`design/0087`）。 */
export function isExternalCapabilityEnabled(
  approvalState: string | undefined,
  fallbackEnabled: boolean,
): boolean {
  const state = (approvalState ?? '').trim().toLowerCase();
  if (state === 'disabled_by_user' || state === 'needs_approval' || state === 'discovered') {
    return false;
  }
  if (state === 'active') return true;
  return fallbackEnabled;
}

// ==============================
// MCP 实时状态展示映射
// ==============================

/** MCP 服务实时连接与审批态对应的色点、文字颜色与状态标签。 */
export interface McpStatusMeta {
  /** 本地化状态标签。 */
  readonly label: string;
  /** 状态圆点背景样式类名。 */
  readonly dotClass: string;
  /** 状态文字颜色样式类名。 */
  readonly textClass: string;
}

/** 根据 MCP 实时快照返回语义色点与中文状态文案。 */
export function getMcpStatusMeta(server: McpServerSummaryDto): McpStatusMeta {
  if (isExternalNeedsApproval(server.readonlyExternal, server.approvalState)) {
    return {
      label: mt('market.rside.statusUntrusted'),
      dotClass: 'bg-[var(--verdor-amber)]',
      textClass: 'text-[var(--verdor-amber)]',
    };
  }
  const status = (server.status || '').trim().toLowerCase();
  if (!server.enabled || status === 'disabled') {
    return {
      label: mt('market.helpers.mcpStatus.disabled'),
      dotClass: 'bg-muted-foreground/45',
      textClass: 'text-muted-foreground',
    };
  }
  if (server.connected || status === 'connected') {
    return {
      label: mt('market.helpers.mcpStatus.connected'),
      dotClass: 'bg-primary',
      textClass: 'text-emphasis',
    };
  }
  if (status === 'connecting') {
    return {
      label: mt('market.helpers.mcpStatus.connecting'),
      dotClass: 'bg-[var(--verdor-amber)] dot-running',
      textClass: 'text-[var(--verdor-amber)]',
    };
  }
  if (status === 'error' || server.lastError) {
    return {
      label: mt('market.helpers.mcpStatus.error'),
      dotClass: 'bg-destructive',
      textClass: 'text-destructive',
    };
  }
  return {
    label: mt('market.helpers.mcpStatus.pending'),
    dotClass: 'bg-muted-foreground/60',
    textClass: 'text-muted-foreground',
  };
}

/** 格式化 MCP 传输方式中文简称。 */
export function formatMcpTransportLabel(transport: string | undefined): string {
  switch ((transport ?? '').trim().toLowerCase()) {
    case 'stdio':
      return mt('market.helpers.mcpTransport.stdio');
    case 'streamable_http':
      return mt('market.helpers.mcpTransport.streamable_http');
    case 'http':
      return mt('market.helpers.mcpTransport.http');
    case 'sse':
      return mt('market.helpers.mcpTransport.sse');
    default:
      return transport || mt('market.helpers.mcpTransport.default');
  }
}

// ==============================
// 技能来源分组与通用格式化
// ==============================

/** 已发现技能按来源作用域归类后的分组桶。 */
export interface SkillGroupBucket {
  /** 来源分组稳定标识。 */
  readonly id: string;
  /** 本地化分组标题。 */
  readonly label: string;
  /** 归属于该分组的技能列表。 */
  readonly items: readonly SkillInfo__Output[];
}

/** 将已发现技能按来源（插件与市场 / 工作区 / 全局托管 / 内置）清晰分组。 */
export function groupSkillsByOrigin(skills: readonly SkillInfo__Output[]): SkillGroupBucket[] {
  const pluginOrMarket: SkillInfo__Output[] = [];
  const workspace: SkillInfo__Output[] = [];
  const globalManaged: SkillInfo__Output[] = [];
  const builtin: SkillInfo__Output[] = [];

  for (const skill of skills) {
    const scope = (skill.scope || '').trim().toLowerCase();
    if (skill.sourcePluginId || skill.sourceMarketId || scope === 'plugin') {
      pluginOrMarket.push(skill);
    } else if (scope === 'workspace' || scope === 'project') {
      workspace.push(skill);
    } else if (scope === 'builtin' || scope === 'system') {
      builtin.push(skill);
    } else {
      globalManaged.push(skill);
    }
  }

  const buckets: SkillGroupBucket[] = [];
  if (pluginOrMarket.length > 0) {
    buckets.push({ id: 'plugin', label: mt('market.helpers.skillGroup.plugin'), items: pluginOrMarket });
  }
  if (workspace.length > 0) {
    buckets.push({ id: 'workspace', label: mt('market.helpers.skillGroup.workspace'), items: workspace });
  }
  if (globalManaged.length > 0) {
    buckets.push({ id: 'global', label: mt('market.helpers.skillGroup.global'), items: globalManaged });
  }
  if (builtin.length > 0) {
    buckets.push({ id: 'builtin', label: mt('market.helpers.skillGroup.builtin'), items: builtin });
  }
  return buckets;
}

/** 格式化技能作用域中文徽章。 */
export function formatSkillScopeLabel(skill: SkillInfo__Output): string {
  if (skill.sourceMarketId) return mt('market.helpers.skillScope.market');
  if (skill.sourcePluginId) return mt('market.helpers.skillScope.pluginNamed', { id: skill.sourcePluginId });
  const scope = (skill.scope || '').trim().toLowerCase();
  if (scope === 'workspace' || scope === 'project') return mt('market.helpers.skillScope.workspace');
  if (scope === 'builtin' || scope === 'system') return mt('market.helpers.skillScope.builtin');
  if (scope === 'plugin') return mt('market.helpers.skillScope.plugin');
  return mt('market.helpers.skillScope.global');
}

/** 格式化文件体积为人类可读文本。 */
export function formatSizeBytes(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** 格式化同步时间戳为简洁本地时间。 */
export function formatSyncTimestamp(unixMs: number | undefined): string {
  if (!unixMs || unixMs <= 0) return mt('market.helpers.syncTimestamp.never');
  try {
    return new Intl.DateTimeFormat(getActiveRendererLocale(), {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(unixMs));
  } catch {
    return mt('market.helpers.syncTimestamp.synced');
  }
}
