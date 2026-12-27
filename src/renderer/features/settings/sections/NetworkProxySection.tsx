/**
 * `[Renderer]` 设置中心「网络代理」设备专属一级分区（`design/0089` · `plan/0091`）。
 *
 * @remarks
 * 采用与 `setting-row.tsx` 同源的 `728px` 无框通透三段式布局，严格遵循 `spec/0007`（零工程黑话）、
 * `spec/0008`（100% 语义 Token、零 `transition-all`、默认 `user-select: none`）与 `spec/0015`（同心圆角）：
 * 1. **代理方式**（`settings-row-proxy-mode`）：自动遵循系统 / 手动配置（含粘贴完整链接智能拆解、
 *    按协议分设、`@base-ui/react/checkbox` 认证区与 P0-4 端点变更强制重输密码防线）/ 不使用代理，
 *    以及三段式连通性测试反馈（自然结果 + 默认折叠技术详情）；
 * 2. **直连名单**（`settings-row-proxy-bypass`）：永久锁定本机回环标签 + 局域网私有网段开关 + 自定义直连标签；
 * 3. **适用范围**（`settings-row-proxy-scope`）：软件自身与后台服务常驻锁定 + 智能体引擎 + 终端与后台命令
 *    + 仅桌面本机可见的内置浏览器预览开关。
 *
 * 所有异步读取、系统探测、保存与连通性测试均以 `(targetNodeId, nodeKey, requestGen)` 守卫（`incidents/0008`），
 * 防止切换设置对象或连点引发的旧响应回写错乱。
 */

import * as React from 'react';
import { Checkbox } from '@base-ui/react/checkbox';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Info,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
  ERROR_REASONS,
  LOCKED_LOOPBACK_BYPASS_ENTRIES,
  OFFLINE_LOCAL_NODE_SENTINEL,
  buildProxyEndpointKey,
  normalizeNetworkProxyMode,
  normalizeNetworkProxyProtocol,
  parseProxyUrlDraft,
  type DetectedSystemProxySnapshotDto,
  type LocalNetworkProxyStateDto,
  type NetworkProxyMode,
  type NetworkProxyProtocol,
  type NetworkProxySettingsPatchInput,
  type NetworkProxySettingsSummaryDto,
  type ProxyEndpointDto,
  type TestNetworkProxyResponseDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSegmentedControl,
  SettingsSwitch,
} from '../components/SettingRow';
import {
  getSettingsScopedClient,
  useSettingsTargetDevice,
  useSettingsTargetNodeStore,
} from '../settingsTargetNode';

// ==============================
// 导出属性契约与内部状态模型
// ==============================

/** {@link NetworkProxySection} 组件输入属性。 */
export interface NetworkProxySectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

interface EndpointDraft {
  readonly protocol: NetworkProxyProtocol;
  readonly host: string;
  readonly port: string;
}

interface ProxyFormDraft {
  readonly mode: NetworkProxyMode;
  readonly usePerProtocol: boolean;
  readonly unified: EndpointDraft;
  readonly http: EndpointDraft;
  readonly https: EndpointDraft;
  readonly socks5: EndpointDraft;
  readonly needAuth: boolean;
  readonly username: string;
  readonly passwordDraft: string;
  readonly editingPassword: boolean;
  readonly clearAuth: boolean;
  readonly bypassPrivateRanges: boolean;
  readonly bypassList: readonly string[];
  readonly applyToHarnesses: boolean;
  readonly applyToTerminal: boolean;
  readonly applyToBrowser: boolean;
}

interface SavedProxySnapshot {
  readonly mode: NetworkProxyMode;
  readonly usePerProtocol: boolean;
  readonly unified: ProxyEndpointDto | null;
  readonly http: ProxyEndpointDto | null;
  readonly https: ProxyEndpointDto | null;
  readonly socks5: ProxyEndpointDto | null;
  readonly authConfigured: boolean;
  readonly savedEndpointKey: string;
  readonly username: string;
  readonly bypassPrivateRanges: boolean;
  readonly bypassList: readonly string[];
  readonly applyToHarnesses: boolean;
  readonly applyToTerminal: boolean;
  readonly applyToBrowser: boolean;
}

type TestFeedbackState =
  | { readonly status: 'idle' }
  | { readonly status: 'testing' }
  | { readonly status: 'done'; readonly result: TestNetworkProxyResponseDto }
  | { readonly status: 'error'; readonly message: string; readonly detail?: string; readonly reason?: string };

const KNOWN_SYSTEM_SOURCES = new Set([
  'env',
  'macos_scutil',
  'windows_registry',
  'linux_gsettings',
  'linux_kde',
  'electron_session',
  'none',
]);

const DEFAULT_SAVED_SNAPSHOT: SavedProxySnapshot = {
  mode: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.mode,
  usePerProtocol: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.usePerProtocol,
  unified: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.unified,
  http: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.http,
  https: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.https,
  socks5: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.socks5,
  authConfigured: false,
  savedEndpointKey: '',
  username: '',
  bypassPrivateRanges: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.bypassPrivateRanges,
  bypassList: [],
  applyToHarnesses: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.applyToHarnesses,
  applyToTerminal: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.applyToTerminal,
  applyToBrowser: DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES.applyToBrowser,
};

// ==============================
// 私有纯辅助函数（草稿构造、校验与快照映射）
// ==============================

function endpointToDraft(
  ep: ProxyEndpointDto | null | undefined,
  fallbackProtocol: NetworkProxyProtocol,
): EndpointDraft {
  return {
    protocol: ep ? normalizeNetworkProxyProtocol(ep.protocol) : fallbackProtocol,
    host: ep?.host ?? '',
    port: ep && ep.port > 0 ? String(ep.port) : '',
  };
}

function isValidProxyHost(host: string): boolean {
  if (!host || host.length > 255 || /[\s\r\n\0/?#@[\]]/.test(host)) {
    return false;
  }
  if (host.includes(':')) {
    const colonCount = (host.match(/:/g) ?? []).length;
    return colonCount >= 2 && /^[0-9a-fA-F:.]+$/.test(host);
  }
  return /^[A-Za-z0-9._-]+$/.test(host) && !host.startsWith('.') && !host.endsWith('.');
}

interface ParsedEndpointDraftResult {
  readonly endpoint: ProxyEndpointDto | null;
  readonly invalid: boolean;
  readonly empty: boolean;
  readonly hostInvalid: boolean;
  readonly portInvalid: boolean;
}

function parseEndpointDraft(
  draft: EndpointDraft,
  fixedProtocol?: NetworkProxyProtocol,
): ParsedEndpointDraftResult {
  const rawHost = draft.host.trim();
  const host = rawHost.replace(/^\[|\]$/g, '').trim();
  const portText = draft.port.trim();
  if (!rawHost && !portText) {
    return {
      endpoint: null,
      invalid: false,
      empty: true,
      hostInvalid: false,
      portInvalid: false,
    };
  }
  const hostInvalid =
    (!rawHost && Boolean(portText)) || (Boolean(rawHost) && !isValidProxyHost(host));
  const portNum = Number(portText);
  const portOutOfRange =
    Boolean(portText) &&
    (!/^\d+$/.test(portText) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535);
  if (hostInvalid || !portText || portOutOfRange) {
    return {
      endpoint: null,
      invalid: true,
      empty: false,
      hostInvalid,
      portInvalid: portOutOfRange,
    };
  }
  return {
    endpoint: {
      protocol: fixedProtocol ?? normalizeNetworkProxyProtocol(draft.protocol),
      host,
      port: portNum,
    },
    invalid: false,
    empty: false,
    hostInvalid: false,
    portInvalid: false,
  };
}

function draftFromSaved(saved: SavedProxySnapshot): ProxyFormDraft {
  return {
    mode: saved.mode,
    usePerProtocol: saved.usePerProtocol,
    unified: endpointToDraft(saved.unified, 'http'),
    http: endpointToDraft(saved.http, 'http'),
    https: endpointToDraft(saved.https, saved.https?.protocol ?? 'http'),
    socks5: endpointToDraft(saved.socks5, 'socks5'),
    needAuth: saved.authConfigured || Boolean(saved.username.trim()),
    username: saved.username,
    passwordDraft: '',
    editingPassword: false,
    clearAuth: false,
    bypassPrivateRanges: saved.bypassPrivateRanges,
    bypassList: [...saved.bypassList],
    applyToHarnesses: saved.applyToHarnesses,
    applyToTerminal: saved.applyToTerminal,
    applyToBrowser: saved.applyToBrowser,
  };
}

function snapshotFromDaemonSummary(
  summary: NetworkProxySettingsSummaryDto,
  applyToBrowser: boolean,
): SavedProxySnapshot {
  return {
    mode: normalizeNetworkProxyMode(summary.mode),
    usePerProtocol: Boolean(summary.usePerProtocol),
    unified: summary.unified,
    http: summary.http,
    https: summary.https,
    socks5: summary.socks5,
    authConfigured: Boolean(summary.authConfigured),
    savedEndpointKey: buildProxyEndpointKey({
      usePerProtocol: summary.usePerProtocol,
      unified: summary.unified,
      http: summary.http,
      https: summary.https,
      socks5: summary.socks5,
    }),
    username: summary.username ?? '',
    bypassPrivateRanges: summary.bypassPrivateRanges,
    bypassList: [...summary.bypassList],
    applyToHarnesses: summary.applyToHarnesses,
    applyToTerminal: summary.applyToTerminal,
    applyToBrowser,
  };
}

function snapshotFromLocalState(state: LocalNetworkProxyStateDto): SavedProxySnapshot {
  const cfg = state.config;
  return {
    mode: normalizeNetworkProxyMode(cfg.mode),
    usePerProtocol: Boolean(cfg.usePerProtocol),
    unified: cfg.unified,
    http: cfg.http,
    https: cfg.https,
    socks5: cfg.socks5,
    authConfigured: Boolean(state.authConfigured),
    savedEndpointKey:
      state.credentialEndpointKey ||
      buildProxyEndpointKey({
        usePerProtocol: cfg.usePerProtocol,
        unified: cfg.unified,
        http: cfg.http,
        https: cfg.https,
        socks5: cfg.socks5,
      }),
    username: cfg.username ?? '',
    bypassPrivateRanges: cfg.bypassPrivateRanges,
    bypassList: [...cfg.bypassList],
    applyToHarnesses: cfg.applyToHarnesses,
    applyToTerminal: cfg.applyToTerminal,
    applyToBrowser: cfg.applyToBrowser,
  };
}

function sameEndpoint(a: ProxyEndpointDto | null, b: ProxyEndpointDto | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const hostA = a.host.trim().replace(/^\[|\]$/g, '');
  const hostB = b.host.trim().replace(/^\[|\]$/g, '');
  return a.protocol === b.protocol && hostA === hostB && a.port === b.port;
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, idx) => v === b[idx]);
}

