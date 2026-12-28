/**
 * `[Renderer]` 输入舱顶沿 `DockedRim` 内的内置浏览器受控状态条（`design/0061`、`design/0090`）。
 *
 * @remarks
 * 当智能体正在占用内置浏览器标签页（或已由用户接管 / 开发者工具暂停）时，
 * 在输入舱顶沿 `ComposerDockedRim` 中常驻提示占用状态，并提供一键「查看」「接管 / 继续 / 恢复」「收回」操作，
 * 即使右侧浏览器面板处于折叠或切去其他页签状态，用户仍能随时感知并接管浏览器控制权。
 */

import * as React from 'react';
import { Check, Eye, Globe, Hand, Play, RotateCcw, Wrench } from 'lucide-react';
import {
  extractBrowserTempReleaseReason,
  type BrowserControlState,
  type BrowserPaneKey,
  type BrowserSurfaceKey,
  type BrowserTabControlAction,
} from '@shared/types/browser';
import { Button } from '@/components/ui/button';
import { DockedRimRow } from '@/components/ui/docked-rim';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { BrowserPaneRecord, BrowserTabRecord } from '@/stores/browser.store';
import { tComposer } from './composerI18n';

// ==============================
// 导出属性契约与受控标签提取辅助
// ==============================

/** 供输入舱顶沿托盘展示的当前受控浏览器标签摘要。 */
export interface BrowserRimActiveTarget {
  /** 受控标签页 ID。 */
  readonly tabId: string;
  /** 所在右侧分栏槽位键；仅来自远端通知尚无本地标签时为 `null`。 */
  readonly paneKey: BrowserPaneKey | null;
  /** 原生浏览器表面键；无本地可控视图时为 `null`。 */
  readonly surfaceKey: BrowserSurfaceKey | null;
  /** 当前受控状态（严禁为 `'idle'`）。 */
  readonly controlState: Exclude<BrowserControlState, 'idle'>;
  /** 页面可读标题或域名。 */
  readonly title: string;
  /** 当前页面地址（用于标题缺省时提取主机名）。 */
  readonly url?: string;
  /** 是否由用户手动移交给智能体。 */
  readonly handedOffFromUser?: boolean;
  /** 可选暂停或智能体主动临时释放原因（`temp_release:<reason>`）。 */
  readonly pauseReason?: string;
  /** 开发者工具当前是否处于打开状态。 */
  readonly devtoolsOpened?: boolean;
  /** 当前会话下所有处于非空闲受控态的浏览器标签总数。 */
  readonly controlledCount: number;
}

/** {@link BrowserUseRimContent} 组件属性。 */
export interface BrowserUseRimContentProps {
  /** 当前会话正在占用或暂停受控的内置浏览器目标。 */
  readonly target: BrowserRimActiveTarget;
  /** 正在提交控制状态切换请求时禁用按钮防连点。 */
  readonly submitting?: boolean;
  /** 一键展开右侧浏览器并定位到该受控标签页。 */
  readonly onFocusTab?: (paneKey: BrowserPaneKey, tabId: string) => void;
  /** 对该受控标签页发起接管、继续、恢复或收回操作。 */
  readonly onAction?: (
    surfaceKey: BrowserSurfaceKey,
    action: BrowserTabControlAction,
  ) => void | Promise<void>;
}

const CONTROL_STATE_PRIORITY: Readonly<Record<Exclude<BrowserControlState, 'idle'>, number>> = {
  agent_controlled: 4,
  paused_by_devtools: 3,
  agent_standby: 2,
  paused_by_human: 1,
};

const DEFAULT_NEW_TAB_TITLE_RE = /^(?:新标签页|new tab)$/i;

function extractDisplayLabel(title: string, url: string | undefined, fallbackPage: string): string {
  const trimmedTitle = title.trim();
  if (trimmedTitle && !DEFAULT_NEW_TAB_TITLE_RE.test(trimmedTitle)) {
    return trimmedTitle;
  }
  const trimmedUrl = (url ?? '').trim();
  if (trimmedUrl) {
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.host) {
        return parsed.host;
      }
    } catch {
      // 忽略非标准地址格式，回退兜底文案
    }
  }
  return fallbackPage;
}

