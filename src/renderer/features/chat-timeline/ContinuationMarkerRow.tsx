/**
 * `[Renderer]` 对话时间线内永久渠道/模型切换分隔标记行与详情展开卡片（`design/0050`）。
 *
 * @remarks
 * 严格遵循 `design/0050 §2.2`、`§2.3`（`spec/0007`）、`spec/0008` 与 `spec/0015`：
 * - 居中低对比度分隔行，渲染于上一轮助手消息与 `marker.firstTurnId` 之间；
 * - 摘要模式展示用户最终确认发送的摘要正文（`select-text`）；
 * - 全文模式提供回看历史原文的跳转锚点按钮（不重复粘贴整份全文）。
 */

import * as React from 'react';
import { ArrowLeftRight, ArrowUpLeft, ChevronDown, Layers, Paperclip } from 'lucide-react';
import { tChat, type TimelineContinuationMarker } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出渠道显示名解析工具与组件属性契约
// ==============================

const KNOWN_CHANNEL_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  bamboo: 'Bamboo',
  codex: 'Codex',
  pi: 'Pi',
  'claude-code': 'Claude Code',
  claude_code: 'Claude Code',
  antigravity: 'Antigravity',
});

/**
 * 将 `providerId` 或 `HarnessKind` 归一化为面向界面的自然中文/品牌渠道名（绝不裸露协议前缀）。
 */
export function resolveContinuationChannelLabel(
  providerId?: string,
  harnessKind?: string,
  providerDisplayNames?: ReadonlyMap<string, string>,
): string {
  const cleanId = (providerId ?? '').trim();
  if (cleanId) {
    const mapped =
      providerDisplayNames?.get(cleanId) ??
      providerDisplayNames?.get(cleanId.toLowerCase()) ??
      KNOWN_CHANNEL_DISPLAY_NAMES[cleanId.toLowerCase()];
    if (mapped) return mapped;
    return cleanId
      .replace(/^custom:/i, '')
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' ');
  }
  const cleanKind = (harnessKind ?? '').trim();
  if (cleanKind && cleanKind !== 'HARNESS_KIND_UNSPECIFIED') {
    const stripped = cleanKind.replace(/^HARNESS_KIND_/i, '').toLowerCase();
    const mapped = KNOWN_CHANNEL_DISPLAY_NAMES[stripped];
    if (mapped) return mapped;
    return stripped
      .split('_')
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' ');
  }
  return tChat('continuation.defaultChannel');
}

function formatMarkerModelLabel(modelProvider?: string, modelId?: string): string {
  const cleanModel = (modelId ?? '').trim();
  if (cleanModel) return cleanModel;
  const cleanProvider = (modelProvider ?? '').trim();
  return cleanProvider || tChat('continuation.defaultModel');
}

