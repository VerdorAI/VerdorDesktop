/**
 * `[Renderer]` 设置悬浮大卡片「全局指令」独立分组面板（`design/0037` §5、`design/0045`）。
 *
 * @remarks
 * 原设置内「插件、MCP 与指令」页中的插件、MCP 服务与托管技能已迁入顶层「市场 → 已安装」独立画布，
 * 设置中心保留纯粹的设备级全局指令规则（`AGENTS.md` / `CLAUDE.md` / 幽篁全局指令）查看与重载能力，
 * 并附带直达「市场」的轻量导航卡片，保持心智边界清晰。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { useNavigate } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Store,
} from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatLocalFileActionError, useCanOpenLocalFiles } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SettingsGroupCard, SettingsSectionDivider } from '../components/SettingRow';
import type { SettingsTranslator } from '../searchIndex';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link GlobalInstructionsSection} 组件属性。 */
export interface GlobalInstructionsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

interface OptionalPathOpener {
  openPath?: (targetPath: string) => Promise<unknown>;
}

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

function formatInstructionSourceLabel(source: string | undefined, t: SettingsTranslator): string {
  switch (source) {
    case 'INSTRUCTION_SOURCE_VERDOR':
      return t('sections.instructions.sourceVerdor');
    case 'INSTRUCTION_SOURCE_AGENTS':
      return 'AGENTS.md';
    case 'INSTRUCTION_SOURCE_CLAUDE':
      return 'CLAUDE.md';
    case 'INSTRUCTION_SOURCE_NONE':
      return t('sections.instructions.sourceNone');
    default:
      return t('sections.instructions.sourceDefault');
  }
}

