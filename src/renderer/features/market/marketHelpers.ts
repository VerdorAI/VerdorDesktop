/**
 * `[Renderer]` 市场画布格式化、信任分级标签、MCP 状态解析与技能分组纯辅助模块（`design/0037`、`spec/0007`）。
 */

import type {
  ExternalPluginEcosystemDto,
  McpServerSummaryDto,
  PluginInfoDto,
  SkillInfo__Output,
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

/** 将服务端不可伪造 `trustTier`（T0–T3）映射为面向用户的可读中文分级与语义色。 */
export function getTrustTierMeta(rawTier: string | undefined): TrustTierMeta {
  const tier = (rawTier ?? '').trim().toUpperCase();
  switch (tier) {
    case 'T0':
      return {
        code: 'T0',
        label: 'T0 · 纯文档与技能',
        shortLabel: 'T0 文档',
        description: '仅包含静态技能说明与提示词文档，不执行任何本机程序或外部请求。',
        badgeClass: 'border-primary/30 bg-primary/10 text-primary',
      };
    case 'T1':
      return {
        code: 'T1',
        label: 'T1 · 远程受控连接',
        shortLabel: 'T1 远程',
        description: '通过网络接入受管远程工具服务，数据交互限于已配置的服务端点。',
        badgeClass: 'border-primary/30 bg-primary/10 text-primary',
      };
    case 'T2':
      return {
        code: 'T2',
        label: 'T2 · 沙箱隔离扩展',
        shortLabel: 'T2 沙箱',
        description: '运行在受限沙箱环境内，仅能访问经你明确授权的有限能力。',
        badgeClass: 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]',
      };
    case 'T3':
      return {
        code: 'T3',
        label: 'T3 · 本机进程执行',
        shortLabel: 'T3 本机执行',
        description: '将在当前设备上启动本机命令或脚本进程，请务必确认发布来源可信后再授权启用。',
        badgeClass: 'border-destructive/35 bg-destructive/10 text-destructive',
      };
    default:
      return {
        code: tier || 'T0',
        label: tier ? `${tier} · 扩展能力` : '扩展能力',
        shortLabel: tier || '扩展',
        description: '安装前系统会自动核验文件完整性与权限清单。',
        badgeClass: 'border-border bg-secondary text-muted-foreground',
      };
  }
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
      return '内置扩展';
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

/** 将内部权限键翻译为可读中文说明。 */
export function formatPermissionLabel(perm: string): string {
  const key = perm.trim().toLowerCase();
  if (key.startsWith('net:')) return `网络访问（${perm.slice(4)}）`;
  if (key.startsWith('fs:read')) return '读取工作区文件';
  if (key.startsWith('fs:write')) return '修改工作区文件';
  if (key.startsWith('exec:')) return '运行本机命令';
  if (key.startsWith('env:')) return `读取环境变量（${perm.slice(4)}）`;
  if (key.startsWith('mcp:')) return '接入 MCP 工具服务';
  if (key.startsWith('ui:')) return '扩展侧边面板界面';
  return perm;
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
