import { normalizeBoardLimit } from '@shared/board-preferences';
import { ERROR_REASONS } from '@shared/types/index';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { Activity, CircleDot, KeyRound } from 'lucide-react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { LinkHoverCard } from '@/features/link-preview/LinkHoverCard';
import { classifyLinkTarget } from '@/features/link-preview/linkRouter';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { BoardCard, BoardCompleted } from './BoardCard';
import { BoardRecord, recordClass } from './BoardRecord';

const toneClasses = {
  default: 'text-foreground bg-muted', muted: 'text-muted-foreground bg-muted',
  primary: 'text-primary bg-primary/10', amber: 'text-amber bg-amber/10',
  destructive: 'text-destructive bg-destructive/10',
};

// 插件契约没有独立的生命周期字段，不按颜色或详情猜测完成状态。
function isCompleted(item: LiveBoardStatusItem) {
  return /^(已完成|已关闭|已合并|completed|done|closed|merged)$/i.test(item.value.trim());
}

interface StatusCardError {
  readonly pluginId: string;
  readonly raw: unknown;
  readonly errorReason?: string;
  readonly errorMetadata?: Readonly<Record<string, string>>;
}

export function PluginStatusCard({
  items,
  workspaceRoot,
  sessionId,
  statusLimit = 3,
  embedded = false,
  overlay = false,
  onOpenPluginDetail,
}: {
  items: readonly LiveBoardStatusItem[];
  workspaceRoot: string;
  sessionId?: string;
  statusLimit?: number;
  embedded?: boolean;
  overlay?: boolean;
  onOpenPluginDetail?: (pluginId: string) => void;
}) {
  const { t } = useAppTranslation(['errors', 'rightSide']);
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const [error, setError] = useState<StatusCardError | null>(null);
  const [open, setOpen] = useState(true);
  const limit = normalizeBoardLimit(statusLimit);
  const active = items.filter((item) => !isCompleted(item)).slice(0, limit);
  const completed = items.filter(isCompleted);
  if (!items.length) return null;

  const openPluginDetail = (targetPluginId: string) => {
    if (onOpenPluginDetail) {
      onOpenPluginDetail(targetPluginId);
      return;
    }
    if (router && activeNodeId) {
      void router.navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: activeNodeId } as never,
        search: {
          view: 'installed',
          tab: 'plugins',
          plugin: targetPluginId,
        } as never,
      });
    }
  };

  async function invoke({ pluginId, actionId }: LiveBoardStatusItem) {
    setError(null);
    try {
      const result = await usePluginStore.getState().invokePluginAction({ pluginId, workspaceRoot, sessionId, actionId });
      if (!result?.ok) {
        setError({
          pluginId,
          raw: result?.errorMessage || t('rightSide:board.pluginStatus.actionUnavailable'),
          ...(result?.errorReason ? { errorReason: result.errorReason } : {}),
          ...(result?.errorMetadata ? { errorMetadata: result.errorMetadata } : {}),
        });
      }
    } catch (cause) {
      setError({ pluginId, raw: cause });
    }
  }

  const presentedError = error
    ? error.errorReason
      ? presentStructuredError({
          errorReason: error.errorReason,
          errorMetadata: error.errorMetadata,
          fallbackMessage: typeof error.raw === 'string' ? error.raw : '',
        })
      : presentError(error.raw)
    : null;
  const showSecretRecovery =
    Boolean(error) &&
    presentedError?.reason === ERROR_REASONS.PLUGIN_SECRET_REQUIRED &&
    Boolean(onOpenPluginDetail || (router && activeNodeId));

  function renderStatus(item: LiveBoardStatusItem) {
    const key = `${item.pluginId}:${item.id}`;
    const source = item.pluginLabel || item.pluginId;
    const body = <BoardRecord icon={<CircleDot size={15} />} title={item.label}
      badge={item.value && <span className={`max-w-[45%] truncate rounded px-1.5 text-[11px] leading-[19px] ${toneClasses[item.tone]}`}>{item.value}</span>}
      subtitle={item.detail || source} tail={item.detail && <span className="max-w-[42%] truncate">{source}</span>} />;
    const url = item.actionUrl;
    if (url && /^https?:\/\//i.test(url)) {
      return <LinkHoverCard key={key} href={url} route={classifyLinkTarget(url)} bareTrigger defaultSide="left"
        className={recordClass} triggerWrapperClassName="block w-full" source="plugin" pluginId={item.pluginId}
        card={{ template: 'summary', label: source, title: item.label, end: '', subtitle: '', body: item.detail,
          badges: item.value ? [{ text: item.value, tone: item.tone }] : [], fields: [], footerText: url, canonicalUrl: url }}>
        {body}
      </LinkHoverCard>;
    }
    return <SessionDetailHoverCard key={key} side="left" displayTitle={item.label} activity={{
      status: { label: item.value || source, tone: item.tone === 'default' ? 'muted' : item.tone, dotClassName: 'bg-current' },
      detail: item.detail, footer: source,
    }}>
      {item.actionId ? <button type="button" className={recordClass} onClick={() => invoke(item)}>{body}</button>
        : <div className={recordClass}>{body}</div>}
    </SessionDetailHoverCard>;
  }

  return (
    <BoardCard dataSlot="board-status-card" icon={Activity} title={t('rightSide:board.pluginStatus.title')} embedded={embedded} overlay={overlay}
      collapsible open={open} onToggle={() => setOpen(!open)} aside={active.length + completed.length}>
      {active.map(renderStatus)}
      {completed.length > 0 && <BoardCompleted count={completed.length}>{completed.map(renderStatus)}</BoardCompleted>}
      {error && (
        <div role="alert" data-error-reason={presentedError?.reason} className="space-y-1.5 px-2 pt-1 text-xs text-destructive">
          <ErrorMessage
            error={error.raw}
            errorReason={error.errorReason}
            errorMetadata={error.errorMetadata}
            action={t('rightSide:board.pluginStatus.actionFailed')}
          />
          {showSecretRecovery ? (
            <div>
              <button
                type="button"
                data-slot="plugin-secret-config-btn"
                onClick={() => openPluginDetail(error.pluginId)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 text-[11px] font-medium text-primary tx-fast hover:bg-primary/16"
              >
                <KeyRound className="size-3" strokeWidth={1.75} />
                <span>{t('actions.configurePluginToken')}</span>
              </button>
            </div>
          ) : null}
        </div>
      )}
    </BoardCard>
  );
}
