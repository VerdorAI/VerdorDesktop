/**
 * `[Renderer]` 设置页 Harness 隔离模式配置与探测能力诚实展示面板。
 *
 * @remarks
 * - 对接 `ConfigService.GetConfigSummary` 与 `ConfigService.UpdateHarnessConfig`，
 *   为每个可配置外部 Harness 提供「Verdor 托管接管（默认）/ 透传引擎原有配置」实时持久化切换；
 * - 依据 `HarnessCapabilities` 诚实展示 `supportsSkillIsolation` 与 `supportsMcpOverride` 探测能力，
 *   绝不伪造外部引擎隔离承诺；
 * - 严格遵守 `incidents/0004` 红线：组件内所有 React Hook 均声明在顶层无条件分支。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { Check, Loader2, Plug, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeHarnessIsolationMode,
  parseConfirmedHarnessIsolationMode,
  type HarnessConfigSummary__Output,
  type HarnessInfo__Output,
  type HarnessIsolationMode,
  type HarnessKind,
} from '@shared/types/index';
import { EmptyState } from '@/components/common';
import { HarnessBrandIcon } from '@/components/icons';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯辅助函数
// ==============================

/**
 * {@link HarnessIsolationPanel} 组件输入属性。
 */
export interface HarnessIsolationPanelProps {
  /** 可选目标设备 ID（多设备下定向经 `client.forNode(effectiveNodeId)` 读写隔离配置）。 */
  targetNodeId?: string | null;
  /** 可选受控 Harness 探测列表；省略时订阅目标设备的 `harnesses`。 */
  harnesses?: readonly HarnessInfo__Output[];
  /** 可选受控初始配置摘要列表（常用于单测预置，不传时挂载自动拉取 `getConfigSummary`）。 */
  initialHarnessConfigs?: readonly HarnessConfigSummary__Output[];
  /** 附加到最外层容器的自定义类名。 */
  className?: string;
}

function tCommon(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(key, {
      ns: 'common',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

/** 隔离模式选项展示元数据（按当前界面语言动态求值）。 */
export const HARNESS_ISOLATION_MODE_OPTIONS: ReadonlyArray<{
  readonly value: HarnessIsolationMode;
  readonly label: string;
  readonly description: string;
}> = Object.freeze([
  Object.freeze({
    value: 'verdor_managed' as const,
    get label() {
      return tCommon('harnessIsolation.modeVerdorManagedLabel');
    },
    get description() {
      return tCommon('harnessIsolation.modeVerdorManagedDesc');
    },
  }),
  Object.freeze({
    value: 'passthrough' as const,
    get label() {
      return tCommon('harnessIsolation.modePassthroughLabel');
    },
    get description() {
      return tCommon('harnessIsolation.modePassthroughDesc');
    },
  }),
]);

/**
 * 判断错误是否为旧版守护进程尚未支持 `UpdateHarnessConfig` 的 `UNIMPLEMENTED` 信号。
 */
export function isHarnessConfigUpdateUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as {
      grpcCode?: unknown;
      code?: unknown;
      rawCode?: unknown;
    };
    const numericCode =
      typeof errObj.grpcCode === 'number'
        ? errObj.grpcCode
        : typeof errObj.code === 'number'
          ? errObj.code
          : null;
    if (numericCode === 12) {
      return true;
    }
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }

  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /"code"\s*:\s*"unimplemented"/i.test(message) ||
    /\bunknown\s+service\b/i.test(message) ||
    /\bunknown\s+method\b/i.test(message) ||
    /UpdateHarnessConfig.*unavailable/i.test(message)
  );
}

/**
 * 解析 Harness 展示名称。
 */
function resolveHarnessTitle(kind: string, displayName?: string, id?: string): string {
  if (displayName?.trim()) return displayName.trim();
  switch (kind) {
    case 'HARNESS_KIND_BAMBOO':
      return tCommon('harnessIsolation.bambooNativeName');
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ACP':
      return 'ACP';
    case 'HARNESS_KIND_ANTIGRAVITY':
      return 'Antigravity';
    default:
      return id || kind || tCommon('harnessIsolation.unknownHarness');
  }
}

