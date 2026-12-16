/**
 * `[Renderer]` 设置悬浮大卡片「插件、MCP 与指令」分组面板。
 *
 * @remarks
 * 包含四大严格隔离的异步子卡片，每张卡片具备独立的 `try/catch`、`UNIMPLEMENTED` 降级提示
 * 与 `(activeNodeKey, requestGenRef)` 单调代次防竞态守卫（`incidents/0008`）：
 * 1. `settings-row-plugins`：插件与权限信任（对接 `usePluginStore` 与 {@link PluginTrustCard}）；
 * 2. `settings-row-mcp`：MCP 工具服务连接态与按需重试（接口未暴露时诚实温和降级，绝不造假）；
 * 3. `settings-row-skills`：托管技能总览（首期严格只读总览，不渲染无后端支撑的假写开关）；
 * 4. `settings-row-global-instructions`：全局指令来源路径、字节大小、重新加载与便捷打开指引。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  normalizeSkillList,
  type ExternalPluginEcosystemDto,
  type GetConfigSummaryResponse__Output,
  type PluginInfoDto,
  type SkillInfo__Output,
} from '@shared/types/index';
import { AsyncActionButton, EmptyState, StatusIndicator } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ExternalPluginImportDialog, PluginTrustCard } from '@/features/plugins';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type ExtensionsSubTabId } from '@/stores/ui.store';
import { SettingsGroupCard, SettingsSwitch } from '../components/SettingRow';

// ==============================
// 导出属性契约与内部可选桥接类型
// ==============================

/** {@link ExtensionsSection} 组件输入属性。 */
export interface ExtensionsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

interface McpServerItem {
  readonly name: string;
  readonly transport?: string;
  readonly connected?: boolean;
  readonly status?: string;
  readonly toolCount?: number;
  readonly lastError?: string;
}

interface OptionalExtensionsClient {
  listMcpServers?: () => Promise<McpServerItem[] | { servers?: McpServerItem[] }>;
  reconnectMcpServer?: (name: string) => Promise<unknown>;
  openPath?: (targetPath: string) => Promise<unknown>;
}

// ==============================
// 私有格式化与异常降级判定辅助
// ==============================

function isUnimplementedError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /\bHTTP\s+501\b/i.test(message) ||
    /\bunknown\s+(?:service|method)\b/i.test(message)
  );
}

function formatRuntimeKindLabel(runtimeKind: string): string {
  switch (runtimeKind) {
    case 'builtin':
      return '内置插件';
    case 'go_rpc':
    case 'grpc':
      return '原生扩展';
    case 'wasm':
      return '沙箱组件';
    case 'mcp':
      return 'MCP 扩展';
    case 'assets':
      return '静态技能包';
    case 'node':
      return 'Node 扩展';
    case 'python':
      return 'Python 扩展';
    default:
      return runtimeKind || '扩展组件';
  }
}

function formatExternalEcosystemLabel(ecosystem: ExternalPluginEcosystemDto): string | null {
  switch (ecosystem) {
    case 'claude_code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'manifestless':
      return '通用导入';
    default:
      return null;
  }
}

function formatSkillScopeLabel(scope: string): string {
  const normalized = scope.trim().toLowerCase();
  if (!normalized || normalized === 'global' || normalized === 'user') return '全局托管';
  if (normalized === 'workspace' || normalized === 'project') return '工作区';
  if (normalized === 'builtin' || normalized === 'system') return '内置';
  return scope;
}

function formatInstructionSourceLabel(source: string | undefined): string {
  switch (source) {
    case 'INSTRUCTION_SOURCE_VERDOR':
      return '幽篁全局指令';
    case 'INSTRUCTION_SOURCE_AGENTS':
      return 'AGENTS.md';
    case 'INSTRUCTION_SOURCE_CLAUDE':
      return 'CLAUDE.md';
    case 'INSTRUCTION_SOURCE_NONE':
      return '未配置全局指令';
    default:
      return '默认规则来源';
  }
}