/**
 * 从当前会话的浏览器双分栏与远端受控状态摘要中，挑出最需要展示于输入舱顶沿托盘的受控标签。
 */
export function selectActiveBrowserRimTarget(
  byPane: Readonly<Record<BrowserPaneKey, BrowserPaneRecord>> | null | undefined,
  remoteControlMap: Readonly<Record<string, BrowserControlState>> | null | undefined,
): BrowserRimActiveTarget | null {
  interface Candidate {
    readonly paneKey: BrowserPaneKey;
    readonly tab: BrowserTabRecord;
    readonly controlState: Exclude<BrowserControlState, 'idle'>;
    readonly isPaneActive: boolean;
  }

  const candidates: Candidate[] = [];
  const countedIds = new Set<string>();

  if (byPane) {
    for (const paneKey of ['pane-0', 'pane-1'] as const) {
      const pane = byPane[paneKey];
      if (!pane) continue;
      for (const tab of pane.tabs) {
        if (!tab.controlState || tab.controlState === 'idle') continue;
        countedIds.add(tab.id);
        candidates.push({
          paneKey,
          tab,
          controlState: tab.controlState,
          isPaneActive: pane.activeTabId === tab.id,
        });
      }
    }
  }

  const remoteEntries: Array<readonly [string, Exclude<BrowserControlState, 'idle'>]> = [];
  if (remoteControlMap) {
    for (const [tabId, controlState] of Object.entries(remoteControlMap)) {
      if (controlState === 'idle') continue;
      countedIds.add(tabId);
      remoteEntries.push([tabId, controlState]);
    }
  }

  const controlledCount = countedIds.size;
  if (controlledCount === 0) {
    return null;
  }

  if (candidates.length > 0) {
    const scoreCandidate = (c: Candidate): number => {
      if (
        c.controlState === 'paused_by_human' &&
        extractBrowserTempReleaseReason(c.tab.pauseReason) !== null
      ) {
        return 5;
      }
      return CONTROL_STATE_PRIORITY[c.controlState];
    };
    candidates.sort((a, b) => {
      const stateDiff = scoreCandidate(b) - scoreCandidate(a);
      if (stateDiff !== 0) return stateDiff;
      if (a.isPaneActive !== b.isPaneActive) return a.isPaneActive ? -1 : 1;
      return 0;
    });
    const best = candidates[0]!;
    return {
      tabId: best.tab.id,
      paneKey: best.paneKey,
      surfaceKey: best.tab.surfaceKey,
      controlState: best.controlState,
      title: best.tab.navState?.title || best.tab.title || '',
      url: best.tab.navState?.url || best.tab.url || '',
      handedOffFromUser: Boolean(best.tab.handedOffFromUser),
      pauseReason: best.tab.pauseReason,
      devtoolsOpened: Boolean(best.tab.devtoolsOpened),
      controlledCount,
    };
  }

  remoteEntries.sort((a, b) => CONTROL_STATE_PRIORITY[b[1]] - CONTROL_STATE_PRIORITY[a[1]]);
  const [fallbackTabId, fallbackState] = remoteEntries[0]!;
  return {
    tabId: fallbackTabId,
    paneKey: null,
    surfaceKey: null,
    controlState: fallbackState,
    title: tComposer('browserRim.fallbackBrowser'),
    controlledCount,
  };
}

// ==============================
// 导出内置浏览器顶沿托盘内容组件
// ==============================

/**
 * `[Renderer]` 供 {@link ComposerDockedRim} 直接承载的内置浏览器占用状态条（不自包外层壳体）。
 */