interface MergedHarnessItem {
  readonly key: string;
  readonly kind: HarnessKind;
  readonly id: string;
  readonly iconKey?: string;
  readonly displayName: string;
  readonly available: boolean;
  readonly version: string;
  readonly protocol: string;
  readonly isNative: boolean;
  readonly supportsSkillIsolation: boolean;
  readonly supportsMcpOverride: boolean;
  readonly isolationMode: HarnessIsolationMode;
}

function resolveConfigEntryKey(cfg: Pick<HarnessConfigSummary__Output, 'kind' | 'providerId'>): string {
  const pid = (cfg.providerId || '').trim().toLowerCase();
  if (pid) return pid;
  return String(cfg.kind);
}

function resolveHarnessItemKey(h: Pick<HarnessInfo__Output, 'kind' | 'id'>): string {
  const id = (h.id || '').trim().toLowerCase();
  if (id) return id;
  return String(h.kind);
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 设置页 Harness 隔离模式切换与探测能力诚实标注面板。
 */
export const HarnessIsolationPanel: React.FC<HarnessIsolationPanelProps> = ({
  targetNodeId,
  harnesses: propHarnesses,
  initialHarnessConfigs,
  className,
}) => {
  const { t, locale } = useAppTranslation('common');
  const devicesById = useConnectionStore((s) => s.devicesById);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const fallbackStoreHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const pushToast = useUiStore((s) => s.pushToast);

  const effectiveNodeId = React.useMemo(() => {
    const explicit = targetNodeId?.trim() || '';
    if (explicit && explicit !== 'default' && explicit !== 'all') {
      return explicit;
    }
    return focusedNodeId || null;
  }, [focusedNodeId, targetNodeId]);

  const getScopedClient = React.useCallback((): VerdorClient => {
    const client = getVerdorClient();
    const forNode = client.forNode as ((nodeId: string) => VerdorClient) | undefined;
    if (effectiveNodeId && typeof forNode === 'function') {
      return forNode.call(client, effectiveNodeId);
    }
    return client;
  }, [effectiveNodeId]);

  const storeHarnesses =
    (effectiveNodeId ? devicesById[effectiveNodeId]?.harnesses : undefined) ??
    fallbackStoreHarnesses;
  const harnesses = propHarnesses ?? storeHarnesses;

  const [modeByKind, setModeByKind] = React.useState<Record<string, HarnessIsolationMode>>(() => {
    const map: Record<string, HarnessIsolationMode> = {};
    for (const cfg of initialHarnessConfigs ?? []) {
      const mode = normalizeHarnessIsolationMode(cfg.isolationMode);
      map[resolveConfigEntryKey(cfg)] = mode;
      map[String(cfg.kind)] = mode;
    }
    return map;
  });
  const [configOnlyKinds, setConfigOnlyKinds] = React.useState<HarnessConfigSummary__Output[]>(
    () => (initialHarnessConfigs ? [...initialHarnessConfigs] : []),
  );
  const [savingKind, setSavingKind] = React.useState<string | null>(null);
  const [savedKind, setSavedKind] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [unsupportedNotice, setUnsupportedNotice] = React.useState<string | null>(null);
  const writeUnsupported = unsupportedNotice !== null;

  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [optionsByKind, setOptionsByKind] = React.useState<Record<string, Record<string, string>>>(() => {
    const initial: Record<string, Record<string, string>> = {};
    for (const cfg of initialHarnessConfigs ?? []) {
      const opts = { ...(cfg.options ?? {}) };
      initial[resolveConfigEntryKey(cfg)] = opts;
      initial[String(cfg.kind)] = opts;
    }
    return initial;
  });
  const [allowExtensionsOpenByKind, setAllowExtensionsOpenByKind] = React.useState<
    Record<string, boolean>
  >({});
  const [allowExtensionsDraftByKind, setAllowExtensionsDraftByKind] = React.useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    for (const cfg of initialHarnessConfigs ?? []) {
      const ext = cfg.options?.allow_extensions;
      if (typeof ext === 'string') {
        initial[resolveConfigEntryKey(cfg)] = ext;
        initial[String(cfg.kind)] = ext;
      }
    }
    return initial;
  });
  const [savingAllowExtensionsKind, setSavingAllowExtensionsKind] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    if (initialHarnessConfigs !== undefined) return;
    let cancelled = false;
    void getScopedClient()
      .getConfigSummary()
      .then((summary) => {
        if (cancelled || !mountedRef.current) return;
        const list = Array.isArray(summary?.harnesses) ? summary.harnesses : [];
        const nextMap: Record<string, HarnessIsolationMode> = {};
        const nextOpts: Record<string, Record<string, string>> = {};
        const nextDrafts: Record<string, string> = {};
        for (const cfg of list) {
          const entryKey = resolveConfigEntryKey(cfg);
          const kindKey = String(cfg.kind);
          const mode = normalizeHarnessIsolationMode(cfg.isolationMode);
          const opts = { ...(cfg.options ?? {}) };
          nextMap[entryKey] = mode;
          if (!cfg.providerId) nextMap[kindKey] = mode;
          nextOpts[entryKey] = opts;
          if (!cfg.providerId) nextOpts[kindKey] = opts;
          if (typeof cfg.options?.allow_extensions === 'string') {
            nextDrafts[entryKey] = cfg.options.allow_extensions;
            if (!cfg.providerId) nextDrafts[kindKey] = cfg.options.allow_extensions;
          }
        }
        setModeByKind(nextMap);
        setOptionsByKind(nextOpts);
        setAllowExtensionsDraftByKind((prev) => ({ ...nextDrafts, ...prev }));
        setConfigOnlyKinds(list);
      })
      .catch(() => {
        // 离线或旧节点无法获取配置摘要时静默保持默认 verdor_managed，避免干扰页面渲染
      });
    return () => {
      cancelled = true;
    };
  }, [getScopedClient, initialHarnessConfigs]);

  const mergedItems = React.useMemo<MergedHarnessItem[]>(() => {
    const items: MergedHarnessItem[] = [];
    const seenKeys = new Set<string>();
    const seenKinds = new Set<string>();

    for (const harness of harnesses) {
      const idLower = (harness.id || '').trim().toLowerCase();
      if (idLower === 'acp' || idLower === 'generic-acp') continue;
      // 未安装的精选目录项在上方生态分组管理，隔离面板聚焦已安装或原生引擎
      if (
        harness.kind === 'HARNESS_KIND_ACP' &&
        harness.installState === 'HARNESS_INSTALL_STATE_NOT_INSTALLED'
      ) {
        continue;
      }
      const kindStr = String(harness.kind);
      const itemKey = resolveHarnessItemKey(harness);
      if (seenKeys.has(itemKey)) continue;
      seenKeys.add(itemKey);
      if (kindStr !== 'HARNESS_KIND_ACP') seenKinds.add(kindStr);
      const isNative = kindStr === 'HARNESS_KIND_BAMBOO';
      items.push({
        key: itemKey,
        kind: harness.kind as HarnessKind,
        id: harness.id || kindStr,
        iconKey: harness.iconKey || undefined,
        displayName: resolveHarnessTitle(kindStr, harness.displayName, harness.id),
        available: Boolean(harness.available),
        version: harness.version || '',
        protocol: harness.protocol || '',
        isNative,
        supportsSkillIsolation: Boolean(harness.capabilities?.supportsSkillIsolation),
        supportsMcpOverride: Boolean(harness.capabilities?.supportsMcpOverride),
        isolationMode: modeByKind[itemKey] ?? modeByKind[kindStr] ?? 'verdor_managed',
      });
    }

    for (const cfg of configOnlyKinds) {
      const kindStr = String(cfg.kind);
      const entryKey = resolveConfigEntryKey(cfg);
      if (
        seenKeys.has(entryKey) ||
        (kindStr !== 'HARNESS_KIND_ACP' && seenKinds.has(kindStr)) ||
        kindStr === 'HARNESS_KIND_UNSPECIFIED'
      ) {
        continue;
      }
      if (kindStr === 'HARNESS_KIND_ACP' && !cfg.providerId) continue;
      seenKeys.add(entryKey);
      if (kindStr !== 'HARNESS_KIND_ACP') seenKinds.add(kindStr);
      const isNative = kindStr === 'HARNESS_KIND_BAMBOO';
      items.push({
        key: entryKey,
        kind: cfg.kind as HarnessKind,
        id: cfg.providerId || kindStr,
        displayName: resolveHarnessTitle(kindStr, undefined, cfg.providerId),
        available: Boolean(cfg.enabled),
        version: '',
        protocol: '',
        isNative,
        supportsSkillIsolation: false,
        supportsMcpOverride: false,
        isolationMode:
          modeByKind[entryKey] ??
          modeByKind[kindStr] ??
          normalizeHarnessIsolationMode(cfg.isolationMode),
      });
    }

    return items;
  }, [configOnlyKinds, harnesses, locale, modeByKind]);

  const handleChangeIsolationMode = React.useCallback(
    async (item: MergedHarnessItem, nextMode: HarnessIsolationMode) => {
      const itemKey = item.key;
      if (savingKind !== null || item.isolationMode === nextMode || writeUnsupported) return;

      const previousMode = item.isolationMode;
      setSavingKind(itemKey);
      setSavedKind(null);
      setErrorText(null);
      setModeByKind((prev) => ({ ...prev, [itemKey]: nextMode }));

      try {
        const updated = await getScopedClient().updateHarnessConfig({
          kind: item.kind,
          ...(item.kind === 'HARNESS_KIND_ACP' && item.id ? { providerId: item.id } : {}),
          isolationMode: nextMode,
        });
        if (!mountedRef.current) return;
        const confirmedMode = parseConfirmedHarnessIsolationMode(updated?.isolationMode);
        if (!confirmedMode) {
          // 旧版 Daemon 忽略 isolationMode 字段（返回空或 UNSPECIFIED）：回滚展示态并明确提示降级。
          setModeByKind((prev) => ({ ...prev, [itemKey]: previousMode }));
          setSavedKind(null);
          setUnsupportedNotice(t('harnessIsolation.unsupportedDaemonVersion'));
          setErrorText(null);
          return;
        }
        if (confirmedMode !== nextMode) {
          // 后端明确返回了不同于请求目标的隔离模式：回写后端真实态且绝不误报「已保存」。
          setModeByKind((prev) => ({ ...prev, [itemKey]: confirmedMode }));
          setSavedKind(null);
          setErrorText(t('harnessIsolation.unsupportedDaemonVersion'));
          return;
        }
        setModeByKind((prev) => ({ ...prev, [itemKey]: confirmedMode }));
        setSavedKind(itemKey);
        const modeLabel =
          confirmedMode === 'passthrough'
            ? t('harnessIsolation.modePassthroughLabel')
            : t('harnessIsolation.modeVerdorManagedShort');
        pushToast(
          t('harnessIsolation.switchedToast', {
            name: item.displayName,
            mode: modeLabel,
          }),
        );
      } catch (err) {
        if (!mountedRef.current) return;
        setModeByKind((prev) => ({ ...prev, [itemKey]: previousMode }));
        if (isHarnessConfigUpdateUnimplemented(err)) {
          setUnsupportedNotice(t('harnessIsolation.unsupportedReadonly'));
          setErrorText(null);
        } else {
          setErrorText(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (mountedRef.current) {
          setSavingKind(null);
        }
      }
    },
    [getScopedClient, pushToast, savingKind, t, writeUnsupported],
  );

  const handleSaveAllowExtensions = React.useCallback(
    async (item: MergedHarnessItem) => {
      const itemKey = item.key;
      const kindKey = String(item.kind);
      if (savingAllowExtensionsKind !== null || writeUnsupported) return;
      const rawDraft =
        allowExtensionsDraftByKind[itemKey] ??
        allowExtensionsDraftByKind[kindKey] ??
        optionsByKind[itemKey]?.allow_extensions ??
        optionsByKind[kindKey]?.allow_extensions ??
        '';
      const normalized = rawDraft
        .split(/[\n,]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .join(',');

      setSavingAllowExtensionsKind(itemKey);
      setErrorText(null);
      try {
        const nextOptions: Record<string, string> = {
          ...(optionsByKind[itemKey] ?? optionsByKind[kindKey] ?? {}),
          allow_extensions: normalized,
        };
        const updated = await getScopedClient().updateHarnessConfig({
          kind: item.kind,
          ...(item.kind === 'HARNESS_KIND_ACP' && item.id ? { providerId: item.id } : {}),
          isolationMode: item.isolationMode,
          options: nextOptions,
        });
        if (!mountedRef.current) return;
        const confirmedOptions = { ...(updated?.options ?? nextOptions) };
        const confirmedExt = confirmedOptions.allow_extensions ?? normalized;
        setOptionsByKind((prev) => ({ ...prev, [itemKey]: confirmedOptions }));
        setAllowExtensionsDraftByKind((prev) => ({ ...prev, [itemKey]: confirmedExt }));
        pushToast(t('harnessIsolation.savedAllowExtensionsToast'));
      } catch (err) {
        if (!mountedRef.current) return;
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) {
          setSavingAllowExtensionsKind(null);
        }
      }
    },
    [
      allowExtensionsDraftByKind,
      getScopedClient,
      optionsByKind,
      pushToast,
      savingAllowExtensionsKind,
      t,
      writeUnsupported,
    ],
  );

  return (
    <section
      aria-label={t('harnessIsolation.sectionAria')}
      data-slot="harness-isolation-panel"
      className={cn('space-y-3', className)}
    >
      <div>
        <h3 className="text-[14px] font-medium text-foreground">
          {t('harnessIsolation.title')}
        </h3>
        <p className="text-[12.5px] text-muted-foreground">
          {t('harnessIsolation.description')}
        </p>
      </div>

      {unsupportedNotice ? (
        <div
          role="status"
          data-slot="harness-isolation-unsupported"
          className="rounded-lg border border-amber/35 bg-amber/10 px-3.5 py-2.5 text-[12px] text-foreground"
        >
          {unsupportedNotice}
        </div>
      ) : null}

      {errorText ? (
        <div
          role="alert"
          data-slot="harness-isolation-error"
          className="rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12px] text-destructive"
        >
          {t('harnessIsolation.saveFailed', { message: presentError(errorText).message })}
        </div>
      ) : null}

      {mergedItems.length === 0 ? (
        <EmptyState
          compact
          bordered
          title={t('harnessIsolation.emptyTitle')}
          description={t('harnessIsolation.emptyDescription')}
        />
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {mergedItems.map((item) => {
            const kindKey = String(item.kind);
            const isSaving = savingKind === item.key;
            const isSaved = savedKind === item.key && !isSaving;
            const currentOption =
              HARNESS_ISOLATION_MODE_OPTIONS.find((opt) => opt.value === item.isolationMode) ??
              HARNESS_ISOLATION_MODE_OPTIONS[0];

            return (
              <div
                key={item.key}
                data-slot="harness-isolation-row"
                data-harness-kind={kindKey}
                data-provider-id={item.id}
                className="space-y-2.5 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {/* 左侧引擎信息与诚实能力标签 */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <HarnessBrandIcon
                        kind={kindKey}
                        providerId={item.id}
                        iconKey={item.iconKey}
                        size={18}
                        framed
                        className="shrink-0"
                      />
                      <span className="text-[13.5px] font-medium text-foreground">
                        {item.displayName}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                        {item.available
                          ? item.version || item.protocol || t('harnessIsolation.statusReady')
                          : t('harnessIsolation.statusNotReady')}
                      </span>
                      {isSaved ? (
                        <span
                          data-slot="harness-isolation-saved"
                          className="inline-flex items-center gap-0.5 text-[11px] text-emphasis"
                        >
                          <Check className="size-3" strokeWidth={2} />
                          <span>{t('harnessIsolation.saved')}</span>
                        </span>
                      ) : null}
                    </div>

                    {/* 诚实探测能力标签 */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-slot="capability-skill-isolation"
                        data-supported={item.supportsSkillIsolation ? 'true' : 'false'}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px]',
                          item.supportsSkillIsolation
                            ? 'border-emphasis/30 bg-emphasis/8 text-emphasis'
                            : 'border-amber/35 bg-amber/10 text-amber',
                        )}
                      >
                        {item.supportsSkillIsolation ? (
                          <ShieldCheck className="size-3 shrink-0" strokeWidth={1.75} />
                        ) : (
                          <ShieldAlert className="size-3 shrink-0" strokeWidth={1.75} />
                        )}
                        <span>
                          {item.supportsSkillIsolation
                            ? t('harnessIsolation.skillIsolationSupported')
                            : t('harnessIsolation.skillIsolationUnsupported')}
                        </span>
                      </span>

                      <span
                        data-slot="capability-mcp-override"
                        data-supported={item.supportsMcpOverride ? 'true' : 'false'}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px]',
                          item.supportsMcpOverride
                            ? 'border-emphasis/30 bg-emphasis/8 text-emphasis'
                            : 'border-border bg-muted/60 text-muted-foreground',
                        )}
                      >
                        <Plug className="size-3 shrink-0" strokeWidth={1.75} />
                        <span>
                          {item.supportsMcpOverride
                            ? t('harnessIsolation.mcpOverrideSupported')
                            : t('harnessIsolation.mcpOverrideUnsupported')}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* 右侧配置模式分段切换 */}
                  {item.isNative ? (
                    <span
                      data-slot="harness-native-badge"
                      className="inline-flex shrink-0 items-center rounded-lg border border-emphasis/25 bg-emphasis/8 px-2.5 py-1 text-[12px] text-emphasis"
                    >
                      {t('harnessIsolation.nativeBadge')}
                    </span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-2">
                      {isSaving ? (
                        <Loader2
                          className="size-3.5 text-muted-foreground spin-slow"
                          strokeWidth={1.75}
                        />
                      ) : null}
                      <SegmentedControl
                        role="radiogroup"
                        ariaLabel={t('harnessIsolation.configModeAria', { name: item.displayName })}
                        value={item.isolationMode}
                        disabled={savingKind !== null || writeUnsupported}
                        onChange={(next) => void handleChangeIsolationMode(item, next)}
                        className="bg-muted"
                        options={HARNESS_ISOLATION_MODE_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                          title: opt.description,
                          dataSlot: 'isolation-mode-option',
                          dataAttributes: { 'data-mode': opt.value },
                        }))}
                      />
                    </div>
                  )}
                </div>

                {/* 当前所选配置模式说明 */}
                {!item.isNative ? (
                  <p className="text-[12px] text-muted-foreground">
                    {t('harnessIsolation.configModePrefix', {
                      description: currentOption.description,
                    })}
                  </p>
                ) : null}

                {/* Pi 托管隔离模式下可选扩展白名单 */}
                {!item.isNative &&
                item.kind === 'HARNESS_KIND_PI' &&
                item.isolationMode === 'verdor_managed' ? (
                  <div className="space-y-2 border-t border-border/60 pt-2">
                    <button
                      type="button"
                      data-slot="pi-allow-extensions-toggle"
                      aria-expanded={Boolean(allowExtensionsOpenByKind[item.key])}
                      onClick={() => {
                        const key = item.key;
                        setAllowExtensionsOpenByKind((prev) => ({
                          ...prev,
                          [key]: !prev[key],
                        }));
                      }}
                      className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground tx-fast select-none hover:text-foreground cursor-pointer"
                    >
                      <span>{t('harnessIsolation.allowExtensionsToggle')}</span>
                    </button>

                    {allowExtensionsOpenByKind[item.key] ? (
                      <div
                        data-slot="pi-allow-extensions-panel"
                        className="space-y-2 rounded-lg border border-border/75 bg-muted/35 p-2.5"
                      >
                        <textarea
                          rows={2}
                          data-slot="pi-allow-extensions-input"
                          value={
                            allowExtensionsDraftByKind[item.key] ??
                            allowExtensionsDraftByKind[kindKey] ??
                            optionsByKind[item.key]?.allow_extensions ??
                            optionsByKind[kindKey]?.allow_extensions ??
                            ''
                          }
                          onChange={(e) => {
                            const key = item.key;
                            const nextVal = e.target.value;
                            setAllowExtensionsDraftByKind((prev) => ({
                              ...prev,
                              [key]: nextVal,
                            }));
                          }}
                          placeholder={t('harnessIsolation.allowExtensionsPlaceholder')}
                          className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {t('harnessIsolation.allowExtensionsHint')}
                          </span>
                          <button
                            type="button"
                            data-slot="pi-allow-extensions-save"
                            disabled={savingAllowExtensionsKind !== null || writeUnsupported}
                            onClick={() => void handleSaveAllowExtensions(item)}
                            className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast select-none hover:bg-accent disabled:opacity-55 cursor-pointer"
                          >
                            {savingAllowExtensionsKind === item.key
                              ? t('harnessIsolation.saving')
                              : t('harnessIsolation.saveAllowlist')}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
HarnessIsolationPanel.displayName = 'HarnessIsolationPanel';