function formatByteSize(raw: string | number | undefined): string {
  const bytes = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isUntrustedPlugin(plugin: PluginInfoDto): boolean {
  return !plugin.trusted || plugin.state === 'untrusted';
}

// ==============================
// 导出插件、MCP 与指令设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「插件、MCP 与指令」分组内容面板。
 */
export const ExtensionsSection: React.FC<ExtensionsSectionProps> = ({ focusRowId }) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const activeWorkspaceRoot = useSessionStore(
    (s) => s.view.session?.workspaceRoot || s.draftWorkspaceRoot || '',
  );
  const pushToast = useUiStore((s) => s.pushToast);
  const activeTab = useUiStore((s) => s.settingsExtensionsTab);
  const setActiveTab = useUiStore((s) => s.setSettingsExtensionsTab);

  // 搜索深链命中某个子域锚点时自动切换到对应子页签
  React.useEffect(() => {
    if (!focusRowId) return;
    if (focusRowId === 'settings-row-plugins') setActiveTab('plugins');
    else if (focusRowId === 'settings-row-mcp') setActiveTab('mcp');
    else if (focusRowId === 'settings-row-skills') setActiveTab('skills');
    else if (focusRowId === 'settings-row-global-instructions') setActiveTab('instructions');
  }, [focusRowId, setActiveTab]);

  const plugins = usePluginStore((s) => s.plugins);
  const pluginsEnabled = usePluginStore((s) => s.pluginsEnabled);
  const pluginsLoading = usePluginStore((s) => s.loading);
  const pluginStoreError = usePluginStore((s) => s.lastError);
  const pluginStoreUnimplemented = usePluginStore((s) => s.unimplemented);
  const refreshPlugins = usePluginStore((s) => s.refreshPlugins);
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
  const updateImportedPlugin = usePluginStore((s) => s.updateImportedPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const capabilities = getPlatformCapabilities();
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;

  // 1. 插件与权限信任局部态
  const [pluginError, setPluginError] = React.useState<string | null>(null);
  const [pluginUnsupported, setPluginUnsupported] = React.useState(false);
  const [togglingPluginId, setTogglingPluginId] = React.useState<string | null>(null);
  const [importDialogOpen, setImportDialogOpen] = React.useState(false);
  const [updatingPluginId, setUpdatingPluginId] = React.useState<string | null>(null);
  const [pendingUpdateApprovalId, setPendingUpdateApprovalId] = React.useState<string | null>(null);
  const [confirmUninstallId, setConfirmUninstallId] = React.useState<string | null>(null);
  const [uninstallingPluginId, setUninstallingPluginId] = React.useState<string | null>(null);
  const pluginGenRef = React.useRef(0);
  const pluginToggleGenRef = React.useRef(0);
  const pluginLifecycleGenRef = React.useRef(0);

  // 2. MCP 服务局部态
  const [mcpServers, setMcpServers] = React.useState<McpServerItem[]>([]);
  const [mcpLoading, setMcpLoading] = React.useState(false);
  const [mcpError, setMcpError] = React.useState<string | null>(null);
  const [mcpUnsupported, setMcpUnsupported] = React.useState(false);
  const [mcpBridgeMissing, setMcpBridgeMissing] = React.useState(false);
  const [reconnectingMcpName, setReconnectingMcpName] = React.useState<string | null>(null);
  const mcpGenRef = React.useRef(0);
  const mcpReconnectGenRef = React.useRef(0);

  // 3. 托管技能只读总览局部态
  const [skills, setSkills] = React.useState<SkillInfo__Output[]>([]);
  const [skillsLoading, setSkillsLoading] = React.useState(false);
  const [skillsError, setSkillsError] = React.useState<string | null>(null);
  const [skillsUnsupported, setSkillsUnsupported] = React.useState(false);
  const skillsGenRef = React.useRef(0);

  // 4. 全局指令局部态
  const [globalInstruction, setGlobalInstruction] =
    React.useState<GetConfigSummaryResponse__Output['globalInstruction']>(null);
  const [instructionLoading, setInstructionLoading] = React.useState(false);
  const [instructionError, setInstructionError] = React.useState<string | null>(null);
  const [instructionUnsupported, setInstructionUnsupported] = React.useState(false);
  const [copiedPath, setCopiedPath] = React.useState(false);
  const instructionGenRef = React.useRef(0);

  // ---- 子任务 1：加载插件清单 ----
  const loadPlugins = React.useCallback(async () => {
    const client = getVerdorClient();
    const gen = ++pluginGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setPluginError(null);

    if (typeof client.listPlugins !== 'function') {
      setPluginUnsupported(true);
      return;
    }

    setPluginUnsupported(false);
    try {
      await refreshPlugins(activeWorkspaceRoot);
      if (pluginGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
    } catch (err) {
      if (pluginGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      if (isUnimplementedError(err)) {
        setPluginUnsupported(true);
      } else {
        setPluginError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [activeWorkspaceRoot, refreshPlugins]);

  // ---- 子任务 2：加载 MCP 服务列表 ----
  const loadMcpServers = React.useCallback(async () => {
    const client = getVerdorClient() as ReturnType<typeof getVerdorClient> &
      OptionalExtensionsClient;
    const gen = ++mcpGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;

    if (typeof client.listMcpServers !== 'function') {
      setMcpBridgeMissing(true);
      setMcpUnsupported(false);
      setMcpError(null);
      setMcpServers([]);
      setMcpLoading(false);
      return;
    }

    setMcpBridgeMissing(false);
    setMcpUnsupported(false);
    setMcpError(null);
    setMcpLoading(true);
    try {
      const raw = (await client.listMcpServers()) as
        | McpServerItem[]
        | { servers?: McpServerItem[] };
      if (mcpGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.servers) ? raw.servers : [];
      setMcpServers(list);
    } catch (err) {
      if (mcpGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      if (isUnimplementedError(err)) {
        setMcpUnsupported(true);
      } else {
        setMcpError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mcpGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setMcpLoading(false);
      }
    }
  }, []);

  // ---- 子任务 3：加载托管技能只读列表 ----
  const loadSkills = React.useCallback(async () => {
    const client = getVerdorClient();
    const gen = ++skillsGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;

    setSkillsUnsupported(false);
    setSkillsError(null);
    setSkillsLoading(true);
    try {
      const raw = await client.listSkills(activeWorkspaceRoot);
      if (skillsGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSkills(normalizeSkillList(raw));
    } catch (err) {
      if (skillsGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      if (isUnimplementedError(err)) {
        setSkillsUnsupported(true);
      } else {
        setSkillsError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (skillsGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setSkillsLoading(false);
      }
    }
  }, [activeWorkspaceRoot]);

  // ---- 子任务 4：加载全局指令摘要 ----
  const loadGlobalInstruction = React.useCallback(
    async (notifyOnSuccess = false) => {
      const client = getVerdorClient();
      const gen = ++instructionGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;

      setInstructionUnsupported(false);
      setInstructionError(null);
      setInstructionLoading(true);
      try {
        const summary = await client.getConfigSummary();
        if (instructionGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
          return;
        }
        setGlobalInstruction(summary?.globalInstruction ?? null);
        if (notifyOnSuccess) {
          pushToast('已重新加载全局指令摘要');
        }
      } catch (err) {
        if (instructionGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
          return;
        }
        if (isUnimplementedError(err)) {
          setInstructionUnsupported(true);
        } else {
          setInstructionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (
          instructionGenRef.current === gen &&
          activeNodeKeyRef.current === expectedNodeKey
        ) {
          setInstructionLoading(false);
        }
      }
    },
    [pushToast],
  );

  // 节点或工作区变化时各自独立触发刷新，并在清理阶段递增值作废在途回包
  React.useEffect(() => {
    void loadPlugins();
    void loadMcpServers();
    void loadSkills();
    void loadGlobalInstruction(false);

    return () => {
      pluginGenRef.current += 1;
      mcpGenRef.current += 1;
      skillsGenRef.current += 1;
      instructionGenRef.current += 1;
    };
  }, [nodeKey, loadPlugins, loadMcpServers, loadSkills, loadGlobalInstruction]);

  const handleToggleTrustedPlugin = React.useCallback(
    async (plugin: PluginInfoDto, nextEnabled: boolean) => {
      if (togglingPluginId !== null) return;
      const preservedPermissions = [...plugin.grantedPermissions];
      if (plugin.permissions.length > 0 && preservedPermissions.length === 0) {
        setPluginError('该插件已授权限记录为空，为避免自动扩大授权，请重新确认信任权限。');
        return;
      }

      const gen = ++pluginGenRef.current;
      const toggleGen = ++pluginToggleGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setTogglingPluginId(plugin.pluginId);
      setPluginError(null);

      try {
        await setPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: nextEnabled,
          grantedPermissions: preservedPermissions,
        });
        if (pluginGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        pushToast(
          nextEnabled
            ? `已启用插件「${plugin.displayName || plugin.pluginId}」`
            : `已停用插件「${plugin.displayName || plugin.pluginId}」`,
        );
      } catch (err) {
        if (pluginGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        if (isUnimplementedError(err)) {
          setPluginUnsupported(true);
        } else {
          setPluginError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (pluginToggleGenRef.current === toggleGen) {
          setTogglingPluginId(null);
        }
      }
    },
    [pushToast, setPluginTrust, togglingPluginId],
  );

  const handleUpdateImportedPlugin = React.useCallback(
    async (plugin: PluginInfoDto, approveExecution = false) => {
      if (updatingPluginId || uninstallingPluginId) return;
      const lifecycleGen = ++pluginLifecycleGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setUpdatingPluginId(plugin.pluginId);
      setPluginError(null);
      try {
        const checkRes = await updateImportedPlugin({
          pluginId: plugin.pluginId,
          checkOnly: !approveExecution,
          approveExecution,
        });
        if (
          pluginLifecycleGenRef.current !== lifecycleGen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        if (checkRes.updated) {
          setPendingUpdateApprovalId(null);
          pushToast(`已更新插件「${plugin.displayName || plugin.pluginId}」`);
          void loadMcpServers();
          void loadSkills();
          return;
        }
        if (!checkRes.updateAvailable) {
          setPendingUpdateApprovalId(null);
          pushToast(`插件「${plugin.displayName || plugin.pluginId}」已是最新版本`);
          return;
        }
        const missingEnv =
          checkRes.inspection?.envRequirements.filter((item) => item.required && !item.isSet) ?? [];
        if (missingEnv.length > 0) {
          const missingNames = missingEnv.map((item) => item.name).join('、');
          setPluginError(`插件更新需要补充环境变量：${missingNames}`);
          return;
        }
        if (checkRes.inspection?.requiresExecutionApproval && !approveExecution) {
          setPendingUpdateApprovalId(plugin.pluginId);
          return;
        }
        const applyRes = await updateImportedPlugin({
          pluginId: plugin.pluginId,
          checkOnly: false,
          approveExecution,
        });
        if (
          pluginLifecycleGenRef.current !== lifecycleGen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        if (applyRes.updated) {
          setPendingUpdateApprovalId(null);
          pushToast(`已更新插件「${plugin.displayName || plugin.pluginId}」`);
          void loadMcpServers();
          void loadSkills();
        }
      } catch (err) {
        if (
          pluginLifecycleGenRef.current !== lifecycleGen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        if (isUnimplementedError(err)) {
          setPluginUnsupported(true);
        } else {
          setPluginError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (pluginLifecycleGenRef.current === lifecycleGen) {
          setUpdatingPluginId(null);
        }
      }
    },
    [
      loadMcpServers,
      loadSkills,
      pushToast,
      uninstallingPluginId,
      updateImportedPlugin,
      updatingPluginId,
    ],
  );

  const handleUninstallPlugin = React.useCallback(
    async (plugin: PluginInfoDto) => {
      if (uninstallingPluginId || updatingPluginId) return;
      const lifecycleGen = ++pluginLifecycleGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setUninstallingPluginId(plugin.pluginId);
      setPluginError(null);
      try {
        const res = await uninstallPlugin({ pluginId: plugin.pluginId, purgeData: false });
        if (
          pluginLifecycleGenRef.current !== lifecycleGen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        setConfirmUninstallId(null);
        if (res.removed) {
          pushToast(`已卸载插件「${plugin.displayName || plugin.pluginId}」`);
          void loadMcpServers();
          void loadSkills();
        }
      } catch (err) {
        if (
          pluginLifecycleGenRef.current !== lifecycleGen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        if (isUnimplementedError(err)) {
          setPluginUnsupported(true);
        } else {
          setPluginError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (pluginLifecycleGenRef.current === lifecycleGen) {
          setUninstallingPluginId(null);
        }
      }
    },
    [
      loadMcpServers,
      loadSkills,
      pushToast,
      uninstallPlugin,
      uninstallingPluginId,
      updatingPluginId,
    ],
  );

  const handleReconnectMcp = React.useCallback(
    async (serverName: string) => {
      const client = getVerdorClient() as ReturnType<typeof getVerdorClient> &
        OptionalExtensionsClient;
      const canReconnect = typeof client.reconnectMcpServer === 'function';
      const gen = ++mcpGenRef.current;
      const reconnectGen = ++mcpReconnectGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setReconnectingMcpName(serverName);
      setMcpError(null);

      try {
        if (canReconnect) {
          await client.reconnectMcpServer!(serverName);
          if (mcpGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
          await loadMcpServers();
          if (mcpReconnectGenRef.current !== reconnectGen || activeNodeKeyRef.current !== expectedNodeKey) return;
          pushToast(`已请求重新连接 MCP 服务「${serverName}」`);
        } else {
          await loadMcpServers();
          if (mcpReconnectGenRef.current !== reconnectGen || activeNodeKeyRef.current !== expectedNodeKey) return;
          pushToast(`已刷新 MCP 服务「${serverName}」状态`);
        }
      } catch (err) {
        if (mcpGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        setMcpError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mcpReconnectGenRef.current === reconnectGen) {
          setReconnectingMcpName(null);
        }
      }
    },
    [loadMcpServers, pushToast],
  );

  const handleOpenInstructionPath = React.useCallback(async () => {
    const targetPath = globalInstruction?.path?.trim();
    if (!targetPath) return;
    const client = getVerdorClient() as ReturnType<typeof getVerdorClient> &
      OptionalExtensionsClient;
    if (typeof client.openPath === 'function') {
      try {
        await client.openPath(targetPath);
        return;
      } catch (err) {
        pushToast(
          `打开文件失败：${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
        return;
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(targetPath);
        setCopiedPath(true);
        pushToast('已复制全局指令路径，可在系统编辑器中打开编辑');
        window.setTimeout(() => setCopiedPath(false), 1800);
      } catch {
        pushToast('未能自动复制路径，请手动选中下方路径文本', 'warning');
      }
    }
  }, [globalInstruction?.path, pushToast]);

  const untrustedPlugins = React.useMemo(
    () => plugins.filter((p) => isUntrustedPlugin(p)),
    [plugins],
  );
  const trustedPlugins = React.useMemo(
    () => plugins.filter((p) => !isUntrustedPlugin(p)),
    [plugins],
  );

  const runtimeClient = getVerdorClient() as ReturnType<typeof getVerdorClient> &
    OptionalExtensionsClient;
  const canOpenSystemPath =
    capabilities.runtime === 'electron' && typeof runtimeClient.openPath === 'function';

  const subTabs: ReadonlyArray<{
    readonly id: ExtensionsSubTabId;
    readonly label: string;
    readonly count?: number;
    readonly alertDot?: boolean;
  }> = [
    {
      id: 'plugins',
      label: '插件',
      count: plugins.length,
      alertDot: untrustedPlugins.length > 0,
    },
    { id: 'mcp', label: 'MCP 服务', count: mcpServers.length },
    { id: 'skills', label: '托管技能', count: skills.length },
    { id: 'instructions', label: '全局指令' },
  ];

  const instructionPreviewContent = React.useMemo(() => {
    const ext = globalInstruction as
      | (GetConfigSummaryResponse__Output['globalInstruction'] & {
          readonly content?: string;
          readonly preview?: string;
        })
      | null
      | undefined;
    const raw = ext?.content ?? ext?.preview;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw : null;
  }, [globalInstruction]);

  return (
    <div data-slot="settings-section-extensions" className="space-y-4">
      {/* 顶部 4 页签分段子导航（对应 design/0045 减压拆分） */}
      <div
        role="tablist"
        aria-label="扩展与指令分类"
        data-slot="settings-extensions-subtabs"
        className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4"
      >
        {subTabs.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-slot={`settings-extensions-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2.5 text-[12.5px] tx-fast cursor-pointer',
                isSelected
                  ? 'bg-card font-medium text-foreground shadow-2xs ring-1 ring-border/70'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="truncate">{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 ? (
                <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                  {tab.count}
                </span>
              ) : null}
              {tab.alertDot ? (
                <span
                  aria-label="存在待确认信任插件"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 1. 插件与权限信任 */}
      {activeTab === 'plugins' ? (
      <SettingsGroupCard
        rowId="settings-row-plugins"
        focused={focusRowId === 'settings-row-plugins'}
        dataSlot="settings-extensions-plugins-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Puzzle className="size-4 text-primary" strokeWidth={1.75} />
            <span>插件与权限信任</span>
            {untrustedPlugins.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-[11px] font-medium text-amber">
                <ShieldAlert className="size-3" strokeWidth={1.75} />
                <span>{untrustedPlugins.length} 项待确认信任</span>
              </span>
            ) : null}
          </span>
        }
        description="管理已安装插件的启停状态，并审核工作区随仓插件的权限与哈希指纹。"
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="settings-import-external-plugin-btn"
              onClick={() => setImportDialogOpen(true)}
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              <span>导入外部插件</span>
            </Button>
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={pluginsLoading}
              loadingText="刷新中…"
              onClick={loadPlugins}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>刷新</span>
            </AsyncActionButton>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          {pluginUnsupported || pluginStoreUnimplemented ? (
            <div
              role="status"
              data-slot="settings-plugins-unsupported"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>当前连接的设备服务版本暂不支持插件治理，升级设备服务后即可管理插件。</span>
            </div>
          ) : !pluginsEnabled ? (
            <div
              role="status"
              data-slot="settings-plugins-disabled"
              className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground"
            >
              当前设备已关闭插件加载功能，如需使用请在设备配置中启用插件宿主。
            </div>
          ) : (
            <>
              {pluginError || pluginStoreError ? (
                <div
                  role="alert"
                  className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
                >
                  <div className="font-medium text-destructive">插件状态操作失败</div>
                  <details className="text-[11.5px] text-muted-foreground">
                    <summary className="cursor-pointer select-none hover:text-foreground">
                      查看详情
                    </summary>
                    <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                      {presentError(pluginError || pluginStoreError).message}
                    </pre>
                  </details>
                </div>
              ) : null}

              {pluginsLoading && plugins.length === 0 ? (
                <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
                  <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
                  <span>正在读取已安装插件…</span>
                </div>
              ) : plugins.length === 0 ? (
                <EmptyState
                  compact
                  bordered
                  title="尚未发现已安装插件"
                  description="安装全局扩展或在当前工作区放入插件后，可在此统一审核权限与启停。"
                />
              ) : (
                <div className="space-y-3">
                  {/* 待确认信任的工作区插件 */}
                  {untrustedPlugins.length > 0 ? (
                    <div className="space-y-2.5" data-slot="settings-untrusted-plugins-list">
                      {untrustedPlugins.map((plugin) => (
                        <PluginTrustCard key={plugin.pluginId} plugin={plugin} />
                      ))}
                    </div>
                  ) : null}

                  {/* 已信任插件清单 */}
                  {trustedPlugins.length > 0 ? (
                    <div
                      data-slot="settings-trusted-plugins-list"
                      className="divide-y divide-border rounded-lg border border-border bg-background/50"
                    >
                      {trustedPlugins.map((plugin) => {
                        const busy = togglingPluginId === plugin.pluginId;
                        const updating = updatingPluginId === plugin.pluginId;
                        const uninstalling = uninstallingPluginId === plugin.pluginId;
                        const rowLocked =
                          busy ||
                          togglingPluginId !== null ||
                          updatingPluginId !== null ||
                          uninstallingPluginId !== null;
                        const originLabel = plugin.origin
                          ? formatExternalEcosystemLabel(plugin.origin.ecosystem)
                          : null;
                        const canManageLifecycle =
                          plugin.source === 'global' && Boolean(plugin.origin);
                        const awaitingUpdateApproval =
                          pendingUpdateApprovalId === plugin.pluginId;
                        const awaitingUninstallConfirm =
                          confirmUninstallId === plugin.pluginId;
                        return (
                          <div
                            key={plugin.pluginId}
                            data-slot="settings-plugin-row"
                            data-plugin-id={plugin.pluginId}
                            className="space-y-2.5 px-3.5 py-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13.5px] font-medium text-foreground">
                                    {plugin.displayName || plugin.pluginId}
                                  </span>
                                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                    {formatRuntimeKindLabel(plugin.runtimeKind)}
                                  </span>
                                  {originLabel ? (
                                    <span className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                                      {originLabel}
                                    </span>
                                  ) : null}
                                  {plugin.version ? (
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      v{plugin.version}
                                    </span>
                                  ) : null}
                                  {plugin.requiresPermissionReview &&
                                  plugin.pendingSensitivePermissions.length > 0 ? (
                                    <span
                                      data-slot={`settings-plugin-review-badge-${plugin.pluginId}`}
                                      className="inline-flex items-center gap-1 rounded border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                                    >
                                      <ShieldAlert className="size-3" strokeWidth={1.75} />
                                      <span>
                                        待确认新增权限（{plugin.pendingSensitivePermissions.length}）
                                      </span>
                                    </span>
                                  ) : null}
                                </div>
                                {plugin.description ? (
                                  <p className="text-[12px] text-muted-foreground">
                                    {plugin.description}
                                  </p>
                                ) : null}
                                {plugin.lastError ? (
                                  <details className="text-[11.5px] text-muted-foreground">
                                    <summary className="cursor-pointer select-none text-destructive hover:underline">
                                      最近运行异常 · 查看详情
                                    </summary>
                                    <pre className="mt-1 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-card p-2 font-mono text-[11px] text-muted-foreground">
                                      {presentError(plugin.lastError).message}
                                    </pre>
                                  </details>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                {canManageLifecycle ? (
                                  <>
                                    <AsyncActionButton
                                      variant="ghost"
                                      size="sm"
                                      loading={updating}
                                      loadingText="检查中…"
                                      disabled={rowLocked && !updating}
                                      data-slot={`settings-plugin-update-${plugin.pluginId}`}
                                      onClick={() => handleUpdateImportedPlugin(plugin, false)}
                                    >
                                      <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                                      <span>检查更新</span>
                                    </AsyncActionButton>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={rowLocked}
                                      data-slot={`settings-plugin-uninstall-${plugin.pluginId}`}
                                      className="text-muted-foreground hover:text-destructive"
                                      onClick={() =>
                                        setConfirmUninstallId((curr) =>
                                          curr === plugin.pluginId ? null : plugin.pluginId,
                                        )
                                      }
                                    >
                                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                                      <span>卸载</span>
                                    </Button>
                                  </>
                                ) : null}
                                <SettingsSwitch
                                  checked={plugin.enabled}
                                  disabled={rowLocked}
                                  ariaLabel={`切换插件 ${plugin.displayName || plugin.pluginId} 启用状态`}
                                  dataSlot={`settings-plugin-switch-${plugin.pluginId}`}
                                  onCheckedChange={(next) =>
                                    void handleToggleTrustedPlugin(plugin, next)
                                  }
                                />
                              </div>
                            </div>

                            {plugin.requiresPermissionReview &&
                            plugin.pendingSensitivePermissions.length > 0 ? (
                              <PluginTrustCard plugin={plugin} />
                            ) : null}

                            {awaitingUpdateApproval ? (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground">
                                <span>
                                  检测到新版本，且包含将在本机运行的扩展工具服务，确认授权后继续更新。
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={updating}
                                    onClick={() => setPendingUpdateApprovalId(null)}
                                  >
                                    取消
                                  </Button>
                                  <AsyncActionButton
                                    size="sm"
                                    loading={updating}
                                    loadingText="更新中…"
                                    onClick={() => handleUpdateImportedPlugin(plugin, true)}
                                  >
                                    确认更新
                                  </AsyncActionButton>
                                </div>
                              </div>
                            ) : null}

                            {awaitingUninstallConfirm ? (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-foreground">
                                <span>
                                  确定卸载全局插件「{plugin.displayName || plugin.pluginId}」？原生态目录文件不会被修改。
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={uninstalling}
                                    onClick={() => setConfirmUninstallId(null)}
                                  >
                                    取消
                                  </Button>
                                  <AsyncActionButton
                                    size="sm"
                                    variant="destructive"
                                    loading={uninstalling}
                                    loadingText="卸载中…"
                                    data-slot={`settings-plugin-confirm-uninstall-${plugin.pluginId}`}
                                    onClick={() => handleUninstallPlugin(plugin)}
                                  >
                                    确认卸载
                                  </AsyncActionButton>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>
      </SettingsGroupCard>
      ) : null}

      {/* 2. MCP 服务 */}
      {activeTab === 'mcp' ? (
      <SettingsGroupCard
        rowId="settings-row-mcp"
        focused={focusRowId === 'settings-row-mcp'}
        dataSlot="settings-extensions-mcp-card"
        title={
          <span className="inline-flex items-center gap-2">
            <AiBrandIcon brand="mcp" variant="mono" size={16} className="text-primary" />
            <span>MCP 服务</span>
          </span>
        }
        description="查看当前设备已接入的 MCP 工具服务连通状态与可用工具数量。"
        headerRight={
          !mcpBridgeMissing ? (
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={mcpLoading}
              loadingText="刷新中…"
              onClick={loadMcpServers}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>刷新</span>
            </AsyncActionButton>
          ) : null
        }
      >
        <div className="p-4">
          {mcpBridgeMissing ? (
            <div
              role="status"
              data-slot="settings-mcp-bridge-unavailable"
              className="rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted-foreground"
            >
              当前连接尚未开放 MCP 服务列表视图，可通过命令面板或设备终端配置与管理 MCP 工具服务。
            </div>
          ) : mcpUnsupported ? (
            <div
              role="status"
              data-slot="settings-mcp-unsupported"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>当前连接的设备服务版本暂不支持查询 MCP 服务列表，升级后即可查看。</span>
            </div>
          ) : mcpError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">暂时无法获取 MCP 服务状态</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadMcpServers()}
                >
                  重试
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  查看详情
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(mcpError).message}
                </pre>
              </details>
            </div>
          ) : mcpLoading && mcpServers.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>正在检查 MCP 服务连接状态…</span>
            </div>
          ) : mcpServers.length === 0 ? (
            <EmptyState
              compact
              bordered
              title="尚未配置 MCP 服务"
              description="在设备配置中接入外部 MCP 工具服务后，将在此展示连通状态与工具计数。"
            />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border bg-background/50">
              {mcpServers.map((server) => {
                const isConnected =
                  server.connected === true || server.status?.toLowerCase() === 'connected';
                const reconnecting = reconnectingMcpName === server.name;
                return (
                  <div
                    key={server.name}
                    data-slot="settings-mcp-row"
                    className="space-y-1.5 px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusIndicator status={isConnected ? 'connected' : 'idle'} />
                          <span className="text-[13.5px] font-medium text-foreground">
                            {server.name}
                          </span>
                          {server.transport ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                              {server.transport}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[12px] text-muted-foreground">
                          {isConnected ? '已连接' : '已断开'}
                          {typeof server.toolCount === 'number'
                            ? ` · ${server.toolCount} 个可用工具`
                            : ''}
                        </div>
                      </div>

                      {!isConnected ? (
                        <AsyncActionButton
                          variant="outline"
                          size="sm"
                          loading={reconnecting}
                          loadingText={
                            typeof (getVerdorClient() as OptionalExtensionsClient)
                              .reconnectMcpServer === 'function'
                              ? '重试中…'
                              : '刷新中…'
                          }
                          onClick={() => handleReconnectMcp(server.name)}
                        >
                          <RefreshCw className="size-3.5" strokeWidth={1.75} />
                          <span>
                            {typeof (getVerdorClient() as OptionalExtensionsClient)
                              .reconnectMcpServer === 'function'
                              ? '重试连接'
                              : '刷新状态'}
                          </span>
                        </AsyncActionButton>
                      ) : null}
                    </div>

                    {server.lastError ? (
                      <details className="text-[11.5px] text-muted-foreground">
                        <summary className="cursor-pointer select-none hover:text-foreground">
                          查看最近错误摘要
                        </summary>
                        <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-card p-2 font-mono text-[11px]">
                          {presentError(server.lastError).message}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SettingsGroupCard>
      ) : null}

      {/* 3. 托管技能总览（首期严格只读，不渲染无后端支撑的假写开关） */}
      {activeTab === 'skills' ? (
      <SettingsGroupCard
        rowId="settings-row-skills"
        focused={focusRowId === 'settings-row-skills'}
        dataSlot="settings-extensions-skills-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Sparkles className="size-4 text-primary" strokeWidth={1.75} />
            <span>托管技能总览</span>
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
              只读总览
            </span>
          </span>
        }
        description="展示当前设备已发现并可按需注入给智能体的技能清单；具体会话内技能启停可在对话输入栏调节。"
        headerRight={
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={skillsLoading}
            loadingText="刷新中…"
            onClick={loadSkills}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>刷新</span>
          </AsyncActionButton>
        }
      >
        <div className="p-4">
          {skillsUnsupported ? (
            <div
              role="status"
              data-slot="settings-skills-unsupported"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>当前连接的设备服务版本暂不支持托管技能发现，升级后即可查看。</span>
            </div>
          ) : skillsError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">暂时无法读取托管技能列表</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSkills()}
                >
                  重试
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  查看详情
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(skillsError).message}
                </pre>
              </details>
            </div>
          ) : skillsLoading && skills.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>正在读取可用托管技能…</span>
            </div>
          ) : skills.length === 0 ? (
            <EmptyState
              compact
              bordered
              title="尚未发现托管技能"
              description="在全局技能目录或当前项目工作区添加技能说明文件后，刷新即可在此查看。"
            />
          ) : (
            <div
              data-slot="settings-skills-readonly-list"
              className="divide-y divide-border rounded-lg border border-border bg-background/50"
            >
              {skills.map((skill) => (
                <div
                  key={`${skill.scope}:${skill.name}:${skill.path}`}
                  data-slot="settings-skill-row"
                  className="space-y-1 px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <BookOpen
                        className="size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={1.75}
                      />
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {skill.name || '未命名技能'}
                      </span>
                    </div>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {formatSkillScopeLabel(skill.scope)}
                    </span>
                  </div>
                  {skill.description ? (
                    <p className="text-[12px] leading-relaxed text-muted-foreground">
                      {skill.description}
                    </p>
                  ) : null}
                  {skill.path ? (
                    <div
                      className="truncate font-mono text-[11px] text-muted-foreground/80"
                      title={skill.path}
                    >
                      {skill.path}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsGroupCard>
      ) : null}

      {/* 4. 全局指令 */}
      {activeTab === 'instructions' ? (
      <SettingsGroupCard
        rowId="settings-row-global-instructions"
        focused={focusRowId === 'settings-row-global-instructions'}
        dataSlot="settings-extensions-instructions-card"
        title={
          <span className="inline-flex items-center gap-2">
            <FileText className="size-4 text-primary" strokeWidth={1.75} />
            <span>全局指令</span>
          </span>
        }
        description="查看当前设备生效的全局指令规则文件来源路径与内容摘要。"
        headerRight={
          <div className="flex items-center gap-1.5">
            {globalInstruction?.path ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="settings-global-instruction-open-btn"
                onClick={() => void handleOpenInstructionPath()}
              >
                {canOpenSystemPath ? (
                  <>
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                    <span>在系统编辑器打开</span>
                  </>
                ) : copiedPath ? (
                  <>
                    <Check className="size-3.5 text-primary" strokeWidth={1.75} />
                    <span>已复制路径</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" strokeWidth={1.75} />
                    <span>复制路径</span>
                  </>
                )}
              </Button>
            ) : null}
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={instructionLoading}
              loadingText="加载中…"
              data-slot="settings-global-instruction-reload-btn"
              onClick={() => loadGlobalInstruction(true)}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>重新加载</span>
            </AsyncActionButton>
          </div>
        }
      >
        <div className="p-4">
          {instructionUnsupported ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>当前连接的设备服务版本暂不支持全局指令摘要查询。</span>
            </div>
          ) : instructionError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">暂时无法读取全局指令信息</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadGlobalInstruction(false)}
                >
                  重试
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  查看详情
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(instructionError).message}
                </pre>
              </details>
            </div>
          ) : instructionLoading && !globalInstruction ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>正在读取全局指令摘要…</span>
            </div>
          ) : !globalInstruction ||
            globalInstruction.source === 'INSTRUCTION_SOURCE_NONE' ||
            !globalInstruction.path ? (
            <EmptyState
              compact
              bordered
              title="尚未配置全局指令文件"
              description="在设备配置目录中创建全局指令规则文件后，点击右上角「重新加载」即可生效。"
            />
          ) : (
            <div
              data-slot="settings-global-instruction-summary"
              className="space-y-2.5 rounded-lg border border-border bg-background/50 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  {formatInstructionSourceLabel(globalInstruction.source)}
                </span>
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular text-muted-foreground">
                  {formatByteSize(globalInstruction.byteSize)}
                </span>
              </div>

              <div
                className="truncate rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-[12px] text-foreground select-text"
                title={globalInstruction.path}
              >
                {globalInstruction.path}
              </div>

              {instructionPreviewContent ? (
                <pre
                  data-slot="settings-global-instruction-preview"
                  className="max-h-[240px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed text-foreground/90 select-text"
                >
                  {instructionPreviewContent}
                </pre>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                {globalInstruction.sha256 ? (
                  <span className="font-mono">
                    摘要指纹：{globalInstruction.sha256.slice(0, 12)}…
                  </span>
                ) : (
                  <span>已加载最新规则文件</span>
                )}
                <span className={cn(!canOpenSystemPath && 'text-muted-foreground')}>
                  {capabilities.runtime === 'electron' && !canOpenSystemPath
                    ? '复制路径后在系统编辑器中修改并点击「重新加载」'
                    : '修改规则文件后点击「重新加载」立即同步'}
                </span>
              </div>
            </div>
          )}
        </div>
      </SettingsGroupCard>
      ) : null}

      <ExternalPluginImportDialog
        open={importDialogOpen}
        onOpenChange={setImportDialogOpen}
        onInstalled={() => {
          void loadPlugins();
          void loadMcpServers();
          void loadSkills();
        }}
      />
    </div>
  );
};
ExtensionsSection.displayName = 'ExtensionsSection';