export const BrowserUseRimContent: React.FC<BrowserUseRimContentProps> = ({
  target,
  submitting = false,
  onFocusTab,
  onAction,
}) => {
  const { t } = useAppTranslation('composer');
  const isAgent = target.controlState === 'agent_controlled';
  const isStandby = target.controlState === 'agent_standby';
  const isHuman = target.controlState === 'paused_by_human';
  const isDevTools = target.controlState === 'paused_by_devtools';
  const tempReleaseReason = isHuman ? extractBrowserTempReleaseReason(target.pauseReason) : null;
  const isTempReleased = tempReleaseReason !== null;

  const pageLabel = extractDisplayLabel(target.title, target.url, t('browserRim.fallbackPage'));
  const extraSuffix =
    target.controlledCount > 1
      ? t('browserRim.extraCountSuffix', { count: target.controlledCount })
      : '';

  const statusText = isAgent
    ? target.handedOffFromUser
      ? t('browserRim.statusAgentHandedOff', { page: pageLabel, extra: extraSuffix })
      : t('browserRim.statusAgent', { page: pageLabel, extra: extraSuffix })
    : isStandby
      ? target.handedOffFromUser
        ? t('browserRim.statusStandbyHandedOff', { page: pageLabel, extra: extraSuffix })
        : t('browserRim.statusStandby', { page: pageLabel, extra: extraSuffix })
      : isHuman
        ? isTempReleased
          ? tempReleaseReason
            ? t('browserRim.statusTempReleased', {
                reason: tempReleaseReason,
                page: pageLabel,
                extra: extraSuffix,
              })
            : t('browserRim.statusTempReleasedDefault', { page: pageLabel, extra: extraSuffix })
          : t('browserRim.statusHuman', { page: pageLabel, extra: extraSuffix })
        : target.devtoolsOpened
          ? t('browserRim.statusDevtoolsOpen', { page: pageLabel, extra: extraSuffix })
          : t('browserRim.statusDevtoolsClosed', { page: pageLabel, extra: extraSuffix });

  const canControl = Boolean(target.surfaceKey && onAction);
  const surfaceKey = target.surfaceKey;

  return (
    <DockedRimRow
      data-slot="browser-active-rim"
      data-tab-id={target.tabId}
      data-control-state={target.controlState}
      data-controlled-count={String(target.controlledCount)}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full',
            isDevTools
              ? 'bg-destructive'
              : isHuman
                ? 'bg-amber'
                : isStandby
                  ? 'bg-muted-foreground'
                  : 'bg-primary',
          )}
        />
        {isDevTools ? (
          <Wrench
            className="size-3.5 shrink-0 text-destructive"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : (
          <Globe
            className={cn(
              'size-3.5 shrink-0',
              isHuman ? 'text-amber' : isStandby ? 'text-muted-foreground' : 'text-emphasis',
            )}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        )}
        <span className="truncate text-[12px] text-foreground">{statusText}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {target.paneKey && onFocusTab ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={submitting}
            data-slot="browser-rim-focus"
            onClick={() => onFocusTab(target.paneKey!, target.tabId)}
          >
            <Eye className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('browserRim.actionView')}</span>
          </Button>
        ) : null}

        {canControl && surfaceKey && (isAgent || isStandby) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={submitting}
            data-slot="browser-rim-pause"
            onClick={() => void onAction!(surfaceKey, 'pause')}
          >
            <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('browserRim.actionTakeover')}</span>
          </Button>
        ) : null}

        {canControl && surfaceKey && isHuman ? (
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={submitting}
            data-slot="browser-rim-resume"
            onClick={() => void onAction!(surfaceKey, 'resume')}
          >
            {isTempReleased ? (
              <Check className="size-3" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
            )}
            <span>
              {isTempReleased ? t('browserRim.actionCompleteResume') : t('browserRim.actionContinue')}
            </span>
          </Button>
        ) : null}

        {canControl && surfaceKey && isDevTools ? (
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={submitting || Boolean(target.devtoolsOpened)}
            data-slot="browser-rim-resume"
            onClick={() => void onAction!(surfaceKey, 'resume')}
          >
            <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('browserRim.actionResume')}</span>
          </Button>
        ) : null}

        {canControl && surfaceKey ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            data-slot="browser-rim-reclaim"
            className="h-6 px-2 text-[11.5px] text-destructive hover:text-destructive"
            onClick={() => void onAction!(surfaceKey, 'reclaim')}
          >
            <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('browserRim.actionReclaim')}</span>
          </Button>
        ) : null}
      </div>
    </DockedRimRow>
  );
};
BrowserUseRimContent.displayName = 'BrowserUseRimContent';
