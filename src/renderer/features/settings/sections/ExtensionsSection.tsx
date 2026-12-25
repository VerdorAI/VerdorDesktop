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
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ExternalPluginImportDialog, PluginTrustCard } from '@/features/plugins';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { formatLocalFileActionError, useCanOpenLocalFiles } from '@/lib/localFileActions';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type ExtensionsSubTabId } from '@/stores/ui.store';
import { SettingsGroupCard, SettingsSwitch } from '../components/SettingRow';
import type { SettingsTranslator } from '../searchIndex';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';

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

function formatRuntimeKindLabel(runtimeKind: string, t: SettingsTranslator): string {
  switch (runtimeKind) {
    case 'builtin':
      return t('sections.extensions.runtimeKind.builtin');
    case 'go_rpc':
    case 'grpc':
      return t('sections.extensions.runtimeKind.native');
    case 'wasm':
      return t('sections.extensions.runtimeKind.wasm');
    case 'mcp':
      return t('sections.extensions.runtimeKind.mcp');
    case 'assets':
      return t('sections.extensions.runtimeKind.assets');
    case 'node':
      return t('sections.extensions.runtimeKind.node');
    case 'python':
      return t('sections.extensions.runtimeKind.python');
    default:
      return runtimeKind || t('sections.extensions.runtimeKind.fallback');
  }
}

function formatExternalEcosystemLabel(
  ecosystem: ExternalPluginEcosystemDto,
  t: SettingsTranslator,
): string | null {
  switch (ecosystem) {
    case 'claude_code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'manifestless':
      return t('sections.extensions.ecosystem.manifestless');
    default:
      return null;
  }
}

function formatSkillScopeLabel(scope: string, t: SettingsTranslator): string {
  const normalized = scope.trim().toLowerCase();
  if (!normalized || normalized === 'global' || normalized === 'user') {
    return t('sections.extensions.skillScope.global');
  }
  if (normalized === 'workspace' || normalized === 'project') {
    return t('sections.extensions.skillScope.workspace');
  }
  if (normalized === 'builtin' || normalized === 'system') {
    return t('sections.extensions.skillScope.builtin');
  }
  return scope;
}