function formatEndpointText(ep: ProxyEndpointDto): string {
  return `${ep.host}:${ep.port}`;
}

function resolveManualEndpoints(draft: ProxyFormDraft): {
  readonly valid: boolean;
  readonly hostInvalid: boolean;
  readonly portInvalid: boolean;
  readonly unified: ProxyEndpointDto | null;
  readonly http: ProxyEndpointDto | null;
  readonly https: ProxyEndpointDto | null;
  readonly socks5: ProxyEndpointDto | null;
} {
  if (!draft.usePerProtocol) {
    const parsed = parseEndpointDraft(draft.unified);
    return {
      valid: !parsed.invalid && !parsed.empty && parsed.endpoint !== null,
      hostInvalid: parsed.hostInvalid,
      portInvalid: parsed.portInvalid,
      unified: parsed.endpoint,
      http: null,
      https: null,
      socks5: null,
    };
  }
  const httpRes = parseEndpointDraft(draft.http, 'http');
  const httpsRes = parseEndpointDraft(draft.https);
  const socksRes = parseEndpointDraft(draft.socks5, 'socks5');
  const anyInvalid = httpRes.invalid || httpsRes.invalid || socksRes.invalid;
  const anyPresent = Boolean(httpRes.endpoint || httpsRes.endpoint || socksRes.endpoint);
  return {
    valid: !anyInvalid && anyPresent,
    hostInvalid: httpRes.hostInvalid || httpsRes.hostInvalid || socksRes.hostInvalid,
    portInvalid: httpRes.portInvalid || httpsRes.portInvalid || socksRes.portInvalid,
    unified: null,
    http: httpRes.endpoint,
    https: httpsRes.endpoint,
    socks5: socksRes.endpoint,
  };
}

function buildPatchFromDraft(
  draft: ProxyFormDraft,
  endpoints: ReturnType<typeof resolveManualEndpoints>,
): NetworkProxySettingsPatchInput {
  const base: NetworkProxySettingsPatchInput = {
    mode: draft.mode,
    usePerProtocol: draft.usePerProtocol,
    bypassPrivateRanges: draft.bypassPrivateRanges,
    bypassList: [...draft.bypassList],
    applyToHarnesses: draft.applyToHarnesses,
    applyToTerminal: draft.applyToTerminal,
  };

  if (draft.mode !== 'manual') {
    return base;
  }

  const clearAuth = !draft.needAuth || draft.clearAuth;
  return {
    ...base,
    unified: draft.usePerProtocol ? null : endpoints.unified,
    http: draft.usePerProtocol ? endpoints.http : null,
    https: draft.usePerProtocol ? endpoints.https : null,
    socks5: draft.usePerProtocol ? endpoints.socks5 : null,
    username: clearAuth ? '' : draft.username.trim(),
    ...(clearAuth ? { clearAuth: true } : {}),
    ...(!clearAuth && draft.passwordDraft ? { password: draft.passwordDraft } : {}),
  };
}

function ProxyCheckboxOption({
  checked,
  disabled,
  dataSlot,
  label,
  onCheckedChange,
}: {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly dataSlot: string;
  readonly label: string;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'inline-flex items-center gap-2 text-[12.5px] text-foreground select-none',
        disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
      )}
    >
      <Checkbox.Root
        checked={checked}
        disabled={disabled}
        data-slot={dataSlot}
        onCheckedChange={(next) => onCheckedChange(Boolean(next))}
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-sm border border-input bg-background tx-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          'data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground',
        )}
      >
        <Checkbox.Indicator className="flex items-center justify-center">
          <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
        </Checkbox.Indicator>
      </Checkbox.Root>
      <span>{label}</span>
    </label>
  );
}

// ==============================
// 导出网络代理设置分区组件
// ==============================

/**
 * `[Renderer]` 设置中心「网络代理」设备专属配置视图。
 */