function formatByteSize(raw: string | number | undefined): string {
  const bytes = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * `[Renderer]` 设置悬浮大卡片「全局指令」分组内容面板。
 */
export const GlobalInstructionsSection: React.FC<GlobalInstructionsSectionProps> = ({
  focusRowId,
}) => {
  const { t } = useAppTranslation('settings');
  const navigate = useNavigate();
  const {
    targetNodeId,
    configSummary: storeConfigSummary,
    nodeKey,
  } = useSettingsTargetDevice();
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);
  const pushToast = useUiStore((s) => s.pushToast);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);

  const capabilities = getPlatformCapabilities();
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

  const [globalInstruction, setGlobalInstruction] =
    React.useState<GetConfigSummaryResponse__Output['globalInstruction']>(
      storeConfigSummary?.globalInstruction ?? null,
    );
  const [instructionLoading, setInstructionLoading] = React.useState(false);
  const [instructionError, setInstructionError] = React.useState<string | null>(null);
  const [instructionUnsupported, setInstructionUnsupported] = React.useState(false);
  const [copiedPath, setCopiedPath] = React.useState(false);
  const instructionGenRef = React.useRef(0);

  React.useEffect(() => {
    if (storeConfigSummary?.globalInstruction !== undefined) {
      setGlobalInstruction(storeConfigSummary.globalInstruction ?? null);
    }
  }, [storeConfigSummary?.globalInstruction]);

  const loadGlobalInstruction = React.useCallback(
    async (notifyOnSuccess = false) => {
      const targetId = targetNodeIdRef.current;
      const client = getSettingsScopedClient(targetId);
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
        void refreshConfigSummary(targetId ?? undefined).catch(() => {});
        if (notifyOnSuccess) {
          pushToast(t('sections.instructions.toasts.reloaded'));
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
    [pushToast, refreshConfigSummary, t],
  );

  React.useEffect(() => {
    void loadGlobalInstruction(false);
    return () => {
      instructionGenRef.current += 1;
    };
  }, [nodeKey, loadGlobalInstruction]);

  const canOpenLocalFiles = useCanOpenLocalFiles(targetNodeId);

  const handleOpenInstructionPath = React.useCallback(async () => {
    const targetPath = globalInstruction?.path?.trim();
    if (!targetPath) return;
    const client = getSettingsScopedClient(targetNodeId) as ReturnType<typeof getVerdorClient> &
      OptionalPathOpener;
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
        pushToast(t('sections.instructions.toasts.copied'));
        window.setTimeout(() => setCopiedPath(false), 1800);
      } catch {
        pushToast(t('sections.instructions.toasts.copyFailed'), 'warning');
      }
    }
  }, [canOpenLocalFiles, globalInstruction?.path, pushToast, t, targetNodeId]);

  const handleOpenMarketInstalled = React.useCallback(() => {
    closeSettingsModal();
    if (targetNodeId) {
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: targetNodeId } as never,
        search: { view: 'installed', tab: 'plugins' } as never,
      });
    }
  }, [closeSettingsModal, navigate, targetNodeId]);

  const runtimeClient = getSettingsScopedClient(targetNodeId) as ReturnType<typeof getVerdorClient> &
    OptionalPathOpener;
  const canOpenSystemPath =
    canOpenLocalFiles &&
    capabilities.runtime === 'electron' &&
    typeof runtimeClient.openPath === 'function';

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
    <div data-slot="settings-section-instructions" className="flex flex-col gap-6">
      <SettingsGroupCard
        rowId="settings-row-global-instructions"
        focused={focusRowId === 'settings-row-global-instructions'}
        dataSlot="settings-instructions-card"
        title={
          <span className="inline-flex items-center gap-2">
            <FileText className="size-4 text-emphasis" strokeWidth={1.75} />
            <span>{t('sections.instructions.title')}</span>
          </span>
        }
        description={t('sections.instructions.description')}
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
                    <span>{t('sections.instructions.openInEditor')}</span>
                  </>
                ) : copiedPath ? (
                  <>
                    <Check className="size-3.5 text-emphasis" strokeWidth={1.75} />
                    <span>{t('sections.instructions.copiedPath')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" strokeWidth={1.75} />
                    <span>{t('sections.instructions.copyPath')}</span>
                  </>
                )}
              </Button>
            ) : null}
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={instructionLoading}
              loadingText={t('sections.instructions.loadingBtn')}
              data-slot="settings-global-instruction-reload-btn"
              onClick={() => loadGlobalInstruction(true)}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{t('sections.instructions.reload')}</span>
            </AsyncActionButton>
          </div>
        }
      >
        <div className="pt-1">
          {instructionUnsupported ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>{t('sections.instructions.unsupported')}</span>
            </div>
          ) : instructionError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">
                  {t('sections.instructions.errorTitle')}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadGlobalInstruction(false)}
                >
                  {t('sections.instructions.retry')}
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('sections.instructions.viewDetails')}
                </summary>
                <pre className="mt-1.5 max-h-20 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  <ErrorMessage error={instructionError} />
                </pre>
              </details>
            </div>
          ) : instructionLoading && !globalInstruction ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
              <span>{t('sections.instructions.loading')}</span>
            </div>
          ) : !globalInstruction ||
            globalInstruction.source === 'INSTRUCTION_SOURCE_NONE' ||
            !globalInstruction.path ? (
            <EmptyState
              compact
              bordered
              title={t('sections.instructions.emptyTitle')}
              description={t('sections.instructions.emptyDescription')}
            />
          ) : (
            <div
              data-slot="settings-global-instruction-summary"
              className="space-y-2.5 rounded-xl border border-border/65 bg-card/60 p-4"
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
                    {t('sections.instructions.fingerprint', {
                      hash: globalInstruction.sha256.slice(0, 12),
                    })}
                  </span>
                ) : (
                  <span>{t('sections.instructions.loadedLatest')}</span>
                )}
                <span className={cn(!canOpenSystemPath && 'text-muted-foreground')}>
                  {capabilities.runtime === 'electron' && !canOpenSystemPath
                    ? t('sections.instructions.copyHint')
                    : t('sections.instructions.editHint')}
                </span>
              </div>
            </div>
          )}
        </div>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 引导前往独立「市场」管理插件、MCP 与托管技能 */}
      <div
        data-slot="settings-instructions-market-bridge"
        className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-card/60 px-4 py-3.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-emphasis/25 bg-emphasis/10 text-emphasis"
          >
            <Store className="size-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-foreground">
              {t('sections.instructions.marketBridgeTitle')}
            </div>
            <div className="truncate text-[12px] text-muted-foreground">
              {t('sections.instructions.marketBridgeDescription')}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="settings-open-market-btn"
          onClick={handleOpenMarketInstalled}
          className="shrink-0"
        >
          <span>{t('sections.instructions.openMarketButton')}</span>
          <ArrowRight className="size-3.5" strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
};
GlobalInstructionsSection.displayName = 'GlobalInstructionsSection';