function formatMarkerDateTime(rawUnixMs: string | number): string {
  const num = typeof rawUnixMs === 'number' ? rawUnixMs : Number.parseInt(rawUnixMs || '0', 10);
  if (!Number.isFinite(num) || num <= 0) return '';
  const date = new Date(num);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

/**
 * {@link ContinuationMarkerRow} 组件属性。
 */
export interface ContinuationMarkerRowProps {
  /** 永久切换标记领域对象。 */
  readonly marker: TimelineContinuationMarker;
  /** 可选外部渠道名称映射表（由节点目录推导）。 */
  readonly providerDisplayNames?: ReadonlyMap<string, string>;
  /** 可选显式覆盖源渠道展示名。 */
  readonly sourceChannelLabel?: string;
  /** 可选显式覆盖目标渠道展示名。 */
  readonly targetChannelLabel?: string;
  /** 全文模式点击回看历史原文锚点按钮时触发。 */
  readonly onJumpToSource?: (marker: TimelineContinuationMarker) => void;
  /** 默认展开详情（测试或深链聚焦用）。 */
  readonly defaultExpanded?: boolean;
  /** 附加自定义类名。 */
  readonly className?: string;
}

// ==============================
// 导出时间线永久切换标记行组件
// ==============================

/**
 * `[Renderer]` 渲染对话时间线中的永久渠道/模型/账号切换分隔行与可展开接续详情卡（`design/0050`、`design/0068`）。
 */
export const ContinuationMarkerRow = React.memo(function ContinuationMarkerRow({
  marker,
  providerDisplayNames,
  sourceChannelLabel,
  targetChannelLabel,
  onJumpToSource,
  defaultExpanded = false,
  className,
}: ContinuationMarkerRowProps) {
  const { t } = useAppTranslation('chat');
  const [expanded, setExpanded] = React.useState(defaultExpanded);

  const isContextReset =
    marker.reason === 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED' ||
    marker.reason === 'context_reset_required';
  const isSummary =
    marker.mode === 'CONTINUATION_MODE_SUMMARY' || marker.mode === 'summary';

  const resolvedSourceChannel =
    sourceChannelLabel ||
    resolveContinuationChannelLabel(
      marker.sourceProviderId,
      marker.sourceHarnessKind,
      providerDisplayNames,
    );
  const resolvedTargetChannel =
    targetChannelLabel ||
    resolveContinuationChannelLabel(
      marker.targetProviderId,
      marker.targetHarnessKind,
      providerDisplayNames,
    );
  const sourceModel = formatMarkerModelLabel(marker.sourceModelProvider, marker.sourceModelId);
  const targetModel = formatMarkerModelLabel(marker.targetModelProvider, marker.targetModelId);
  const turnCount = Math.max(0, marker.includedTurnCount);
  const formattedTime = formatMarkerDateTime(marker.createdUnixMs);

  const isSameProviderAccountSwitch =
    Boolean(marker.sourceProviderId) &&
    marker.sourceProviderId.trim().toLowerCase() === marker.targetProviderId.trim().toLowerCase() &&
    Boolean(marker.sourceAccountId || marker.targetAccountId) &&
    (marker.sourceAccountId || 'default').trim().toLowerCase() !==
      (marker.targetAccountId || 'default').trim().toLowerCase();
  const srcAccountDisplay =
    marker.sourceAccountLabel ||
    (marker.sourceAccountId === 'default' || !marker.sourceAccountId
      ? t('continuation.localDefaultAccount')
      : marker.sourceAccountId);
  const dstAccountDisplay =
    marker.targetAccountLabel ||
    (marker.targetAccountId === 'default' || !marker.targetAccountId
      ? t('continuation.localDefaultAccount')
      : marker.targetAccountId);

  const headline = isContextReset
    ? isSummary
      ? t('continuation.headlines.contextResetSummary', {
          sourceModel,
          targetModel,
          turns: turnCount,
        })
      : t('continuation.headlines.contextResetFull', {
          sourceModel,
          targetModel,
          turns: turnCount,
        })
    : isSameProviderAccountSwitch
      ? isSummary
        ? t('continuation.headlines.accountSwitchSummary', {
            channel: resolvedTargetChannel,
            sourceAccount: srcAccountDisplay,
            targetAccount: dstAccountDisplay,
            turns: turnCount,
          })
        : t('continuation.headlines.accountSwitchFull', {
            channel: resolvedTargetChannel,
            sourceAccount: srcAccountDisplay,
            targetAccount: dstAccountDisplay,
            turns: turnCount,
          })
      : isSummary
        ? t('continuation.headlines.channelSwitchSummary', {
            sourceChannel: resolvedSourceChannel,
            targetChannel: resolvedTargetChannel,
            turns: turnCount,
          })
        : t('continuation.headlines.channelSwitchFull', {
            sourceChannel: resolvedSourceChannel,
            targetChannel: resolvedTargetChannel,
            turns: turnCount,
          });

  const hasIncludedAttachments = marker.includedAttachmentNames.length > 0;
  const hasOmittedAttachments = marker.omittedAttachmentNames.length > 0;
  const LeadingIcon = isContextReset ? Layers : ArrowLeftRight;

  return (
    <div
      data-slot="continuation-marker"
      data-operation-id={marker.operationId}
      data-first-turn-id={marker.firstTurnId}
      data-mode={isSummary ? 'summary' : 'full'}
      data-reason={isContextReset ? 'context_reset' : 'channel_switch'}
      className={cn('my-3 flex flex-col items-center select-none', className)}
    >
      {/* 居中渐隐细线分隔行（左右透明渐入细线 + 无框图标与低对比度标题，按需展开详情） */}
      <div className="flex w-full items-center gap-4">
        <span
          aria-hidden="true"
          className="h-px flex-1 bg-gradient-to-r from-transparent via-border/50 to-border/85"
        />
        <button
          type="button"
          data-slot="continuation-marker-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="group/cm inline-flex max-w-[min(85%,38rem)] cursor-pointer items-center justify-center gap-2 rounded-md px-1.5 py-0.5 text-[12px] leading-snug text-muted-foreground tx-fast hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
        >
          <LeadingIcon
            className="size-3.5 shrink-0 text-muted-foreground/85 tx-fast group-hover/cm:text-foreground/85"
            strokeWidth={1.65}
            aria-hidden="true"
          />
          <span data-slot="continuation-marker-headline" className="truncate text-center">
            {headline}
          </span>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground/65 tx-fast group-hover/cm:text-foreground/85">
            <span>{expanded ? t('continuation.collapseDetails') : t('continuation.viewDetails')}</span>
            <ChevronDown
              className={cn(
                'size-3 transition-transform duration-150 ease-out',
                expanded && 'rotate-180',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </span>
        </button>
        <span
          aria-hidden="true"
          className="h-px flex-1 bg-gradient-to-l from-transparent via-border/50 to-border/85"
        />
      </div>

      {/* 展开详情卡 */}
      {expanded ? (
        <div
          data-slot="continuation-marker-details"
          className="mt-2.5 w-full rounded-xl border border-border/65 bg-card/75 p-3.5 text-[12px] text-foreground shadow-2xs"
        >
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-[11.5px] sm:grid-cols-2">
            <div className="flex items-baseline gap-2">
              <dt className="shrink-0 text-muted-foreground">{t('continuation.beforeAfter')}</dt>
              <dd className="min-w-0 truncate text-foreground">
                {resolvedSourceChannel} · {sourceModel} → {resolvedTargetChannel} · {targetModel}
              </dd>
            </div>
            {marker.targetRecipientLabel ? (
              <div className="flex items-baseline gap-2">
                <dt className="shrink-0 text-muted-foreground">{t('continuation.targetRecipient')}</dt>
                <dd data-slot="continuation-marker-recipient" className="min-w-0 truncate text-foreground">
                  {marker.targetRecipientLabel}
                </dd>
              </div>
            ) : null}
            {formattedTime ? (
              <div className="flex items-baseline gap-2">
                <dt className="shrink-0 text-muted-foreground">{t('continuation.switchTime')}</dt>
                <dd data-slot="continuation-marker-time" className="font-mono text-muted-foreground tabular">
                  {formattedTime}
                </dd>
              </div>
            ) : null}
            <div className="flex items-baseline gap-2">
              <dt className="shrink-0 text-muted-foreground">{t('continuation.historyScope')}</dt>
              <dd className="text-foreground">
                {isSummary
                  ? t('continuation.scopeSummary', { turns: turnCount })
                  : t('continuation.scopeFull', { turns: turnCount })}
              </dd>
            </div>
          </dl>

          {/* 历史附件携带/未携带清单 */}
          <div
            data-slot="continuation-marker-attachments"
            className="mt-2.5 space-y-1 rounded-lg bg-muted/40 px-2.5 py-2 text-[11.5px]"
          >
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Paperclip className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span>{t('continuation.historyAttachments')}</span>
            </div>
            {hasIncludedAttachments ? (
              <div className="text-foreground/90">
                {t('continuation.includedAttachments', {
                  list: marker.includedAttachmentNames.join(t('continuation.listSeparator')),
                })}
              </div>
            ) : null}
            {hasOmittedAttachments ? (
              <div className="text-muted-foreground">
                {t('continuation.omittedAttachments', {
                  list: marker.omittedAttachmentNames.join(t('continuation.listSeparator')),
                })}
              </div>
            ) : null}
            {!hasIncludedAttachments && !hasOmittedAttachments ? (
              <div className="text-muted-foreground">{t('continuation.noHistoryAttachments')}</div>
            ) : null}
          </div>

          {/* 摘要模式展示最终确认摘要；全文模式提供回看原文锚点按钮 */}
          {isSummary ? (
            <div
              data-slot="continuation-marker-summary"
              className="mt-2.5 space-y-1 rounded-lg border border-border/70 bg-background/60 p-2.5"
            >
              <div className="text-[11px] font-medium text-muted-foreground">
                {t('continuation.sentSummaryTitle')}
              </div>
              <p className="select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground">
                {marker.confirmedSummaryText || t('continuation.noSummaryBody')}
              </p>
            </div>
          ) : (
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-muted-foreground">
                {t('continuation.fullHistoryKeptHint')}
              </span>
              {onJumpToSource ? (
                <button
                  type="button"
                  data-slot="continuation-marker-jump-source-btn"
                  onClick={() => onJumpToSource(marker)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-emphasis/10 px-2.5 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/18"
                >
                  <ArrowUpLeft className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('continuation.jumpToSource')}</span>
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
});
ContinuationMarkerRow.displayName = 'ContinuationMarkerRow';
