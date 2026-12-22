/**
 * `[Renderer]` 市场画布格式化、信任分级标签、MCP 状态解析与技能分组纯辅助模块（`design/0037`、`spec/0007`）。
 */

import {
  describePluginPermission,
  type ExternalPluginEcosystemDto,
  type MarketListingSummaryDto,
  type MarketSourceInfoDto,
  type MarketSourceKind,
  type MarketSourceScope,
  type McpServerSummaryDto,
  type PluginBundleComponentDto,
  type PluginInfoDto,
  type SkillInfo__Output,
} from '@shared/types/index';

// ==============================
// 信任等级与认证来源展示映射
// ==============================

export interface TrustTierMeta {
  readonly code: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly badgeClass: string;
}

/** 将服务端不可伪造 `trustTier`（T0–T3）映射为面向用户的白话能力与权限摘要（L0–L2 严禁露出 T0–T3 术语墙）。 */
export function getTrustTierMeta(rawTier: string | undefined): TrustTierMeta {
  const tier = (rawTier ?? '').trim().toUpperCase();
  switch (tier) {
    case 'T0':
      return {
        code: 'T0',
        label: '纯规则文档与技能',
        shortLabel: '纯规则文档',
        description: '仅包含静态技能说明与提示词文档，不执行任何本机程序或外部请求。',
        badgeClass: 'border-primary/30 bg-primary/10 text-primary',
      };
    case 'T1':
      return {
        code: 'T1',
        label: '联网受控访问',
        shortLabel: '联网访问',
        description: '通过网络接入受管远程工具服务，数据交互限于已配置的服务端点。',
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    case 'T2':
      return {
        code: 'T2',
        label: '沙箱隔离运行',
        shortLabel: '沙箱隔离',
        description: '运行在受限沙箱环境内，仅能访问经你明确授权的有限能力。',
        badgeClass: 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]',
      };
    case 'T3':
      return {
        code: 'T3',
        label: '本机运行命令',
        shortLabel: '本机运行命令',
        description: '将在当前设备上启动本机命令或脚本进程，请务必确认发布来源可信后再授权启用。',
        badgeClass: 'border-destructive/35 bg-destructive/10 text-destructive',
      };
    default:
      return {
        code: tier || 'T0',
        label: '标准扩展能力',
        shortLabel: '标准扩展',
        description: '安装前系统会自动核验文件完整性与权限清单。',
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
}

export interface MarketScopeMeta {
  readonly scope: MarketSourceScope;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly badgeClass: string;
}

/** 将市场源体系归属映射为双市场视觉徽标。 */
export function getMarketScopeMeta(rawScope: string | undefined): MarketScopeMeta {
  switch ((rawScope ?? '').trim().toLowerCase()) {
    case 'verdor_plugin':
      return {
        scope: 'verdor_plugin',
        label: 'Verdor 插件源',
        shortLabel: 'Verdor 插件',
        description: '提供幽篁原生侧边面板、沙箱扩展与工作台插件。',
        badgeClass: 'border-primary/35 bg-primary/10 text-primary',
      };
    case 'agent_plugin':
      return {
        scope: 'agent_plugin',
        label: 'Claude / Codex 插件源',
        shortLabel: 'Claude / Codex',
        description: '订阅 Claude Code 或 Codex 格式的完整插件市场（marketplace.json）。',
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    case 'agent_hub':
      return {
        scope: 'agent_hub',
        label: 'MCP / 技能生态源',
        shortLabel: 'MCP & 技能',
        description: '提供跨智能体通用的标准 MCP 工具服务与技能文档包。',
        badgeClass: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 text-[var(--verdor-lapis)]',
      };
    default:
      return {
        scope: 'hybrid',
        label: '官方聚合市场源',
        shortLabel: '官方聚合源',
        description: '同时提供 Verdor 插件扩展与通用 MCP / 技能目录。',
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
      return 'Git 市场仓库';
    case 'agent_marketplace_url':
      return '在线市场清单';
    case 'agent_marketplace_local':
      return '本地市场目录';
    case 'static_index':
      return '静态索引';
    default:
      return '标准目录服务';
  }
}

/** 判断已安装插件是否属于 Claude Code / Codex Agent 完整插件。 */
export function isAgentBundlePlugin(plugin: PluginInfoDto): boolean {
  if (plugin.origin && plugin.origin.ecosystem !== 'unspecified') {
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
    case 'manifestless':
      return '外部插件';
    case 'verdor':
      return 'Verdor';
    default:
      return '扩展';
  }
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
  if (skills > 0) parts.push(`${skills} 个技能`);
  if (commands > 0) parts.push(`${commands} 个命令`);
  if (mcps > 0) parts.push(`${mcps} 个 MCP`);
  if (agents > 0) parts.push(`${agents} 个子代理`);
  if (hooks > 0) parts.push(`${hooks} 个钩子`);
  return parts.join(' · ');
}

/** 格式化市场摘要卡片上的轻量能力组成文案（Codex 风格第三行纯文本提示）。 */
export function formatListingBundleMeta(item: MarketListingSummaryDto): string {
  const parts: string[] = [];
  if ((item.skillCount ?? 0) > 0) parts.push(`${item.skillCount} 个技能`);
  if ((item.commandCount ?? 0) > 0) parts.push(`${item.commandCount} 个命令`);
  if ((item.mcpCount ?? 0) > 0) parts.push(`${item.mcpCount} 个 MCP`);
  if ((item.agentCount ?? 0) > 0) parts.push(`${item.agentCount} 个子代理`);
  if ((item.hookCount ?? 0) > 0) parts.push(`${item.hookCount} 个钩子`);
  if (parts.length > 0) return parts.join(' · ');
  return formatListingCapabilitySummary(item);
}

/** 格式化单个插件内部组件类型的中文分组标题。 */
export function formatBundleComponentKindLabel(kind: string): string {
  switch (kind.trim().toLowerCase()) {
    case 'skill':
      return '技能';
    case 'command':
      return '斜杠命令';
    case 'mcp':
      return 'MCP 服务';
    case 'agent':
      return '子智能体';
    case 'hook':
      return '生命周期钩子';
    case 'lsp':
      return '语言服务';
    case 'app':
      return '云端连接器';
    default:
      return '扩展能力';
  }
}

/** 格式化插件内部组件的运行支持方式中文说明。 */
export function formatSupportModeLabel(mode: string | undefined): string {
  switch ((mode ?? '').trim().toLowerCase()) {
    case 'native':
      return '全引擎可用';
    case 'bridged':
      return '统一网关桥接';
    case 'native_only':
      return '原生引擎加载';
    case 'unsupported':
      return '暂未支持';
    default:
      return '随插件保留';
  }
}

/** 提取卡片底栏的白话能力与权限摘要（优先使用服务端 `providesSummary`，回退至纯中文分级说明）。 */
export function formatListingCapabilitySummary(item: MarketListingSummaryDto): string {
  const provided = (item.providesSummary ?? '').trim();
  if (provided) return provided;
  return getTrustTierMeta(item.trustTier).shortLabel;
}

export interface ParsedMcpServerEntry {
  readonly name: string;
  readonly transport: 'stdio' | 'http' | 'sse' | 'streamable_http';
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
  readonly env: Readonly<Record<string, string>>;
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
    return { ok: false, error: '请先粘贴配置 JSON 内容' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'JSON 格式有误，请检查括号与引号是否闭合' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '顶层结构应为 JSON 对象' };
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
    return { ok: false, error: '未在 JSON 中找到包含启动命令或远程地址的 MCP 服务条目' };
  }
  return { ok: true, entries };
}

export interface VerificationBadgeMeta {
  readonly label: string;
  readonly badgeClass: string;
}

/** 将认证来源标记映射为简洁中文标识。 */
export function getVerificationBadgeMeta(raw: string | undefined): VerificationBadgeMeta {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'official':
      return {
        label: '官方',
        badgeClass: 'border-primary/30 bg-primary/12 text-primary',
      };
    case 'verified':
      return {
        label: '已认证',
        badgeClass: 'border-primary/25 bg-primary/8 text-primary',
      };
    default:
      return {
        label: '社区',
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
}

/** 格式化市场分区中文名。 */
export function formatMarketSectionLabel(section: string | undefined): string {
  switch ((section ?? '').trim().toLowerCase()) {
    case 'plugins':
      return '插件扩展';
    case 'mcp_skills':
      return 'MCP 与技能';
    default:
      return '全部扩展';
  }
}

/** 格式化扩展包形态标签。 */
export function formatMarketKindLabel(kind: string | undefined): string {
  switch ((kind ?? '').trim().toLowerCase()) {
    case 'wasm_plugin':
      return '沙箱扩展';
    case 'grpc_plugin':
      return '原生扩展';
    case 'bundle_plugin':
    case 'hybrid':
      return '综合扩展';
    case 'verdor_plugin':
      return '幽篁插件';
    case 'agent_plugin':
      return 'Agent 插件';
    case 'mcp_server':
      return 'MCP 服务';
    case 'skill':
      return '技能';
    case 'skill_pack':
      return '技能包';
    default:
      return '扩展';
  }
}

/** 格式化插件运行时形态标签（用于已安装视图）。 */
export function formatRuntimeKindLabel(runtimeKind: string | undefined): string {
  switch ((runtimeKind ?? '').trim().toLowerCase()) {
    case 'builtin':
      return '内置';
    case 'go_rpc':
    case 'grpc':
      return '原生扩展';
    case 'wasm':
      return '沙箱组件';
    case 'mcp':
      return 'MCP 扩展';
    case 'assets':
      return '技能与资源包';
    case 'node':
      return 'Node 扩展';
    case 'python':
      return 'Python 扩展';
    default:
      return runtimeKind || '扩展组件';
  }
}

/** 格式化外部导入来源生态标签。 */
export function formatExternalEcosystemLabel(ecosystem: ExternalPluginEcosystemDto): string | null {
  switch (ecosystem) {
    case 'claude_code':
      return 'Claude Code 导入';
    case 'codex':
      return 'Codex 导入';
    case 'manifestless':
      return '外部导入';
    default:
      return null;
  }
}

/** 将内部权限键翻译为可读中文说明（遵守 `spec/0007`）。 */
export function formatPermissionLabel(perm: string): string {
  const key = perm.trim().toLowerCase();
  if (key.startsWith('net:')) return `网络访问（${perm.slice(4)}）`;
  if (key.startsWith('fs:read')) return '读取工作区文件';
  if (key.startsWith('fs:write')) return '修改工作区文件';
  if (key.startsWith('exec:')) return '运行本机命令';
  if (key.startsWith('env:')) return `读取环境变量（${perm.slice(4)}）`;
  if (key.startsWith('secret:')) {
    return `读取扩展专属凭据（${formatPluginSecretKeyLabel(perm.slice(7))}）`;
  }
  if (key === 'mcp:' || key.startsWith('mcp:server')) return '接入 MCP 工具服务';
  const described = describePluginPermission(perm);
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

const WELL_KNOWN_SECRET_LABELS: Readonly<Record<string, string>> = {
  github_token: 'GitHub 访问令牌',
  gitlab_token: 'GitLab 访问令牌',
  linear_api_key: 'Linear 接口密钥',
  jira_api_token: 'Jira 访问令牌',
  slack_bot_token: 'Slack 机器人令牌',
  notion_api_key: 'Notion 接口密钥',
  openai_api_key: 'OpenAI 接口密钥',
  anthropic_api_key: 'Anthropic 接口密钥',
  token: '访问令牌',
  api_key: '接口密钥',
  secret: '访问密钥',
};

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
  if (!lower) return '扩展凭据';
  const known = WELL_KNOWN_SECRET_LABELS[lower];
  if (known) return known;
  if (lower.endsWith('_api_key')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_api_key'.length));
    return prefix ? `${prefix} 接口密钥` : '接口密钥';
  }
  if (lower.endsWith('_token')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_token'.length));
    return prefix ? `${prefix} 访问令牌` : '访问令牌';
  }
  if (lower.endsWith('_secret')) {
    const prefix = formatSecretProviderPrefix(lower.slice(0, -'_secret'.length));
    return prefix ? `${prefix} 访问密钥` : '访问密钥';
  }
  const readable = formatSecretProviderPrefix(lower);
  return readable ? `${readable} 凭据` : '扩展凭据';
}

/** 判断插件是否处于待确认信任状态。 */
export function isUntrustedPlugin(plugin: PluginInfoDto): boolean {
  return !plugin.trusted || plugin.state === 'untrusted';
}

// ==============================
// MCP 实时状态展示映射
// ==============================

export interface McpStatusMeta {
  readonly label: string;
  readonly dotClass: string;
  readonly textClass: string;
}

/** 根据 MCP 实时快照返回语义色点与中文状态文案。 */
export function getMcpStatusMeta(server: McpServerSummaryDto): McpStatusMeta {
  const status = (server.status || '').trim().toLowerCase();
  if (!server.enabled || status === 'disabled') {
    return {
      label: '已停用',
      dotClass: 'bg-muted-foreground/45',
      textClass: 'text-muted-foreground',
    };
  }
  if (server.connected || status === 'connected') {
    return {
      label: '已连接',
      dotClass: 'bg-primary',
      textClass: 'text-primary',
    };
  }
  if (status === 'connecting') {
    return {
      label: '连接中',
      dotClass: 'bg-[var(--verdor-amber)] dot-running',
      textClass: 'text-[var(--verdor-amber)]',
    };
  }
  if (status === 'error' || server.lastError) {
    return {
      label: '连接异常',
      dotClass: 'bg-destructive',
      textClass: 'text-destructive',
    };
  }
  return {
    label: '待连接',
    dotClass: 'bg-muted-foreground/60',
    textClass: 'text-muted-foreground',
  };
}

/** 格式化 MCP 传输方式中文简称。 */
export function formatMcpTransportLabel(transport: string | undefined): string {
  switch ((transport ?? '').trim().toLowerCase()) {
    case 'stdio':
      return '本机命令';
    case 'streamable_http':
      return '流式 HTTP';
    case 'http':
      return '远程 HTTP';
    case 'sse':
      return 'SSE 推送';
    default:
      return transport || '标准连接';
  }
}

// ==============================
// 技能来源分组与通用格式化
// ==============================

export interface SkillGroupBucket {
  readonly id: string;
  readonly label: string;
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
    buckets.push({ id: 'plugin', label: '来自插件与市场', items: pluginOrMarket });
  }
  if (workspace.length > 0) {
    buckets.push({ id: 'workspace', label: '当前工作区', items: workspace });
  }
  if (globalManaged.length > 0) {
    buckets.push({ id: 'global', label: '全局托管', items: globalManaged });
  }
  if (builtin.length > 0) {
    buckets.push({ id: 'builtin', label: '内置技能', items: builtin });
  }
  return buckets;
}

/** 格式化技能作用域中文徽章。 */
export function formatSkillScopeLabel(skill: SkillInfo__Output): string {
  if (skill.sourceMarketId) return '市场安装';
  if (skill.sourcePluginId) return `插件 · ${skill.sourcePluginId}`;
  const scope = (skill.scope || '').trim().toLowerCase();
  if (scope === 'workspace' || scope === 'project') return '工作区';
  if (scope === 'builtin' || scope === 'system') return '内置';
  if (scope === 'plugin') return '插件';
  return '全局托管';
}

/** 格式化文件体积为人类可读文本。 */
export function formatSizeBytes(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** 格式化同步时间戳为简洁中文时间。 */
export function formatSyncTimestamp(unixMs: number | undefined): string {
  if (!unixMs || unixMs <= 0) return '尚未同步';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(unixMs));
  } catch {
    return '已同步';
  }
}