export const NetworkProxySection: React.FC<NetworkProxySectionProps> = ({ focusRowId }) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);
  const devices = useConnectionStore((s) => s.devices);
  const {
    targetNodeId,
    device,
    isConnected,
    isLocalTransport,
    isOfflineLocal,
    configSummary: storeConfigSummary,
    nodeKey,
  } = useSettingsTargetDevice();

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';

  const client = React.useMemo(() => {
    try {
      return getVerdorClient();
    } catch {
      return null;
    }
  }, []);

  const isLocalTarget =
    isOfflineLocal ||
    (device !== null ? device.isLocal : isLocalTransport || (!isConnected && isElectron));
  const isRemoteTarget = !isLocalTarget;
  const canUseLocalBridge = isElectron && isLocalTarget && Boolean(client?.proxy);

  const [fetchedSummary, setFetchedSummary] = React.useState(storeConfigSummary);
  const effectiveSummary = fetchedSummary ?? storeConfigSummary;
  const isRemoteReadOnly =
    isRemoteTarget && Boolean(effectiveSummary) && effectiveSummary?.allowRemoteUpdate === false;
  const isDaemonUnsupported =
    !isOfflineLocal && isConnected && Boolean(effectiveSummary) && effectiveSummary?.networkProxy == null;
  const isFormReadOnly =
    isRemoteReadOnly || (!canUseLocalBridge && (!isConnected || isDaemonUnsupported));
  const canRunConnectivityTest = !isRemoteReadOnly && (canUseLocalBridge || isConnected);

  const [saved, setSaved] = React.useState<SavedProxySnapshot>(DEFAULT_SAVED_SNAPSHOT);
  const [draft, setDraft] = React.useState<ProxyFormDraft>(() => draftFromSaved(DEFAULT_SAVED_SNAPSHOT));
  const [detectedSystem, setDetectedSystem] = React.useState<DetectedSystemProxySnapshotDto | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [redetecting, setRedetecting] = React.useState(false);
  const [testFeedback, setTestFeedback] = React.useState<TestFeedbackState>({ status: 'idle' });
  const [bypassInput, setBypassInput] = React.useState('');
  const [forceAuthReenter, setForceAuthReenter] = React.useState(false);

  const activeTargetRef = React.useRef({ targetNodeId, nodeKey });
  activeTargetRef.current = { targetNodeId, nodeKey };
  const loadGenRef = React.useRef(0);
  const saveGenRef = React.useRef(0);
  const detectGenRef = React.useRef(0);
  const testGenRef = React.useRef(0);

  const isStaleCall = React.useCallback(
    (
      genRef: React.MutableRefObject<number>,
      expectedGen: number,
      expectedTargetId: string | null,
      expectedNodeKey: string,
    ): boolean =>
      genRef.current !== expectedGen ||
      activeTargetRef.current.targetNodeId !== expectedTargetId ||
      activeTargetRef.current.nodeKey !== expectedNodeKey,
    [],
  );

  // 加载当前设置对象的代理配置与系统代理探测结果（带代次与节点双重守卫）
  React.useEffect(() => {
    const expectedTargetId = targetNodeId;
    const expectedNodeKey = nodeKey;
    const loadGen = ++loadGenRef.current;
    saveGenRef.current += 1;
    detectGenRef.current += 1;
    testGenRef.current += 1;

    setFetchedSummary(null);
    setTestFeedback({ status: 'idle' });
    setBypassInput('');
    setForceAuthReenter(false);
    setSaving(false);
    setRedetecting(false);

    const runLoad = async () => {
      setLoading(true);
      try {
        if (isOfflineLocal || (!isConnected && canUseLocalBridge)) {
          if (!client?.proxy) return;
          const localState = await client.proxy.getLocalConfig();
          if (isStaleCall(loadGenRef, loadGen, expectedTargetId, expectedNodeKey)) return;
          const nextSaved = snapshotFromLocalState(localState);
          setSaved(nextSaved);
          setDraft(draftFromSaved(nextSaved));
          setDetectedSystem(localState.detectedSystem);
          return;
        }

        if (!isConnected) {
          if (isStaleCall(loadGenRef, loadGen, expectedTargetId, expectedNodeKey)) return;
          setSaved(DEFAULT_SAVED_SNAPSHOT);
          setDraft(draftFromSaved(DEFAULT_SAVED_SNAPSHOT));
          setDetectedSystem(null);
          return;
        }

        const scoped = getSettingsScopedClient(expectedTargetId);
        const [summaryResult, localStateResult] = await Promise.all([
          scoped.getConfigSummary().catch(() => null),
          canUseLocalBridge && client?.proxy
            ? client.proxy.getLocalConfig().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (isStaleCall(loadGenRef, loadGen, expectedTargetId, expectedNodeKey)) return;

        if (summaryResult) {
          setFetchedSummary(summaryResult);
          if (expectedTargetId && expectedTargetId !== OFFLINE_LOCAL_NODE_SENTINEL) {
            useConnectionStore.getState().setConfigSummary(summaryResult, expectedTargetId);
          }
        }

        const applyToBrowser = localStateResult?.config.applyToBrowser ?? true;
        if (summaryResult?.networkProxy) {
          const nextSaved = snapshotFromDaemonSummary(summaryResult.networkProxy, applyToBrowser);
          setSaved(nextSaved);
          setDraft(draftFromSaved(nextSaved));
          setDetectedSystem(
            summaryResult.networkProxy.detectedSystem ?? localStateResult?.detectedSystem ?? null,
          );
        } else if (localStateResult) {
          const nextSaved = snapshotFromLocalState(localStateResult);
          setSaved(nextSaved);
          setDraft(draftFromSaved(nextSaved));
          setDetectedSystem(localStateResult.detectedSystem);
        } else {
          setSaved(DEFAULT_SAVED_SNAPSHOT);
          setDraft(draftFromSaved(DEFAULT_SAVED_SNAPSHOT));
          setDetectedSystem(null);
        }
      } finally {
        if (!isStaleCall(loadGenRef, loadGen, expectedTargetId, expectedNodeKey)) {
          setLoading(false);
        }
      }
    };

    void runLoad();

    return () => {
      loadGenRef.current += 1;
      saveGenRef.current += 1;
      detectGenRef.current += 1;
      testGenRef.current += 1;
    };
  }, [canUseLocalBridge, client, isConnected, isOfflineLocal, isStaleCall, nodeKey, targetNodeId]);

  // 订阅桌面主进程本机代理运行态推送（双向收敛时同步检测结果与浏览器开关）
  React.useEffect(() => {
    if (!canUseLocalBridge || !client?.proxy?.onLocalStateChanged) {
      return;
    }
    const expectedTargetId = targetNodeId;
    const expectedNodeKey = nodeKey;
    return client.proxy.onLocalStateChanged((nextState) => {
      if (
        activeTargetRef.current.targetNodeId !== expectedTargetId ||
        activeTargetRef.current.nodeKey !== expectedNodeKey
      ) {
        return;
      }
      setDetectedSystem(nextState.detectedSystem);
      setSaved((prev) => ({ ...prev, applyToBrowser: nextState.config.applyToBrowser }));
      setDraft((prev) => ({ ...prev, applyToBrowser: nextState.config.applyToBrowser }));
    });
  }, [canUseLocalBridge, client, nodeKey, targetNodeId]);

  const manualEndpoints = React.useMemo(() => resolveManualEndpoints(draft), [draft]);
  const manualValidationErrorMessage = React.useMemo(() => {
    if (draft.mode !== 'manual') return '';
    if (manualEndpoints.hostInvalid && manualEndpoints.portInvalid) {
      return t('sections.proxy.validationInvalidHostAndPort');
    }
    if (manualEndpoints.hostInvalid) {
      return t('sections.proxy.validationInvalidHost');
    }
    if (manualEndpoints.portInvalid) {
      return t('sections.proxy.validationInvalidPort');
    }
    return '';
  }, [draft.mode, manualEndpoints.hostInvalid, manualEndpoints.portInvalid, t]);
  const currentEndpointKey = React.useMemo(
    () =>
      buildProxyEndpointKey({
        usePerProtocol: draft.usePerProtocol,
        unified: manualEndpoints.unified,
        http: manualEndpoints.http,
        https: manualEndpoints.https,
        socks5: manualEndpoints.socks5,
      }),
    [draft.usePerProtocol, manualEndpoints],
  );

  const endpointChangedWithSavedAuth =
    draft.mode === 'manual' &&
    draft.needAuth &&
    saved.authConfigured &&
    !draft.clearAuth &&
    Boolean(saved.savedEndpointKey) &&
    currentEndpointKey !== saved.savedEndpointKey;

  const needsPasswordReentry =
    draft.mode === 'manual' &&
    draft.needAuth &&
    !draft.clearAuth &&
    (endpointChangedWithSavedAuth || forceAuthReenter) &&
    !draft.passwordDraft;

  const isManualDraftDirty = React.useMemo(() => {
    if (draft.mode !== saved.mode) return true;
    if (draft.usePerProtocol !== saved.usePerProtocol) return true;
    if (!sameEndpoint(manualEndpoints.unified, saved.unified)) return true;
    if (!sameEndpoint(manualEndpoints.http, saved.http)) return true;
    if (!sameEndpoint(manualEndpoints.https, saved.https)) return true;
    if (!sameEndpoint(manualEndpoints.socks5, saved.socks5)) return true;
    if (draft.clearAuth && saved.authConfigured) return true;
    if (!draft.needAuth && saved.authConfigured) return true;
    if (draft.needAuth && draft.username.trim() !== saved.username.trim()) return true;
    if (draft.needAuth && Boolean(draft.passwordDraft)) return true;
    if (draft.bypassPrivateRanges !== saved.bypassPrivateRanges) return true;
    if (!sameStringList(draft.bypassList, saved.bypassList)) return true;
    if (draft.applyToHarnesses !== saved.applyToHarnesses) return true;
    if (draft.applyToTerminal !== saved.applyToTerminal) return true;
    return false;
  }, [draft, manualEndpoints, saved]);

  const persistDraft = React.useCallback(
    async (
      nextDraft: ProxyFormDraft,
      options?: { readonly silentToast?: boolean; readonly browserOnly?: boolean },
    ) => {
      if (isFormReadOnly || saving) return;
      const expectedTargetId = targetNodeId;
      const expectedNodeKey = nodeKey;
      const gen = ++saveGenRef.current;

      setSaving(true);
      try {
        // 仅变更桌面本机内置浏览器开关时直写本机桥接，不干扰远端/后端配置
        if (options?.browserOnly && canUseLocalBridge && client?.proxy) {
          const updatedLocal = await client.proxy.updateLocalConfig({
            applyToBrowser: nextDraft.applyToBrowser,
          });
          if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;
          setSaved((prev) => ({ ...prev, applyToBrowser: updatedLocal.config.applyToBrowser }));
          setDraft((prev) => ({ ...prev, applyToBrowser: updatedLocal.config.applyToBrowser }));
          return;
        }

        const endpoints = resolveManualEndpoints(nextDraft);
        if (nextDraft.mode === 'manual' && !endpoints.valid) {
          return;
        }

        const patch = buildPatchFromDraft(nextDraft, endpoints);

        // 1. 远端目标：仅写目标设备 RPC，严禁触碰本机 client.proxy
        if (isRemoteTarget) {
          const updated = await getSettingsScopedClient(expectedTargetId).updateSettings({
            networkProxy: patch,
          });
          if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;
          setFetchedSummary(updated);
          if (expectedTargetId) {
            useConnectionStore.getState().setConfigSummary(updated, expectedTargetId);
          }
          if (updated.networkProxy) {
            const nextSaved = snapshotFromDaemonSummary(
              updated.networkProxy,
              saved.applyToBrowser,
            );
            setSaved(nextSaved);
            setDraft(draftFromSaved(nextSaved));
            if (updated.networkProxy.detectedSystem) {
              setDetectedSystem(updated.networkProxy.detectedSystem);
            }
          }
          setForceAuthReenter(false);
          if (!options?.silentToast) {
            pushToast(t('sections.proxy.savedToast'), 'info');
          }
          return;
        }

        // 2. 本机在线且后端支持代理：先提交服务配置再同步本机 Electron 会话，防止鉴权重输拒单后状态分裂
        if (isConnected && !isDaemonUnsupported) {
          const updated = await getSettingsScopedClient(expectedTargetId).updateSettings({
            networkProxy: patch,
          });
          if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;

          let finalBrowser = nextDraft.applyToBrowser;
          let localDetected: DetectedSystemProxySnapshotDto | null = null;
          if (canUseLocalBridge && client?.proxy) {
            const localUpdated = await client.proxy.updateLocalConfig({
              ...patch,
              applyToBrowser: nextDraft.applyToBrowser,
              markPendingSync: false,
            });
            if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;
            finalBrowser = localUpdated.config.applyToBrowser;
            localDetected = localUpdated.detectedSystem;
          }

          setFetchedSummary(updated);
          if (expectedTargetId && expectedTargetId !== OFFLINE_LOCAL_NODE_SENTINEL) {
            useConnectionStore.getState().setConfigSummary(updated, expectedTargetId);
          }
          if (updated.networkProxy) {
            const nextSaved = snapshotFromDaemonSummary(updated.networkProxy, finalBrowser);
            setSaved(nextSaved);
            setDraft(draftFromSaved(nextSaved));
            setDetectedSystem(updated.networkProxy.detectedSystem ?? localDetected);
          }
          setForceAuthReenter(false);
          if (!options?.silentToast) {
            pushToast(t('sections.proxy.savedToast'), 'info');
          }
          return;
        }

        // 3. 本机离线或旧版后台服务：直接保存并立即生效于本机桌面网络栈
        if (canUseLocalBridge && client?.proxy) {
          const localUpdated = await client.proxy.updateLocalConfig({
            ...patch,
            applyToBrowser: nextDraft.applyToBrowser,
          });
          if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;
          const nextSaved = snapshotFromLocalState(localUpdated);
          setSaved(nextSaved);
          setDraft(draftFromSaved(nextSaved));
          setDetectedSystem(localUpdated.detectedSystem);
          setForceAuthReenter(false);
          if (!options?.silentToast) {
            pushToast(t('sections.proxy.savedOfflineToast'), 'info');
          }
        }
      } catch (error) {
        if (isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) return;
        const presented = presentError(error);
        if (presented.reason === ERROR_REASONS.PROXY_AUTH_REENTER_REQUIRED) {
          setForceAuthReenter(true);
          setDraft((prev) => ({ ...prev, needAuth: true, editingPassword: true }));
          pushToast(t('sections.proxy.authReenterWarning'), 'warning');
          return;
        }
        pushToast(presented.message || t('sections.proxy.saveFailedToast'), 'error');
      } finally {
        if (!isStaleCall(saveGenRef, gen, expectedTargetId, expectedNodeKey)) {
          setSaving(false);
        }
      }
    },
    [
      canUseLocalBridge,
      client,
      isConnected,
      isDaemonUnsupported,
      isFormReadOnly,
      isRemoteTarget,
      isStaleCall,
      nodeKey,
      pushToast,
      saved.applyToBrowser,
      saving,
      t,
      targetNodeId,
    ],
  );

  const handleModeChange = (nextMode: NetworkProxyMode) => {
    if (isFormReadOnly || nextMode === draft.mode) return;
    setTestFeedback({ status: 'idle' });
    setForceAuthReenter(false);
    const nextDraft: ProxyFormDraft = { ...draft, mode: nextMode };
    setDraft(nextDraft);
    if (nextMode !== 'manual') {
      void persistDraft(nextDraft);
    }
  };

  const applyParsedUrl = (rawText: string): boolean => {
    const parsed = parseProxyUrlDraft(rawText);
    if (!parsed) return false;
    setDraft((prev) => ({
      ...prev,
      usePerProtocol: false,
      unified: {
        protocol: parsed.protocol,
        host: parsed.host,
        port: String(parsed.port),
      },
      ...(parsed.username || parsed.password
        ? {
            needAuth: true,
            clearAuth: false,
            username: parsed.username ?? '',
            passwordDraft: parsed.password ?? '',
            editingPassword: Boolean(parsed.password),
          }
        : {}),
    }));
    setForceAuthReenter(false);
    pushToast(t('sections.proxy.pasteParsedToast'), 'info');
    return true;
  };

  const handleUnifiedHostPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData?.getData('text') ?? '';
    if (!pasted) return;
    if (applyParsedUrl(pasted)) {
      event.preventDefault();
    }
  };

  const handleUnifiedHostChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = event.currentTarget.value;
    if (
      nextVal.length - draft.unified.host.length >= 6 &&
      nextVal.includes('://') &&
      applyParsedUrl(nextVal)
    ) {
      return;
    }
    setDraft((prev) => ({
      ...prev,
      unified: { ...prev.unified, host: nextVal },
    }));
  };

  const applyPerProtocolParsedUrl = (
    rowKey: 'http' | 'https' | 'socks5',
    rawText: string,
  ): boolean => {
    const parsed = parseProxyUrlDraft(rawText);
    if (!parsed) return false;
    const nextProtocol: NetworkProxyProtocol =
      rowKey === 'socks5'
        ? 'socks5'
        : rowKey === 'https'
          ? parsed.protocol === 'https'
            ? 'https'
            : 'http'
          : 'http';
    const hadEmbeddedSecret = Boolean(parsed.password || parsed.username);
    setDraft((prev) => ({
      ...prev,
      [rowKey]: {
        protocol: nextProtocol,
        host: parsed.host,
        port: String(parsed.port),
      },
    }));
    setForceAuthReenter(false);
    pushToast(
      t(
        hadEmbeddedSecret
          ? 'sections.proxy.pasteStrippedAuthToast'
          : 'sections.proxy.pasteParsedToast',
      ),
      hadEmbeddedSecret ? 'warning' : 'info',
    );
    return true;
  };

  const handlePerProtocolHostPaste = (
    rowKey: 'http' | 'https' | 'socks5',
    event: React.ClipboardEvent<HTMLInputElement>,
  ) => {
    const pasted = event.clipboardData?.getData('text') ?? '';
    if (!pasted) return;
    if (applyPerProtocolParsedUrl(rowKey, pasted)) {
      event.preventDefault();
    }
  };

  const handlePerProtocolHostChange = (
    rowKey: 'http' | 'https' | 'socks5',
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const nextVal = event.currentTarget.value;
    if (
      nextVal.length - draft[rowKey].host.length >= 6 &&
      nextVal.includes('://') &&
      applyPerProtocolParsedUrl(rowKey, nextVal)
    ) {
      return;
    }
    setDraft((prev) => ({
      ...prev,
      [rowKey]: { ...prev[rowKey], host: nextVal },
    }));
  };

  const handleSaveManual = () => {
    if (isFormReadOnly || saving || needsPasswordReentry || !manualEndpoints.valid) return;
    void persistDraft(draft);
  };

  const handleResetManual = () => {
    setDraft(draftFromSaved(saved));
    setForceAuthReenter(false);
    setTestFeedback({ status: 'idle' });
  };

  const handleRedetect = async () => {
    if (redetecting) return;
    const expectedTargetId = targetNodeId;
    const expectedNodeKey = nodeKey;
    const gen = ++detectGenRef.current;
    setRedetecting(true);
    try {
      let nextDetected: DetectedSystemProxySnapshotDto | null = null;
      if (isOfflineLocal || !isConnected || isDaemonUnsupported) {
        if (canUseLocalBridge && client?.proxy) {
          nextDetected = await client.proxy.detectLocalSystem({ forceRefresh: true });
        }
      } else {
        const scoped = getSettingsScopedClient(expectedTargetId);
        if (typeof scoped.detectSystemProxy === 'function') {
          const resp = await scoped.detectSystemProxy({ forceRefresh: true });
          nextDetected = resp.detected;
        } else if (canUseLocalBridge && client?.proxy) {
          nextDetected = await client.proxy.detectLocalSystem({ forceRefresh: true });
        }
      }
      if (isStaleCall(detectGenRef, gen, expectedTargetId, expectedNodeKey)) return;
      if (nextDetected) {
        setDetectedSystem(nextDetected);
      }
    } catch (error) {
      if (isStaleCall(detectGenRef, gen, expectedTargetId, expectedNodeKey)) return;
      pushToast(presentError(error).message, 'error');
    } finally {
      if (!isStaleCall(detectGenRef, gen, expectedTargetId, expectedNodeKey)) {
        setRedetecting(false);
      }
    }
  };

  const handleTestProxy = async () => {
    if (!canRunConnectivityTest || testFeedback.status === 'testing') return;
    if (draft.mode === 'manual' && !manualEndpoints.valid) return;
    const expectedTargetId = targetNodeId;
    const expectedNodeKey = nodeKey;
    const gen = ++testGenRef.current;
    const draftOverride = buildPatchFromDraft(draft, manualEndpoints);
    setTestFeedback({ status: 'testing' });
    try {
      let result: TestNetworkProxyResponseDto | null = null;
      if (isOfflineLocal || !isConnected || isDaemonUnsupported) {
        if (canUseLocalBridge && client?.proxy) {
          result = await client.proxy.testLocal({ draftOverride });
        }
      } else {
        const scoped = getSettingsScopedClient(expectedTargetId);
        if (typeof scoped.testNetworkProxy === 'function') {
          result = await scoped.testNetworkProxy({ draftOverride });
        } else if (canUseLocalBridge && client?.proxy) {
          result = await client.proxy.testLocal({ draftOverride });
        }
      }
      if (isStaleCall(testGenRef, gen, expectedTargetId, expectedNodeKey)) return;
      if (result) {
        setTestFeedback({ status: 'done', result });
      } else {
        setTestFeedback({ status: 'error', message: t('sections.proxy.testFailedFallback') });
      }
    } catch (error) {
      if (isStaleCall(testGenRef, gen, expectedTargetId, expectedNodeKey)) return;
      const presented = presentError(error);
      setTestFeedback({
        status: 'error',
        message: presented.message || t('sections.proxy.testFailedFallback'),
        detail: presented.detail,
        reason: presented.reason,
      });
    }
  };

  const handleToggleBypassPrivate = (checked: boolean) => {
    if (isFormReadOnly) return;
    const nextDraft: ProxyFormDraft = { ...draft, bypassPrivateRanges: checked };
    setDraft(nextDraft);
    if (draft.mode !== 'manual' || !isManualDraftDirty) {
      void persistDraft(nextDraft, { silentToast: true });
    }
  };

  const handleAddBypassEntry = () => {
    if (isFormReadOnly) return;
    const trimmed = bypassInput.trim();
    if (!trimmed) return;
    if (
      draft.bypassList.some((item) => item.toLowerCase() === trimmed.toLowerCase()) ||
      LOCKED_LOOPBACK_BYPASS_ENTRIES.some((item) => item.toLowerCase() === trimmed.toLowerCase())
    ) {
      setBypassInput('');
      return;
    }
    const nextDraft: ProxyFormDraft = {
      ...draft,
      bypassList: [...draft.bypassList, trimmed],
    };
    setBypassInput('');
    setDraft(nextDraft);
    if (draft.mode !== 'manual' || !isManualDraftDirty) {
      void persistDraft(nextDraft, { silentToast: true });
    }
  };

  const handleRemoveBypassEntry = (entry: string) => {
    if (isFormReadOnly) return;
    const nextDraft: ProxyFormDraft = {
      ...draft,
      bypassList: draft.bypassList.filter((item) => item !== entry),
    };
    setDraft(nextDraft);
    if (draft.mode !== 'manual' || !isManualDraftDirty) {
      void persistDraft(nextDraft, { silentToast: true });
    }
  };

  const handleToggleScope = (field: 'applyToHarnesses' | 'applyToTerminal' | 'applyToBrowser', checked: boolean) => {
    if (isFormReadOnly) return;
    const nextDraft: ProxyFormDraft = { ...draft, [field]: checked };
    setDraft(nextDraft);
    if (field === 'applyToBrowser') {
      void persistDraft(nextDraft, { silentToast: true, browserOnly: true });
      return;
    }
    if (draft.mode !== 'manual' || !isManualDraftDirty) {
      void persistDraft(nextDraft, { silentToast: true });
    }
  };

  const handleSwitchToLocal = () => {
    const liveLocal = devices.find(
      (d) => d.isLocal && (d.status === 'connected' || d.reconnecting),
    );
    if (liveLocal) {
      useSettingsTargetNodeStore.getState().setSelectedNodeId(liveLocal.deviceId);
    } else if (isElectron) {
      useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);
    }
  };

  const remoteDeviceDisplayName =
    device?.alias?.trim() || device?.hostname?.trim() || targetNodeId || '';
  const canSwitchToLocal =
    isElectron ||
    devices.some((d) => d.isLocal && (d.status === 'connected' || d.reconnecting));

  const detectedSourceKey =
    detectedSystem && KNOWN_SYSTEM_SOURCES.has(detectedSystem.source)
      ? detectedSystem.source
      : 'none';
  const detectedEndpoints: Array<{ readonly label: string; readonly value: string }> = [];
  if (detectedSystem?.http) {
    detectedEndpoints.push({ label: 'HTTP', value: formatEndpointText(detectedSystem.http) });
  }
  if (detectedSystem?.https) {
    detectedEndpoints.push({ label: 'HTTPS', value: formatEndpointText(detectedSystem.https) });
  }
  if (detectedSystem?.socks5) {
    detectedEndpoints.push({ label: 'SOCKS5', value: formatEndpointText(detectedSystem.socks5) });
  }

  const showLowerSections =
    draft.mode !== 'direct' ||
    focusRowId === 'settings-row-proxy-bypass' ||
    focusRowId === 'settings-row-proxy-scope';

  const renderTestFeedback = () => {
    if (testFeedback.status === 'idle') return null;

    if (testFeedback.status === 'testing') {
      return (
        <div
          data-slot="proxy-test-feedback"
          role="status"
          className="mt-3 flex items-center gap-2 rounded-lg bg-muted/55 px-3.5 py-2.5 text-[12.5px] text-muted-foreground"
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('sections.proxy.testingStatus')}</span>
        </div>
      );
    }

    if (testFeedback.status === 'done' && testFeedback.result.ok) {
      const res = testFeedback.result;
      const headline =
        res.effectiveMode === 'direct'
          ? t('sections.proxy.testOkDirect', { latencyMs: Math.max(0, Math.round(res.latencyMs)) })
          : t('sections.proxy.testOkProxy', { latencyMs: Math.max(0, Math.round(res.latencyMs)) });
      return (
        <div
          data-slot="proxy-test-feedback"
          data-status="ok"
          role="status"
          className="mt-3 space-y-2 rounded-lg border border-border/75 bg-secondary/45 px-3.5 py-2.5 text-[12.5px] text-foreground"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span className="font-medium">{headline}</span>
          </div>
          {res.resolvedRoute || res.httpStatus > 0 ? (
            <details data-slot="proxy-test-technical-details" className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">
                {t('sections.proxy.technicalDetailsToggle')}
              </summary>
              <div className="mt-1.5 space-y-0.5 rounded-md bg-background/75 p-2 font-mono text-[11px] select-text">
                {res.resolvedRoute ? (
                  <div>
                    {t('sections.proxy.technicalDetailsRoute')}: {res.resolvedRoute}
                  </div>
                ) : null}
                {res.httpStatus > 0 ? (
                  <div>
                    {t('sections.proxy.technicalDetailsStatus')}: {res.httpStatus}
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </div>
      );
    }

    const failResult = testFeedback.status === 'done' ? testFeedback.result : null;
    const failMessage = failResult
      ? presentStructuredError({
          errorReason: failResult.errorReason,
          fallbackMessage: failResult.message || t('sections.proxy.testFailedFallback'),
        }).message
      : testFeedback.status === 'error'
        ? testFeedback.message
        : t('sections.proxy.testFailedFallback');
    const detailRoute = failResult?.resolvedRoute ?? '';
    const detailStatus = failResult?.httpStatus ?? 0;
    const detailReason =
      failResult?.errorReason || (testFeedback.status === 'error' ? testFeedback.reason : '') || '';
    const detailRaw =
      failResult?.detail || (testFeedback.status === 'error' ? testFeedback.detail : '') || '';
    const hasDetails = Boolean(detailRoute || detailStatus > 0 || detailReason || detailRaw);

    return (
      <div
        data-slot="proxy-test-feedback"
        data-status="error"
        role="alert"
        className="mt-3 space-y-2 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12.5px] text-foreground"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-destructive"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 text-foreground">{failMessage}</span>
        </div>
        {hasDetails ? (
          <details data-slot="proxy-test-technical-details" className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer hover:text-foreground">
              {t('sections.proxy.technicalDetailsToggle')}
            </summary>
            <div className="mt-1.5 space-y-0.5 rounded-md border border-border/60 bg-background/80 p-2 font-mono text-[11px] select-text">
              {detailRoute ? (
                <div>
                  {t('sections.proxy.technicalDetailsRoute')}: {detailRoute}
                </div>
              ) : null}
              {detailStatus > 0 ? (
                <div>
                  {t('sections.proxy.technicalDetailsStatus')}: {detailStatus}
                </div>
              ) : null}
              {detailReason ? (
                <div>
                  {t('sections.proxy.technicalDetailsReason')}: {detailReason}
                </div>
              ) : null}
              {detailRaw ? <div className="break-all">{detailRaw}</div> : null}
            </div>
          </details>
        ) : null}
      </div>
    );
  };

  // 纯远端旧版服务：展示友好升级提示卡片
  if (isRemoteTarget && isDaemonUnsupported) {
    return (
      <div
        aria-label={t('sections.proxy.ariaLabel')}
        data-slot="settings-proxy-section"
        className="flex flex-col gap-5"
      >
        <div
          data-slot="proxy-unsupported-card"
          className="rounded-lg border border-border/80 bg-muted/45 px-4 py-4"
        >
          <div className="text-[14px] font-medium text-foreground">
            {t('sections.proxy.unsupportedTitle')}
          </div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
            {t('sections.proxy.unsupportedDesc')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-label={t('sections.proxy.ariaLabel')}
      data-slot="settings-proxy-section"
      className="flex flex-col gap-6"
    >
      {/* 上下文状态提示横幅（离线本机 / 远端设备 / 远端只读 / 旧版服务提示） */}
      {isOfflineLocal ? (
        <div
          data-slot="proxy-offline-local-banner"
          className="flex items-start gap-2.5 rounded-lg bg-muted/60 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('sections.proxy.offlineLocalBanner')}</span>
        </div>
      ) : null}

      {isRemoteTarget ? (
        <div
          data-slot="proxy-remote-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/60 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {t('sections.proxy.remoteBanner', { deviceName: remoteDeviceDisplayName })}
            </span>
          </div>
          {canSwitchToLocal ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="proxy-switch-to-local-btn"
              onClick={handleSwitchToLocal}
              className="h-7 shrink-0 px-2.5 text-[12px]"
            >
              {t('sections.proxy.switchToLocalButton')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {isRemoteReadOnly ? (
        <div
          data-slot="proxy-remote-readonly-banner"
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('sections.proxy.remoteReadOnlyBanner')}</span>
        </div>
      ) : null}

      {isLocalTarget && isDaemonUnsupported ? (
        <div
          data-slot="proxy-unsupported-card"
          className="rounded-lg border border-border/80 bg-muted/45 px-3.5 py-3 text-[12.5px]"
        >
          <div className="font-medium text-foreground">{t('sections.proxy.unsupportedTitle')}</div>
          <p className="mt-0.5 text-muted-foreground">{t('sections.proxy.unsupportedDesc')}</p>
        </div>
      ) : null}

      {/* 第一段：代理方式 */}
      <SettingsGroupCard
        rowId="settings-row-proxy-mode"
        focused={focusRowId === 'settings-row-proxy-mode'}
        dataSlot="settings-row-proxy-mode"
      >
        <SettingsRow
          title={t('sections.proxy.modeSectionTitle')}
          className="py-2"
        >
          <SettingsSegmentedControl<NetworkProxyMode>
            value={draft.mode}
            disabled={isFormReadOnly || loading || saving}
            ariaLabel={t('sections.proxy.modeAriaLabel')}
            onChange={handleModeChange}
            options={[
              {
                value: 'system',
                label: t('sections.proxy.modes.system'),
                dataSlot: 'proxy-mode-system',
              },
              {
                value: 'manual',
                label: t('sections.proxy.modes.manual'),
                dataSlot: 'proxy-mode-manual',
              },
              {
                value: 'direct',
                label: t('sections.proxy.modes.direct'),
                dataSlot: 'proxy-mode-direct',
              },
            ]}
          />
        </SettingsRow>

        {/* 1A. 自动遵循系统 */}
        {draft.mode === 'system' ? (
          <div
            data-slot="proxy-panel-system"
            className="mt-2 space-y-3 rounded-lg bg-muted/50 px-4 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-[13px]">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    detectedSystem?.active ? 'bg-emphasis' : 'bg-muted-foreground/50',
                  )}
                />
                <span className="font-medium text-foreground">
                  {detectedSystem?.active
                    ? t('sections.proxy.systemDetected')
                    : t('sections.proxy.systemDetectedNone')}
                </span>
                {detectedSystem?.active ? (
                  <span className="text-[11.5px] text-muted-foreground">
                    {t(`sections.proxy.systemSource.${detectedSourceKey}`)}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot="proxy-redetect-btn"
                  disabled={redetecting || (!canUseLocalBridge && !isConnected)}
                  onClick={() => void handleRedetect()}
                  className="h-7 gap-1.5 px-2.5 text-[12px]"
                >
                  <RefreshCw
                    className={cn('size-3.5', redetecting && 'animate-spin')}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>
                    {redetecting
                      ? t('sections.proxy.redetectingButton')
                      : t('sections.proxy.redetectButton')}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="proxy-test-btn"
                  disabled={!canRunConnectivityTest || testFeedback.status === 'testing'}
                  onClick={() => void handleTestProxy()}
                  className="h-7 px-2.5 text-[12px]"
                >
                  {t('sections.proxy.testButton')}
                </Button>
              </div>
            </div>

            {detectedEndpoints.length > 0 ? (
              <div data-slot="proxy-system-endpoints" className="flex flex-wrap gap-2">
                {detectedEndpoints.map((ep) => (
                  <span
                    key={ep.label}
                    className="inline-flex items-center gap-1.5 rounded-md bg-card px-2.5 py-1 text-[12px] text-foreground"
                  >
                    <span className="font-mono text-[10.5px] font-semibold text-emphasis">
                      {ep.label}
                    </span>
                    <span className="font-mono select-text">{ep.value}</span>
                  </span>
                ))}
              </div>
            ) : null}

            {detectedSystem?.pacDetected ? (
              <div
                data-slot="proxy-pac-hint"
                className="flex items-start gap-2 rounded-md border border-amber/30 bg-amber/10 px-3 py-2 text-[12px] leading-relaxed text-foreground"
              >
                <AlertTriangle
                  className="mt-0.5 size-3.5 shrink-0 text-amber"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  {t('sections.proxy.systemPacHint')}
                  {detectedSystem.pacUrlRedacted ? (
                    <span className="ml-1 font-mono text-[11px] text-muted-foreground select-text">
                      {detectedSystem.pacUrlRedacted}
                    </span>
                  ) : null}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 1B. 手动配置 */}
        {draft.mode === 'manual' ? (
          <div
            data-slot="proxy-panel-manual"
            className="mt-2 space-y-3.5 rounded-lg bg-muted/50 px-4 py-4"
          >
            {!draft.usePerProtocol ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[auto_minmax(0,1fr)_104px] sm:items-end">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    {t('sections.proxy.protocolLabel')}
                  </span>
                  <SettingsSegmentedControl<NetworkProxyProtocol>
                    value={draft.unified.protocol}
                    disabled={isFormReadOnly}
                    ariaLabel={t('sections.proxy.protocolAriaLabel')}
                    onChange={(nextProto) =>
                      setDraft((prev) => ({
                        ...prev,
                        unified: { ...prev.unified, protocol: nextProto },
                      }))
                    }
                    options={[
                      { value: 'http', label: 'HTTP', dataSlot: 'proxy-proto-http' },
                      { value: 'https', label: 'HTTPS', dataSlot: 'proxy-proto-https' },
                      { value: 'socks5', label: 'SOCKS5', dataSlot: 'proxy-proto-socks5' },
                    ]}
                  />
                </div>

                <label className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    {t('sections.proxy.hostLabel')}
                  </span>
                  <input
                    type="text"
                    autoComplete="off"
                    disabled={isFormReadOnly}
                    data-slot="proxy-unified-host-input"
                    aria-label={t('sections.proxy.hostLabel')}
                    placeholder={t('sections.proxy.hostPlaceholder')}
                    value={draft.unified.host}
                    onPaste={handleUnifiedHostPaste}
                    onChange={handleUnifiedHostChange}
                    className="h-[34px] w-full rounded-md border border-input bg-card px-2.5 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    {t('sections.proxy.portLabel')}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={isFormReadOnly}
                    data-slot="proxy-unified-port-input"
                    aria-label={t('sections.proxy.portLabel')}
                    placeholder={t('sections.proxy.portPlaceholder')}
                    value={draft.unified.port}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        unified: { ...prev.unified, port: event.currentTarget.value },
                      }))
                    }
                    className="h-[34px] w-full rounded-md border border-input bg-card px-2.5 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                  />
                </label>
              </div>
            ) : (
              <div data-slot="proxy-per-protocol-grid" className="space-y-2.5">
                {(
                  [
                    {
                      key: 'http',
                      label: t('sections.proxy.httpProxyLabel'),
                      portPlaceholder: '8080',
                    },
                    {
                      key: 'https',
                      label: t('sections.proxy.httpsProxyLabel'),
                      portPlaceholder: '8080',
                      hint: t('sections.proxy.perProtocolHttpsFallbackHint'),
                    },
                    {
                      key: 'socks5',
                      label: t('sections.proxy.socks5ProxyLabel'),
                      portPlaceholder: '1080',
                    },
                  ] as const
                ).map((row) => {
                  const rowVal = draft[row.key];
                  return (
                    <div key={row.key} className="space-y-1">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[88px_minmax(0,1fr)_104px] sm:items-center">
                        <span className="text-[12px] font-medium text-muted-foreground">
                          {row.label}
                        </span>
                        <div className="flex min-w-0 items-center gap-2">
                          {row.key === 'https' ? (
                            <SettingsSegmentedControl<'http' | 'https'>
                              value={rowVal.protocol === 'https' ? 'https' : 'http'}
                              disabled={isFormReadOnly}
                              ariaLabel={t('sections.proxy.httpsProtocolAriaLabel')}
                              onChange={(nextProto) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  https: { ...prev.https, protocol: nextProto },
                                }))
                              }
                              options={[
                                { value: 'http', label: 'HTTP', dataSlot: 'proxy-https-proto-http' },
                                { value: 'https', label: 'HTTPS', dataSlot: 'proxy-https-proto-https' },
                              ]}
                            />
                          ) : null}
                          <input
                            type="text"
                            autoComplete="off"
                            disabled={isFormReadOnly}
                            data-slot={`proxy-${row.key}-host-input`}
                            aria-label={`${row.label} ${t('sections.proxy.hostLabel')}`}
                            placeholder={t('sections.proxy.perProtocolHostPlaceholder')}
                            value={rowVal.host}
                            onPaste={(event) => handlePerProtocolHostPaste(row.key, event)}
                            onChange={(event) => handlePerProtocolHostChange(row.key, event)}
                            className="h-[34px] min-w-0 flex-1 rounded-md border border-input bg-card px-2.5 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                          />
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          disabled={isFormReadOnly}
                          data-slot={`proxy-${row.key}-port-input`}
                          aria-label={`${row.label} ${t('sections.proxy.portLabel')}`}
                          placeholder={row.portPlaceholder}
                          value={rowVal.port}
                          onChange={(event) =>
                            setDraft((prev) => ({
                              ...prev,
                              [row.key]: { ...prev[row.key], port: event.currentTarget.value },
                            }))
                          }
                          className="h-[34px] w-full rounded-md border border-input bg-card px-2.5 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                        />
                      </div>
                      {'hint' in row && row.hint ? (
                        <p className="text-[11.5px] text-muted-foreground sm:pl-[96px]">
                          {row.hint}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {manualValidationErrorMessage ? (
              <div
                data-slot="proxy-manual-validation-error"
                role="alert"
                className="flex items-center gap-1.5 text-[12px] text-destructive"
              >
                <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{manualValidationErrorMessage}</span>
              </div>
            ) : null}

            {/* 次级复选开关：按协议分设 / 认证凭据 */}
            <div className="flex flex-wrap items-center gap-5 pt-0.5">
              <ProxyCheckboxOption
                checked={draft.usePerProtocol}
                disabled={isFormReadOnly}
                dataSlot="proxy-per-protocol-checkbox"
                label={t('sections.proxy.perProtocolCheckbox')}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, usePerProtocol: checked }))
                }
              />
              <ProxyCheckboxOption
                checked={draft.needAuth}
                disabled={isFormReadOnly}
                dataSlot="proxy-auth-checkbox"
                label={t('sections.proxy.authCheckbox')}
                onCheckedChange={(checked) => {
                  setForceAuthReenter(false);
                  setDraft((prev) => ({
                    ...prev,
                    needAuth: checked,
                    clearAuth: !checked && saved.authConfigured,
                    ...(checked ? {} : { passwordDraft: '', editingPassword: false }),
                  }));
                }}
              />
            </div>

            {/* 认证凭据区（严禁明文回显；端点变更强制重输或清除） */}
            {draft.needAuth ? (
              <div data-slot="proxy-auth-panel" className="space-y-2.5 pt-1">
                {saved.authConfigured &&
                !draft.clearAuth &&
                !draft.editingPassword &&
                !endpointChangedWithSavedAuth &&
                !forceAuthReenter ? (
                  <div
                    data-slot="proxy-auth-saved-bar"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-card px-3 py-2 text-[12.5px]"
                  >
                    <div className="flex min-w-0 items-center gap-2 text-foreground">
                      <Lock
                        className="size-3.5 shrink-0 text-emphasis"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="truncate">{t('sections.proxy.authSavedHint')}</span>
                      {draft.username.trim() ? (
                        <span className="truncate font-mono text-[11.5px] text-muted-foreground">
                          {draft.username.trim()}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isFormReadOnly}
                        data-slot="proxy-auth-change-btn"
                        onClick={() => setDraft((prev) => ({ ...prev, editingPassword: true }))}
                        className="h-7 px-2 text-[12px]"
                      >
                        {t('sections.proxy.changePasswordButton')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isFormReadOnly}
                        data-slot="proxy-auth-clear-btn"
                        onClick={() => {
                          setForceAuthReenter(false);
                          setDraft((prev) => ({
                            ...prev,
                            needAuth: false,
                            clearAuth: true,
                            username: '',
                            passwordDraft: '',
                            editingPassword: false,
                          }));
                        }}
                        className="h-7 px-2 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        {t('sections.proxy.clearAuthButton')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {needsPasswordReentry ? (
                      <div
                        data-slot="proxy-auth-reenter-warning"
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <AlertTriangle
                            className="mt-0.5 size-3.5 shrink-0 text-amber"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1">
                            {t('sections.proxy.authReenterWarning')}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isFormReadOnly}
                          data-slot="proxy-auth-clear-btn"
                          onClick={() => {
                            setForceAuthReenter(false);
                            setDraft((prev) => ({
                              ...prev,
                              needAuth: false,
                              clearAuth: true,
                              username: '',
                              passwordDraft: '',
                              editingPassword: false,
                            }));
                          }}
                          className="h-6 shrink-0 px-2 text-[11.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          {t('sections.proxy.clearAuthButton')}
                        </Button>
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[12px] font-medium text-muted-foreground">
                          {t('sections.proxy.usernameLabel')}
                        </span>
                        <input
                          type="text"
                          autoComplete="off"
                          disabled={isFormReadOnly}
                          data-slot="proxy-auth-username-input"
                          aria-label={t('sections.proxy.usernameLabel')}
                          placeholder={t('sections.proxy.usernamePlaceholder')}
                          value={draft.username}
                          onChange={(event) =>
                            setDraft((prev) => ({ ...prev, username: event.currentTarget.value }))
                          }
                          className="h-[34px] w-full rounded-md border border-input bg-card px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[12px] font-medium text-muted-foreground">
                          {t('sections.proxy.passwordLabel')}
                        </span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          disabled={isFormReadOnly}
                          data-slot="proxy-auth-password-input"
                          aria-label={t('sections.proxy.passwordLabel')}
                          placeholder={
                            needsPasswordReentry
                              ? t('sections.proxy.passwordReenterPlaceholder')
                              : t('sections.proxy.passwordPlaceholder')
                          }
                          value={draft.passwordDraft}
                          onChange={(event) => {
                            setForceAuthReenter(false);
                            setDraft((prev) => ({
                              ...prev,
                              passwordDraft: event.currentTarget.value,
                            }));
                          }}
                          className="h-[34px] w-full rounded-md border border-input bg-card px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                        />
                      </label>
                    </div>

                    {draft.editingPassword &&
                    saved.authConfigured &&
                    !endpointChangedWithSavedAuth &&
                    !forceAuthReenter ? (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              editingPassword: false,
                              passwordDraft: '',
                            }))
                          }
                          className="h-7 px-2 text-[12px]"
                        >
                          {t('sections.proxy.keepPasswordButton')}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}

            {/* 手动模式底部动作栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="proxy-test-btn"
                disabled={
                  !canRunConnectivityTest ||
                  testFeedback.status === 'testing' ||
                  !manualEndpoints.valid
                }
                onClick={() => void handleTestProxy()}
                className="h-8 px-3 text-[12.5px]"
              >
                {t('sections.proxy.testButton')}
              </Button>

              <div className="flex items-center gap-2">
                {isManualDraftDirty && !isFormReadOnly ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-slot="proxy-reset-btn"
                    disabled={saving}
                    onClick={handleResetManual}
                    className="h-8 px-3 text-[12.5px]"
                  >
                    {t('sections.proxy.resetButton')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  data-slot="proxy-save-btn"
                  disabled={
                    isFormReadOnly ||
                    saving ||
                    needsPasswordReentry ||
                    !manualEndpoints.valid ||
                    !isManualDraftDirty
                  }
                  onClick={handleSaveManual}
                  className="h-8 px-3.5 text-[12.5px]"
                >
                  {saving ? t('sections.proxy.savingButton') : t('sections.proxy.saveButton')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {/* 1C. 不使用代理 */}
        {draft.mode === 'direct' ? (
          <div
            data-slot="proxy-panel-direct"
            className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 px-4 py-3.5"
          >
            <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-muted-foreground">
              {t('sections.proxy.directNotice')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="proxy-test-btn"
              disabled={!canRunConnectivityTest || testFeedback.status === 'testing'}
              onClick={() => void handleTestProxy()}
              className="h-7 shrink-0 px-2.5 text-[12px]"
            >
              {t('sections.proxy.testButton')}
            </Button>
          </div>
        ) : null}

        {renderTestFeedback()}
      </SettingsGroupCard>

      {/* 第二段与第三段：直连名单 + 适用范围 */}
      {showLowerSections ? (
        <>
          <SettingsSectionDivider />
          <SettingsGroupCard
            title={t('sections.proxy.bypassSectionTitle')}
            rowId="settings-row-proxy-bypass"
            focused={focusRowId === 'settings-row-proxy-bypass'}
            dataSlot="settings-row-proxy-bypass"
          >
            <SettingsRow title={t('sections.proxy.lockedLoopbackLabel')}>
              <div data-slot="proxy-locked-loopback-chips" className="flex flex-wrap items-center gap-1.5">
                {LOCKED_LOOPBACK_BYPASS_ENTRIES.map((entry) => (
                  <span
                    key={entry}
                    className="inline-flex h-6 items-center rounded-sm bg-muted/70 px-2 font-mono text-[11.5px] text-muted-foreground"
                  >
                    {entry}
                  </span>
                ))}
              </div>
            </SettingsRow>

            <SettingsRow
              title={t('sections.proxy.bypassPrivateTitle')}
              description={t('sections.proxy.bypassPrivateDesc')}
            >
              <SettingsSwitch
                checked={draft.bypassPrivateRanges}
                disabled={isFormReadOnly || saving}
                onCheckedChange={handleToggleBypassPrivate}
                ariaLabel={t('sections.proxy.bypassPrivateTitle')}
                dataSlot="proxy-bypass-private-switch"
              />
            </SettingsRow>

            <div className="mt-2 space-y-2.5 rounded-lg bg-muted/50 px-4 py-3.5">
              <div className="text-[12px] font-medium text-muted-foreground">
                {t('sections.proxy.customBypassLabel')}
              </div>

              {draft.bypassList.length > 0 ? (
                <div data-slot="proxy-custom-bypass-chips" className="flex flex-wrap gap-1.5">
                  {draft.bypassList.map((entry) => (
                    <span
                      key={entry}
                      className="inline-flex h-6 items-center gap-1 rounded-sm bg-card px-2 font-mono text-[11.5px] text-foreground"
                    >
                      <span className="select-text">{entry}</span>
                      <button
                        type="button"
                        disabled={isFormReadOnly}
                        aria-label={t('sections.proxy.removeBypassAria', { entry })}
                        onClick={() => handleRemoveBypassEntry(entry)}
                        className="inline-flex size-4 items-center justify-center rounded-xs text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                      >
                        <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoComplete="off"
                  disabled={isFormReadOnly}
                  data-slot="proxy-bypass-input"
                  aria-label={t('sections.proxy.customBypassLabel')}
                  placeholder={t('sections.proxy.customBypassPlaceholder')}
                  value={bypassInput}
                  onChange={(event) => setBypassInput(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      handleAddBypassEntry();
                    }
                  }}
                  className="h-[34px] min-w-0 flex-1 rounded-md border border-input bg-card px-2.5 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 select-text tx-fast focus:border-primary/65 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="proxy-bypass-add-btn"
                  disabled={isFormReadOnly || !bypassInput.trim()}
                  onClick={handleAddBypassEntry}
                  className="h-[34px] gap-1 px-3 text-[12.5px]"
                >
                  <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('sections.proxy.addBypassButton')}</span>
                </Button>
              </div>
            </div>
          </SettingsGroupCard>

          <SettingsSectionDivider />
          <SettingsGroupCard
            title={t('sections.proxy.scopeSectionTitle')}
            rowId="settings-row-proxy-scope"
            focused={focusRowId === 'settings-row-proxy-scope'}
            dataSlot="settings-row-proxy-scope"
          >
            <SettingsRow
              title={t('sections.proxy.scopeAppTitle')}
              description={t('sections.proxy.scopeAppDesc')}
            >
              <span className="inline-flex rounded-sm bg-muted/70 px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
                {t('sections.proxy.scopeAppBadge')}
              </span>
            </SettingsRow>

            <SettingsRow
              title={t('sections.proxy.scopeHarnessTitle')}
              description={t('sections.proxy.scopeHarnessDesc')}
            >
              <SettingsSwitch
                checked={draft.applyToHarnesses}
                disabled={isFormReadOnly || saving}
                onCheckedChange={(checked) => handleToggleScope('applyToHarnesses', checked)}
                ariaLabel={t('sections.proxy.scopeHarnessTitle')}
                dataSlot="proxy-scope-harnesses-switch"
              />
            </SettingsRow>

            <SettingsRow
              title={t('sections.proxy.scopeTerminalTitle')}
              description={t('sections.proxy.scopeTerminalDesc')}
            >
              <SettingsSwitch
                checked={draft.applyToTerminal}
                disabled={isFormReadOnly || saving}
                onCheckedChange={(checked) => handleToggleScope('applyToTerminal', checked)}
                ariaLabel={t('sections.proxy.scopeTerminalTitle')}
                dataSlot="proxy-scope-terminal-switch"
              />
            </SettingsRow>

            {isElectron && isLocalTarget ? (
              <SettingsRow
                title={t('sections.proxy.scopeBrowserTitle')}
                description={t('sections.proxy.scopeBrowserDesc')}
              >
                <SettingsSwitch
                  checked={draft.applyToBrowser}
                  disabled={isFormReadOnly || saving}
                  onCheckedChange={(checked) => handleToggleScope('applyToBrowser', checked)}
                  ariaLabel={t('sections.proxy.scopeBrowserTitle')}
                  dataSlot="proxy-scope-browser-switch"
                />
              </SettingsRow>
            ) : null}
          </SettingsGroupCard>
        </>
      ) : null}
    </div>
  );
};
NetworkProxySection.displayName = 'NetworkProxySection';