function formatInstructionSourceLabel(source: string | undefined, t: SettingsTranslator): string {
  switch (source) {
    case 'INSTRUCTION_SOURCE_VERDOR':
      return t('sections.extensions.instructionSource.verdor');
    case 'INSTRUCTION_SOURCE_AGENTS':
      return 'AGENTS.md';
    case 'INSTRUCTION_SOURCE_CLAUDE':
      return 'CLAUDE.md';
    case 'INSTRUCTION_SOURCE_NONE':
      return t('sections.extensions.instructionSource.none');
    default:
      return t('sections.extensions.instructionSource.default');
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
  const { t } = useAppTranslation('settings');
  const { targetNodeId, nodeKey } = useSettingsTargetDevice();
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
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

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
    const targetId = targetNodeIdRef.current;
    const client = getSettingsScopedClient(targetId);
    const gen = ++pluginGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setPluginError(null);

    if (typeof client.listPlugins !== 'function') {
      setPluginUnsupported(true);
      return;
    }

    setPluginUnsupported(false);
    try {
      await refreshPlugins(activeWorkspaceRoot, targetId ?? undefined);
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
    const client = getSettingsScopedClient(targetNodeIdRef.current) as ReturnType<
      typeof getVerdorClient
    > &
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
    const client = getSettingsScopedClient(targetNodeIdRef.current);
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
      const client = getSettingsScopedClient(targetNodeIdRef.current);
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
          pushToast(t('sections.extensions.instructions.toasts.reloaded'));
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
    [pushToast, t],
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
      // Daemon v2 已彻底废止空列表全授：无论是否授予敏感权限，均原样透传已授权限并允许随时启停。
      const preservedPermissions = [...plugin.grantedPermissions];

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
            ? t('sections.extensions.plugins.toasts.enabled', {
                name: plugin.displayName || plugin.pluginId,
              })
            : t('sections.extensions.plugins.toasts.disabled', {
                name: plugin.displayName || plugin.pluginId,
              }),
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
    [pushToast, setPluginTrust, t, togglingPluginId],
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
          pushToast(
            t('sections.extensions.plugins.toasts.updated', {
              name: plugin.displayName || plugin.pluginId,
            }),
          );
          void loadMcpServers();
          void loadSkills();
          return;
        }
        if (!checkRes.updateAvailable) {
          setPendingUpdateApprovalId(null);
          pushToast(
            t('sections.extensions.plugins.toasts.upToDate', {
              name: plugin.displayName || plugin.pluginId,
            }),
          );
          return;
        }
        const missingEnv =
          checkRes.inspection?.envRequirements.filter((item) => item.required && !item.isSet) ?? [];
        if (missingEnv.length > 0) {
          const missingNames = missingEnv
            .map((item) => item.name)
            .join(t('sections.extensions.plugins.listSeparator'));
          setPluginError(t('sections.extensions.plugins.missingEnvError', { names: missingNames }));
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
          pushToast(
            t('sections.extensions.plugins.toasts.updated', {
              name: plugin.displayName || plugin.pluginId,
            }),
          );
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
      t,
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
          pushToast(
            t('sections.extensions.plugins.toasts.uninstalled', {
              name: plugin.displayName || plugin.pluginId,
            }),
          );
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
      t,
      uninstallPlugin,
      uninstallingPluginId,
      updatingPluginId,
    ],
  );

  const handleReconnectMcp = React.useCallback(
    async (serverName: string) => {
      const client = getSettingsScopedClient(targetNodeIdRef.current) as ReturnType<
        typeof getVerdorClient
      > &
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
          pushToast(t('sections.extensions.mcp.toasts.reconnected', { name: serverName }));
        } else {
          await loadMcpServers();
          if (mcpReconnectGenRef.current !== reconnectGen || activeNodeKeyRef.current !== expectedNodeKey) return;
          pushToast(t('sections.extensions.mcp.toasts.refreshed', { name: serverName }));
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
    [loadMcpServers, pushToast, t],
  );

  const canOpenLocalFiles = useCanOpenLocalFiles(targetNodeId);

  const handleOpenInstructionPath = React.useCallback(async () => {
    const targetPath = globalInstruction?.path?.trim();
    if (!targetPath) return;
    const client = getSettingsScopedClient(targetNodeId) as ReturnType<typeof getVerdorClient> &
      OptionalExtensionsClient;
    if (canOpenLocalFiles && typeof client.openPath === 'function') {
      try {
        await client.openPath(targetPath);
        return;
      } catch (err) {
        pushToast(formatLocalFileActionError(err, 'open'), 'error');
        return;
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(targetPath);
        setCopiedPath(true);
        pushToast(t('sections.extensions.instructions.toasts.copied'));
        window.setTimeout(() => setCopiedPath(false), 1800);
      } catch {
        pushToast(t('sections.extensions.instructions.toasts.copyFailed'), 'warning');
      }
    }
  }, [canOpenLocalFiles, globalInstruction?.path, pushToast, t]);

  const untrustedPlugins = React.useMemo(
    () => plugins.filter((p) => isUntrustedPlugin(p)),
    [plugins],
  );
  const trustedPlugins = React.useMemo(
    () => plugins.filter((p) => !isUntrustedPlugin(p)),
    [plugins],
  );

  const runtimeClient = getSettingsScopedClient(targetNodeId) as ReturnType<
    typeof getVerdorClient
  > &
    OptionalExtensionsClient;
  const canOpenSystemPath =
    canOpenLocalFiles &&
    capabilities.runtime === 'electron' &&
    typeof runtimeClient.openPath === 'function';

  const subTabs: ReadonlyArray<{
    readonly id: ExtensionsSubTabId;
    readonly label: string;
    readonly count?: number;
    readonly alertDot?: boolean;
  }> = [
    {
      id: 'plugins',
      label: t('sections.extensions.tabs.plugins'),
      count: plugins.length,
      alertDot: untrustedPlugins.length > 0,
    },
    { id: 'mcp', label: t('sections.extensions.tabs.mcp'), count: mcpServers.length },
    { id: 'skills', label: t('sections.extensions.tabs.skills'), count: skills.length },
    { id: 'instructions', label: t('sections.extensions.tabs.instructions') },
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
      <SegmentedControl
        role="tablist"
        layout="grid"
        ariaLabel={t('sections.extensions.subtabsAriaLabel')}
        dataSlot="settings-extensions-subtabs"
        value={activeTab}
        onChange={setActiveTab}
        className="grid-cols-2 gap-1 bg-muted p-1 sm:grid-cols-4"
        itemClassName="h-8 min-h-0 py-0 text-[12.5px]"
        options={subTabs.map((tab) => ({
          value: tab.id,
          dataSlot: `settings-extensions-tab-${tab.id}`,
          label: (
            <>
              <span className="truncate">{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 ? (
                <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                  {tab.count}
                </span>
              ) : null}
              {tab.alertDot ? (
                <span
                  aria-label={t('sections.extensions.untrustedAlertAriaLabel')}
                  className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
                />
              ) : null}
            </>
          ),
        }))}
      />

      {/* 1. 插件与权限信任 */}
      {activeTab === 'plugins' ? (
      <SettingsGroupCard
        rowId="settings-row-plugins"
        focused={focusRowId === 'settings-row-plugins'}
        dataSlot="settings-extensions-plugins-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Puzzle className="size-4 text-emphasis" strokeWidth={1.75} />
            <span>{t('sections.extensions.plugins.title')}</span>
            {untrustedPlugins.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-[11px] font-medium text-amber">
                <ShieldAlert className="size-3" strokeWidth={1.75} />
                <span>
                  {t('sections.extensions.plugins.untrustedCount', {
                    count: untrustedPlugins.length,
                  })}
                </span>
              </span>
            ) : null}
          </span>
        }
        description={t('sections.extensions.plugins.description')}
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
              <span>{t('sections.extensions.plugins.importButton')}</span>
            </Button>
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={pluginsLoading}
              loadingText={t('sections.extensions.plugins.refreshing')}
              onClick={loadPlugins}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{t('sections.extensions.plugins.refresh')}</span>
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
              <span>{t('sections.extensions.plugins.unsupported')}</span>
            </div>
          ) : !pluginsEnabled ? (
            <div
              role="status"
              data-slot="settings-plugins-disabled"
              className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground"
            >
              {t('sections.extensions.plugins.disabled')}
            </div>
          ) : (
            <>
              {pluginError || pluginStoreError ? (
                <div
                  role="alert"
                  className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
                >
                  <div className="font-medium text-destructive">
                    {t('sections.extensions.plugins.errorTitle')}
                  </div>
                  <details className="text-[11.5px] text-muted-foreground">
                    <summary className="cursor-pointer select-none hover:text-foreground">
                      {t('sections.extensions.plugins.viewDetails')}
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
                  <span>{t('sections.extensions.plugins.loading')}</span>
                </div>
              ) : plugins.length === 0 ? (
                <EmptyState
                  compact
                  bordered
                  title={t('sections.extensions.plugins.emptyTitle')}
                  description={t('sections.extensions.plugins.emptyDescription')}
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
                          ? formatExternalEcosystemLabel(plugin.origin.ecosystem, t)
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
                                    {formatRuntimeKindLabel(plugin.runtimeKind, t)}
                                  </span>
                                  {originLabel ? (
                                    <span className="rounded border border-emphasis/25 bg-emphasis/10 px-1.5 py-0.5 text-[11px] font-medium text-emphasis">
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
                                        {t('sections.extensions.plugins.pendingPermissions', {
                                          count: plugin.pendingSensitivePermissions.length,
                                        })}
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
                                      {t('sections.extensions.plugins.lastErrorSummary')}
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
                                      loadingText={t('sections.extensions.plugins.checking')}
                                      disabled={rowLocked && !updating}
                                      data-slot={`settings-plugin-update-${plugin.pluginId}`}
                                      onClick={() => handleUpdateImportedPlugin(plugin, false)}
                                    >
                                      <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                                      <span>{t('sections.extensions.plugins.checkUpdate')}</span>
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
                                      <span>{t('sections.extensions.plugins.uninstall')}</span>
                                    </Button>
                                  </>
                                ) : null}
                                <SettingsSwitch
                                  checked={plugin.enabled}
                                  disabled={rowLocked}
                                  ariaLabel={t('sections.extensions.plugins.toggleAriaLabel', {
                                    name: plugin.displayName || plugin.pluginId,
                                  })}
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
                                <span>{t('sections.extensions.plugins.updateApprovalNotice')}</span>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={updating}
                                    onClick={() => setPendingUpdateApprovalId(null)}
                                  >
                                    {t('sections.extensions.plugins.cancel')}
                                  </Button>
                                  <AsyncActionButton
                                    size="sm"
                                    loading={updating}
                                    loadingText={t('sections.extensions.plugins.updating')}
                                    onClick={() => handleUpdateImportedPlugin(plugin, true)}
                                  >
                                    {t('sections.extensions.plugins.confirmUpdate')}
                                  </AsyncActionButton>
                                </div>
                              </div>
                            ) : null}

                            {awaitingUninstallConfirm ? (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-foreground">
                                <span>
                                  {t('sections.extensions.plugins.uninstallConfirmNotice', {
                                    name: plugin.displayName || plugin.pluginId,
                                  })}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={uninstalling}
                                    onClick={() => setConfirmUninstallId(null)}
                                  >
                                    {t('sections.extensions.plugins.cancel')}
                                  </Button>
                                  <AsyncActionButton
                                    size="sm"
                                    variant="destructive"
                                    loading={uninstalling}
                                    loadingText={t('sections.extensions.plugins.uninstalling')}
                                    data-slot={`settings-plugin-confirm-uninstall-${plugin.pluginId}`}
                                    onClick={() => handleUninstallPlugin(plugin)}
                                  >
                                    {t('sections.extensions.plugins.confirmUninstall')}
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
            <AiBrandIcon brand="mcp" variant="mono" size={16} className="text-emphasis" />
            <span>{t('sections.extensions.mcp.title')}</span>
          </span>
        }
        description={t('sections.extensions.mcp.description')}
        headerRight={
          !mcpBridgeMissing ? (
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={mcpLoading}
              loadingText={t('sections.extensions.mcp.refreshing')}
              onClick={loadMcpServers}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{t('sections.extensions.mcp.refresh')}</span>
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
              {t('sections.extensions.mcp.bridgeUnavailable')}
            </div>
          ) : mcpUnsupported ? (
            <div
              role="status"
              data-slot="settings-mcp-unsupported"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>{t('sections.extensions.mcp.unsupported')}</span>
            </div>
          ) : mcpError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">
                  {t('sections.extensions.mcp.errorTitle')}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadMcpServers()}
                >
                  {t('sections.extensions.mcp.retry')}
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('sections.extensions.mcp.viewDetails')}
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(mcpError).message}
                </pre>
              </details>
            </div>
          ) : mcpLoading && mcpServers.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>{t('sections.extensions.mcp.loading')}</span>
            </div>
          ) : mcpServers.length === 0 ? (
            <EmptyState
              compact
              bordered
              title={t('sections.extensions.mcp.emptyTitle')}
              description={t('sections.extensions.mcp.emptyDescription')}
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
                          {isConnected
                            ? t('sections.extensions.mcp.connected')
                            : t('sections.extensions.mcp.disconnected')}
                          {typeof server.toolCount === 'number'
                            ? t('sections.extensions.mcp.toolCountSuffix', {
                                count: server.toolCount,
                              })
                            : ''}
                        </div>
                      </div>

                      {!isConnected ? (
                        <AsyncActionButton
                          variant="outline"
                          size="sm"
                          loading={reconnecting}
                          loadingText={
                            typeof (getSettingsScopedClient(targetNodeId) as OptionalExtensionsClient)
                              .reconnectMcpServer === 'function'
                              ? t('sections.extensions.mcp.retrying')
                              : t('sections.extensions.mcp.refreshing')
                          }
                          onClick={() => handleReconnectMcp(server.name)}
                        >
                          <RefreshCw className="size-3.5" strokeWidth={1.75} />
                          <span>
                            {typeof (getSettingsScopedClient(targetNodeId) as OptionalExtensionsClient)
                              .reconnectMcpServer === 'function'
                              ? t('sections.extensions.mcp.retryConnect')
                              : t('sections.extensions.mcp.refreshStatus')}
                          </span>
                        </AsyncActionButton>
                      ) : null}
                    </div>

                    {server.lastError ? (
                      <details className="text-[11.5px] text-muted-foreground">
                        <summary className="cursor-pointer select-none hover:text-foreground">
                          {t('sections.extensions.mcp.lastErrorSummary')}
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
            <Sparkles className="size-4 text-emphasis" strokeWidth={1.75} />
            <span>{t('sections.extensions.skills.title')}</span>
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
              {t('sections.extensions.skills.readonlyBadge')}
            </span>
          </span>
        }
        description={t('sections.extensions.skills.description')}
        headerRight={
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={skillsLoading}
            loadingText={t('sections.extensions.skills.refreshing')}
            onClick={loadSkills}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{t('sections.extensions.skills.refresh')}</span>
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
              <span>{t('sections.extensions.skills.unsupported')}</span>
            </div>
          ) : skillsError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">
                  {t('sections.extensions.skills.errorTitle')}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSkills()}
                >
                  {t('sections.extensions.skills.retry')}
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('sections.extensions.skills.viewDetails')}
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(skillsError).message}
                </pre>
              </details>
            </div>
          ) : skillsLoading && skills.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>{t('sections.extensions.skills.loading')}</span>
            </div>
          ) : skills.length === 0 ? (
            <EmptyState
              compact
              bordered
              title={t('sections.extensions.skills.emptyTitle')}
              description={t('sections.extensions.skills.emptyDescription')}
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
                        {skill.name || t('sections.extensions.skills.unnamed')}
                      </span>
                    </div>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {formatSkillScopeLabel(skill.scope, t)}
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
            <FileText className="size-4 text-emphasis" strokeWidth={1.75} />
            <span>{t('sections.extensions.instructions.title')}</span>
          </span>
        }
        description={t('sections.extensions.instructions.description')}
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
                    <span>{t('sections.extensions.instructions.openInEditor')}</span>
                  </>
                ) : copiedPath ? (
                  <>
                    <Check className="size-3.5 text-emphasis" strokeWidth={1.75} />
                    <span>{t('sections.extensions.instructions.copiedPath')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" strokeWidth={1.75} />
                    <span>{t('sections.extensions.instructions.copyPath')}</span>
                  </>
                )}
              </Button>
            ) : null}
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={instructionLoading}
              loadingText={t('sections.extensions.instructions.loadingBtn')}
              data-slot="settings-global-instruction-reload-btn"
              onClick={() => loadGlobalInstruction(true)}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{t('sections.extensions.instructions.reload')}</span>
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
              <span>{t('sections.extensions.instructions.unsupported')}</span>
            </div>
          ) : instructionError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">
                  {t('sections.extensions.instructions.errorTitle')}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadGlobalInstruction(false)}
                >
                  {t('sections.extensions.instructions.retry')}
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('sections.extensions.instructions.viewDetails')}
                </summary>
                <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {presentError(instructionError).message}
                </pre>
              </details>
            </div>
          ) : instructionLoading && !globalInstruction ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>{t('sections.extensions.instructions.loading')}</span>
            </div>
          ) : !globalInstruction ||
            globalInstruction.source === 'INSTRUCTION_SOURCE_NONE' ||
            !globalInstruction.path ? (
            <EmptyState
              compact
              bordered
              title={t('sections.extensions.instructions.emptyTitle')}
              description={t('sections.extensions.instructions.emptyDescription')}
            />
          ) : (
            <div
              data-slot="settings-global-instruction-summary"
              className="space-y-2.5 rounded-lg border border-border bg-background/50 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  {formatInstructionSourceLabel(globalInstruction.source, t)}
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
                    {t('sections.extensions.instructions.fingerprint', {
                      hash: globalInstruction.sha256.slice(0, 12),
                    })}
                  </span>
                ) : (
                  <span>{t('sections.extensions.instructions.loadedLatest')}</span>
                )}
                <span className={cn(!canOpenSystemPath && 'text-muted-foreground')}>
                  {capabilities.runtime === 'electron' && !canOpenSystemPath
                    ? t('sections.extensions.instructions.copyHint')
                    : t('sections.extensions.instructions.editHint')}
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
