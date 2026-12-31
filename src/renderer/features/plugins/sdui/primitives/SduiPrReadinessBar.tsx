/**
 * `[Renderer]` GitHub 最新版风格的 PR 顶部实时合并就绪卡（状态总览横幅 + 三栏悬停自动弹出 / 点击原地固定展开）。
 *
 * @remarks
 * - 零额外网络请求：直接消费 `pr:slug#n:discussion`（及 `overview` 快轨）返回的 `lifecycle`、`checksSummary`、
 *   `reviewsSummary`、`codeOwners` 与 `timeline`；
 * - 交互严格还原最新 GitHub PR Merge Box：
 *   1. 顶部实时状态横幅：双层语义色环圆标 + 实时合并裁决标题与说明 + 右侧快捷动作（标为可审阅 / 紧凑合并控制）；
 *   2. 三栏摘要条（`Checks` / `Comments` / `Approvals`）：鼠标悬停自动弹出悬浮预览卡（`>` 箭头，零布局跳动），
 *      点击则就地固定展开在卡片内部文档流中（`v` 箭头），再次点击收起，切换固定栏带柔和高斯模糊过渡；
 * - 严格遵守 `spec/0007`（自然中文/英文标签，无 Spec-Speak）与 `spec/0008`（100% 语义 Token、6 级 `--z-*`、零 `transition-all`）。
 */

import * as React from 'react';
import { AnimatePresence, m, type Variants } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GitMerge,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  EASE_MICRO,
  EASE_OUT_EXPO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  clampTransientBlurPx,
  clearInlineMotionFilter,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import type { SduiActionHandler } from './context';
import {
  SduiPrLifecycleControls,
  type NormalizedCodeOwnerEntry,
  type NormalizedLifecycleInfo,
} from './SduiEntitySidebarPickers';
import {
  SduiPrReadinessDetailPanel,
  type NormalizedPrCheckSummaryItem,
  type PrReadinessTabKey,
} from './SduiPrReadinessPanels';
import type {
  NormalizedReviewsSummary,
  NormalizedTimelineEntry,
} from './SduiThreadTimelineParts';

export { normalizePrChecksSummary, type NormalizedPrCheckSummaryItem } from './SduiPrReadinessPanels';

// ==============================
// 导出 PR 就绪摘要卡属性与数据模型
// ==============================

export interface NormalizedPrReadinessLifecycle {
  readonly isDraft?: boolean;
  readonly repoArchived?: boolean;
  readonly mergeable?: string;
  readonly mergeStateStatus?: string;
  readonly autoMergeMethod?: string;
  readonly checkRollupState?: string;
  readonly checksTotalCount?: number;
  readonly checksPassedCount?: number;
  readonly checksSkippedCount?: number;
  readonly checksFailedCount?: number;
  readonly checksPendingCount?: number;
  readonly checksWaitingCount?: number;
  readonly totalThreadCount?: number;
  readonly resolvedThreadCount?: number;
  readonly unresolvedThreadCount?: number;
  readonly requiredApprovals?: number;
}

export interface SduiPrReadinessBarProps {
  readonly entityState?: string;
  readonly lifecycle?: NormalizedPrReadinessLifecycle | null;
  readonly fullLifecycle?: NormalizedLifecycleInfo | null;
  readonly checksSummary?: readonly NormalizedPrCheckSummaryItem[];
  readonly timeline?: readonly NormalizedTimelineEntry[];
  readonly codeOwners?: readonly NormalizedCodeOwnerEntry[];
  readonly reviewsSummary?: NormalizedReviewsSummary | null;
  readonly reviewDecision?: string;
  readonly commentCount?: number;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly avatarResolveDataKey?: string;
  readonly repo?: string;
  readonly number?: number;
  readonly viewerLogin?: string;
  readonly viewerAuthenticated?: boolean;
  readonly mergeActionId?: string;
  readonly updateBranchActionId?: string;
  readonly toggleDraftActionId?: string;
  readonly onAction?: SduiActionHandler;
  readonly onOpenChecks?: () => void;
  readonly onOpenComments?: () => void;
  readonly onOpenApprovals?: () => void;
  readonly onJumpToAnchor?: (anchorId: string) => void;
  readonly onJumpToDiffFile?: (filePath: string) => void;
}

/** 从 SDUI `lifecycle` 原始对象安全归一化 PR 就绪摘要与顶部实时状态所需字段。 */
export function normalizePrReadinessLifecycle(
  raw: unknown,
): NormalizedPrReadinessLifecycle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const nonNegInt = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : undefined;
  };
  const normUpper = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : undefined;
  const checkRollupState = normUpper(r.checkRollupState);
  const mergeable = normUpper(r.mergeable);
  const mergeStateStatus = normUpper(r.mergeStateStatus);
  const autoMergeMethod =
    typeof r.autoMergeMethod === 'string' && r.autoMergeMethod.trim()
      ? r.autoMergeMethod.trim().toLowerCase()
      : undefined;
  const checksTotalCount = nonNegInt(r.checksTotalCount);
  const checksFailedCount = nonNegInt(r.checksFailedCount);
  const checksPendingCount = nonNegInt(r.checksPendingCount);
  const checksWaitingCount = nonNegInt(r.checksWaitingCount);
  const checksSkippedCount = nonNegInt(r.checksSkippedCount);
  const explicitPassed = nonNegInt(r.checksPassedCount);
  const checksPassedCount =
    explicitPassed !== undefined
      ? explicitPassed
      : checksTotalCount !== undefined
        ? Math.max(
            0,
            checksTotalCount -
              (checksFailedCount ?? 0) -
              (checksPendingCount ?? 0) -
              (checksWaitingCount ?? 0) -
              (checksSkippedCount ?? 0),
          )
        : undefined;
  const unresolvedThreadCount = nonNegInt(r.unresolvedThreadCount);
  const resolvedThreadCount = nonNegInt(r.resolvedThreadCount);
  const explicitTotalThreads = nonNegInt(r.totalThreadCount);
  const totalThreadCount =
    explicitTotalThreads !== undefined
      ? explicitTotalThreads
      : resolvedThreadCount !== undefined || unresolvedThreadCount !== undefined
        ? (resolvedThreadCount ?? 0) + (unresolvedThreadCount ?? 0)
        : undefined;
  const requiredApprovals = nonNegInt(r.requiredApprovals);

  return {
    ...(typeof r.isDraft === 'boolean' ? { isDraft: r.isDraft } : {}),
    ...(typeof r.repoArchived === 'boolean' ? { repoArchived: r.repoArchived } : {}),
    ...(mergeable ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    ...(autoMergeMethod ? { autoMergeMethod } : {}),
    ...(checkRollupState ? { checkRollupState } : {}),
    ...(checksTotalCount !== undefined ? { checksTotalCount } : {}),
    ...(checksPassedCount !== undefined ? { checksPassedCount } : {}),
    ...(checksSkippedCount !== undefined ? { checksSkippedCount } : {}),
    ...(checksFailedCount !== undefined ? { checksFailedCount } : {}),
    ...(checksPendingCount !== undefined ? { checksPendingCount } : {}),
    ...(checksWaitingCount !== undefined ? { checksWaitingCount } : {}),
    ...(totalThreadCount !== undefined ? { totalThreadCount } : {}),
    ...(resolvedThreadCount !== undefined ? { resolvedThreadCount } : {}),
    ...(unresolvedThreadCount !== undefined ? { unresolvedThreadCount } : {}),
    ...(requiredApprovals !== undefined ? { requiredApprovals } : {}),
  };
}

// ==============================
// 私有进度条与顶部实时状态横幅计算
// ==============================

type ProgressTone = 'done' | 'danger' | 'amber' | 'muted';

interface ProgressSegment {
  readonly key: string;
  readonly ratio: number;
  readonly tone: ProgressTone;
}

type ProgressBarModel =
  | { readonly mode: 'hatched' }
  | { readonly mode: 'solid-muted' }
  | { readonly mode: 'segments'; readonly segments: readonly ProgressSegment[] };

type BannerTone = 'done' | 'amber' | 'danger' | 'purple' | 'muted';

interface BannerStatusModel {
  readonly key: string;
  readonly tone: BannerTone;
  readonly title: string;
  readonly description: string;
  readonly icon: React.ReactNode;
}

const HOVER_OPEN_DELAY_MS = 130;
const HOVER_CLOSE_DELAY_MS = 180;
const EXIT_CORNER_GUARD_MS = 340;

interface ReadinessPanelMotionCustom {
  readonly promoted?: boolean;
  readonly instantExit?: boolean;
}

/** 构造悬停浮出与点击固定面板共用的展卷式高度+柔焦动效 Variants（严格复用 `lib/motion.ts` 唯一弹簧真源）。 */
function buildReadinessPanelVariants(mode: ResolvedMotionMode): Variants {
  const enterBlurPx = clampTransientBlurPx(2.4);
  const exitBlurPx = clampTransientBlurPx(2.0);
  if (mode === 'off') {
    return {
      initial: { opacity: 1, height: 'auto', filter: 'none' },
      animate: { opacity: 1, height: 'auto', filter: 'none', transition: TRANSITION_INSTANT },
      exit: { opacity: 0, transition: TRANSITION_INSTANT },
    };
  }
  if (mode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, filter: 'none', transition: TRANSITION_REDUCED_FADE },
      exit: (custom?: ReadinessPanelMotionCustom) =>
        custom?.instantExit
          ? { opacity: 0, transition: TRANSITION_INSTANT }
          : { opacity: 0, transition: TRANSITION_REDUCED_FADE },
    };
  }
  return {
    initial: (custom?: ReadinessPanelMotionCustom) =>
      custom?.promoted
        ? { opacity: 1, height: 0, filter: 'none' }
        : { opacity: 0, height: 0, filter: `blur(${enterBlurPx}px)` },
    animate: {
      opacity: 1,
      height: 'auto',
      filter: 'none',
      transition: {
        height: SPRING_VELVET_CARD,
        opacity: { duration: 0.18, ease: EASE_OUT_EXPO },
        filter: { duration: 0.2, ease: EASE_OUT_EXPO },
      },
      transitionEnd: {
        filter: 'none',
        willChange: 'auto',
      },
    },
    exit: (custom?: ReadinessPanelMotionCustom) =>
      custom?.instantExit
        ? { opacity: 0, transition: TRANSITION_INSTANT }
        : {
            opacity: 0,
            height: 0,
            filter: `blur(${exitBlurPx}px)`,
            transition: {
              height: SPRING_VELVET_DISMISS,
              opacity: { duration: 0.15, ease: EASE_MICRO },
              filter: { duration: 0.15, ease: EASE_MICRO },
            },
          },
  };
}

const HATCHED_BAR_STYLE: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, color-mix(in srgb, var(--muted-foreground) 24%, transparent) 0px, color-mix(in srgb, var(--muted-foreground) 24%, transparent) 2px, transparent 2px, transparent 6px)',
};

function segmentToneClass(tone: ProgressTone): string {
  switch (tone) {
    case 'done':
      return 'bg-[var(--verdor-done)]';
    case 'danger':
      return 'bg-destructive';
    case 'amber':
      return 'bg-[var(--verdor-amber)]';
    case 'muted':
    default:
      return 'bg-muted-foreground/45';
  }
}

function getBannerRingStyle(tone: BannerTone): {
  readonly outer: React.CSSProperties;
  readonly inner: React.CSSProperties;
} {
  const token =
    tone === 'done'
      ? 'var(--verdor-done)'
      : tone === 'amber'
        ? 'var(--verdor-amber)'
        : tone === 'danger'
          ? 'var(--destructive)'
          : tone === 'purple'
            ? 'var(--label-plugin-indigo, var(--verdor-plum))'
            : 'var(--muted-foreground)';
  return {
    outer: {
      backgroundColor: `color-mix(in srgb, ${token} 15%, transparent)`,
    },
    inner: {
      backgroundColor: `color-mix(in srgb, ${token} 88%, transparent)`,
      color: 'var(--background)',
    },
  };
}

function ReadinessProgressBar({
  cellKey,
  model,
}: {
  readonly cellKey: PrReadinessTabKey;
  readonly model: ProgressBarModel;
}) {
  if (model.mode === 'hatched') {
    return (
      <div
        data-slot={`sdui-pr-readiness-${cellKey}-bar`}
        data-bar-mode="hatched"
        style={HATCHED_BAR_STYLE}
        className="h-1.5 w-full overflow-hidden rounded-full border border-border/45 bg-muted/25"
      />
    );
  }
  if (model.mode === 'solid-muted') {
    return (
      <div
        data-slot={`sdui-pr-readiness-${cellKey}-bar`}
        data-bar-mode="solid-muted"
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/35"
      />
    );
  }
  return (
    <div
      data-slot={`sdui-pr-readiness-${cellKey}-bar`}
      data-bar-mode="segments"
      className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/25"
    >
      {model.segments.map((seg) =>
        seg.ratio > 0 ? (
          <span
            key={seg.key}
            data-segment-tone={seg.tone}
            style={{ width: `${Math.min(100, Math.max(4, Math.round(seg.ratio * 1000) / 10))}%` }}
            className={cn('block h-full shrink-0', segmentToneClass(seg.tone))}
          />
        ) : null,
      )}
    </div>
  );
}

// ==============================
// 导出 PR 顶部实时合并就绪卡组件
// ==============================

/**
 * `[Renderer]` PR 概览顶部实时合并就绪卡：实时状态总览横幅 + 三栏（Checks / Comments / Approvals）
 * 悬停自动弹出预览卡与点击原地固定展开明细面板。
 */
export const SduiPrReadinessBar: React.FC<SduiPrReadinessBarProps> = React.memo(
  function SduiPrReadinessBar({
    entityState = 'open',
    lifecycle,
    fullLifecycle,
    checksSummary = [],
    timeline = [],
    codeOwners,
    reviewsSummary,
    reviewDecision,
    commentCount = 0,
    inlineAvatarMap,
    avatarResolveDataKey,
    repo = '',
    number = 0,
    viewerLogin,
    viewerAuthenticated,
    mergeActionId,
    updateBranchActionId,
    toggleDraftActionId,
    onAction,
    onOpenChecks,
    onOpenComments,
    onOpenApprovals,
    onJumpToAnchor,
    onJumpToDiffFile,
  }) {
    const { t } = useAppTranslation('rightSide');
    const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
    const isWindowVisible = useUiStore((s) => s.isWindowVisible);
    const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
    const panelVariants = React.useMemo(
      () => buildReadinessPanelVariants(effectiveMotionMode),
      [effectiveMotionMode],
    );

    const [pinnedTab, setPinnedTab] = React.useState<PrReadinessTabKey | null>(null);
    const [hoveredTab, setHoveredTab] = React.useState<PrReadinessTabKey | null>(null);
    const [floatingLeaving, setFloatingLeaving] = React.useState(false);
    const [pinnedLeaving, setPinnedLeaving] = React.useState(false);
    const [markingReady, setMarkingReady] = React.useState(false);

    const openTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const leavingGuardTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const promotedFromHoverRef = React.useRef(false);
    const floatingElRef = React.useRef<HTMLDivElement | null>(null);
    const pinnedElRef = React.useRef<HTMLDivElement | null>(null);

    const clearHoverTimers = React.useCallback(() => {
      if (openTimerRef.current) {
        clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }, []);

    const clearLeavingGuard = React.useCallback(() => {
      if (leavingGuardTimerRef.current) {
        clearTimeout(leavingGuardTimerRef.current);
        leavingGuardTimerRef.current = null;
      }
    }, []);

    const armLeavingGuard = React.useCallback(() => {
      clearLeavingGuard();
      leavingGuardTimerRef.current = setTimeout(() => {
        leavingGuardTimerRef.current = null;
        setFloatingLeaving(false);
        setPinnedLeaving(false);
      }, EXIT_CORNER_GUARD_MS);
    }, [clearLeavingGuard]);

    React.useEffect(
      () => () => {
        clearHoverTimers();
        clearLeavingGuard();
      },
      [clearHoverTimers, clearLeavingGuard],
    );

    // 动效关闭或窗口离屏时立刻清理退场占位态
    React.useEffect(() => {
      if (effectiveMotionMode === 'off') {
        clearLeavingGuard();
        setFloatingLeaving(false);
        setPinnedLeaving(false);
      }
    }, [clearLeavingGuard, effectiveMotionMode]);

    // 切换不同 PR 时自动重置固定与悬停状态，杜绝跨 PR 串态
    React.useEffect(() => {
      clearHoverTimers();
      clearLeavingGuard();
      promotedFromHoverRef.current = false;
      setPinnedTab(null);
      setHoveredTab(null);
      setFloatingLeaving(false);
      setPinnedLeaving(false);
    }, [clearHoverTimers, clearLeavingGuard, number, repo]);

    const handleCellMouseEnter = React.useCallback(
      (tab: PrReadinessTabKey) => {
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        if (pinnedTab !== null) return;
        setFloatingLeaving(false);
        if (hoveredTab !== null) {
          setHoveredTab(tab);
          return;
        }
        if (openTimerRef.current) clearTimeout(openTimerRef.current);
        openTimerRef.current = setTimeout(() => {
          openTimerRef.current = null;
          setFloatingLeaving(false);
          setHoveredTab(tab);
        }, HOVER_OPEN_DELAY_MS);
      },
      [hoveredTab, pinnedTab],
    );

    const handleCardMouseEnter = React.useCallback(() => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }, []);

    const handleCardMouseLeave = React.useCallback(() => {
      if (openTimerRef.current) {
        clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      if (pinnedTab !== null) return;
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setHoveredTab((prev) => {
          if (prev !== null && effectiveMotionMode !== 'off') {
            setFloatingLeaving(true);
            armLeavingGuard();
          }
          return null;
        });
      }, HOVER_CLOSE_DELAY_MS);
    }, [armLeavingGuard, effectiveMotionMode, pinnedTab]);

    const handleCellClick = React.useCallback(
      (tab: PrReadinessTabKey) => {
        clearHoverTimers();
        const wasFloating = hoveredTab !== null && pinnedTab === null;
        promotedFromHoverRef.current = wasFloating;
        setFloatingLeaving(false);
        setHoveredTab(null);
        setPinnedTab((prev) => {
          if (prev === tab) {
            if (effectiveMotionMode !== 'off') {
              setPinnedLeaving(true);
              armLeavingGuard();
            }
            return null;
          }
          setPinnedLeaving(false);
          return tab;
        });
      },
      [armLeavingGuard, clearHoverTimers, effectiveMotionMode, hoveredTab, pinnedTab],
    );

    const handleKeyDown = React.useCallback(
      (e: React.KeyboardEvent<HTMLElement>) => {
        if (e.key === 'Escape' && (pinnedTab !== null || hoveredTab !== null)) {
          e.stopPropagation();
          clearHoverTimers();
          if (effectiveMotionMode !== 'off') {
            if (pinnedTab !== null) setPinnedLeaving(true);
            else if (hoveredTab !== null) setFloatingLeaving(true);
            armLeavingGuard();
          }
          setPinnedTab(null);
          setHoveredTab(null);
        }
      },
      [armLeavingGuard, clearHoverTimers, effectiveMotionMode, hoveredTab, pinnedTab],
    );

    // 1. Checks 汇总
    const checksTotal = Math.max(lifecycle?.checksTotalCount ?? 0, checksSummary.length);
    const checksFailed = lifecycle?.checksFailedCount ?? 0;
    const checksWaiting = lifecycle?.checksWaitingCount ?? 0;
    const checksPending = lifecycle?.checksPendingCount ?? 0;
    const checksSkipped =
      lifecycle?.checksSkippedCount ??
      checksSummary.filter((c) => c.bucket === 'skipped').length;
    const checksPassed =
      lifecycle?.checksPassedCount ??
      Math.max(0, checksTotal - checksFailed - checksWaiting - checksPending - checksSkipped);
    const rollup = (lifecycle?.checkRollupState ?? '').toUpperCase();

    let checksSubtitle = '';
    let checksSubtitleClass = 'text-muted-foreground';
    let checksBar: ProgressBarModel = { mode: 'hatched' };
    let checksState = 'empty';

    if (checksTotal > 0) {
      const segments: ProgressSegment[] = [];
      if (checksPassed > 0) {
        segments.push({ key: 'passed', ratio: checksPassed / checksTotal, tone: 'done' });
      }
      if (checksSkipped > 0) {
        segments.push({ key: 'skipped', ratio: checksSkipped / checksTotal, tone: 'muted' });
      }
      if (checksFailed > 0) {
        segments.push({ key: 'failed', ratio: checksFailed / checksTotal, tone: 'danger' });
      }
      if (checksPending + checksWaiting > 0) {
        segments.push({
          key: 'pending',
          ratio: (checksPending + checksWaiting) / checksTotal,
          tone: 'amber',
        });
      }
      checksBar = { mode: 'segments', segments };
      if (checksFailed > 0) {
        checksState = 'failed';
        checksSubtitle = t('sdui.readiness.checksFailed', { count: checksFailed });
        checksSubtitleClass = 'text-destructive';
      } else if (checksWaiting > 0) {
        checksState = 'waiting';
        checksSubtitle = t('sdui.readiness.checksWaiting', { count: checksWaiting });
        checksSubtitleClass = 'text-[var(--verdor-amber)]';
      } else if (checksPending > 0) {
        checksState = 'pending';
        checksSubtitle = t('sdui.readiness.checksRunning', { count: checksPending });
        checksSubtitleClass = 'text-[var(--verdor-amber)]';
      } else {
        checksState = 'passed';
        checksSubtitle = t('sdui.readiness.checksPassed', {
          passed: checksPassed + checksSkipped,
          total: checksTotal,
        });
        checksSubtitleClass = 'text-[var(--verdor-done)]';
      }
    } else if (rollup === 'SUCCESS') {
      checksState = 'passed';
      checksSubtitle = t('sdui.readiness.checksAllPassed');
      checksSubtitleClass = 'text-[var(--verdor-done)]';
      checksBar = { mode: 'segments', segments: [{ key: 'passed', ratio: 1, tone: 'done' }] };
    } else if (rollup === 'FAILURE' || rollup === 'ERROR') {
      checksState = 'failed';
      checksSubtitle = t('sdui.readiness.checksFailedShort');
      checksSubtitleClass = 'text-destructive';
      checksBar = { mode: 'segments', segments: [{ key: 'failed', ratio: 1, tone: 'danger' }] };
    } else if (rollup === 'PENDING' || rollup === 'EXPECTED') {
      checksState = 'pending';
      checksSubtitle = t('sdui.readiness.checksRunningShort');
      checksSubtitleClass = 'text-[var(--verdor-amber)]';
      checksBar = { mode: 'segments', segments: [{ key: 'pending', ratio: 1, tone: 'amber' }] };
    } else {
      checksSubtitle = t('sdui.readiness.checksNone');
    }

    const checksTooltip =
      checksTotal > 0
        ? t('sdui.readiness.checksTooltip', {
            passed: checksPassed,
            failed: checksFailed,
            pending: checksPending + checksWaiting,
          })
        : t('sdui.readiness.checksOpenTitle');

    // 2. Comments / Review Threads 汇总
    const unresolvedThreads = lifecycle?.unresolvedThreadCount ?? 0;
    const resolvedThreads = lifecycle?.resolvedThreadCount ?? 0;
    const totalThreads = Math.max(
      lifecycle?.totalThreadCount ?? 0,
      resolvedThreads + unresolvedThreads,
    );

    let commentsSubtitle = '';
    let commentsSubtitleClass = 'text-muted-foreground';
    let commentsBar: ProgressBarModel = { mode: 'hatched' };
    let commentsState = 'empty';

    if (totalThreads > 0) {
      if (unresolvedThreads > 0) {
        commentsState = 'unresolved';
        commentsSubtitle = t('sdui.readiness.commentsUnresolved', { count: unresolvedThreads });
        commentsSubtitleClass = 'text-[var(--verdor-amber)]';
        const segments: ProgressSegment[] = [];
        if (resolvedThreads > 0) {
          segments.push({ key: 'resolved', ratio: resolvedThreads / totalThreads, tone: 'done' });
        }
        segments.push({
          key: 'unresolved',
          ratio: unresolvedThreads / totalThreads,
          tone: 'amber',
        });
        commentsBar = { mode: 'segments', segments };
      } else {
        commentsState = 'resolved';
        commentsSubtitle = t('sdui.readiness.commentsAllResolved', { count: totalThreads });
        commentsSubtitleClass = 'text-[var(--verdor-done)]';
        commentsBar = {
          mode: 'segments',
          segments: [{ key: 'resolved', ratio: 1, tone: 'done' }],
        };
      }
    } else if (commentCount > 0) {
      commentsSubtitle = t('sdui.readiness.commentsGeneralCount', { count: commentCount });
    } else {
      commentsSubtitle = t('sdui.readiness.commentsNone');
    }

    const commentsTooltip =
      totalThreads > 0
        ? t('sdui.readiness.commentsTooltip', {
            resolved: resolvedThreads,
            total: totalThreads,
            unresolved: unresolvedThreads,
          })
        : t('sdui.readiness.commentsOpenTitle');

    // 3. Approvals 汇总
    const reviewers = reviewsSummary?.reviewers ?? [];
    let approvedCount = 0;
    let changesRequestedCount = 0;
    let pendingReviewerCount = 0;
    for (const rev of reviewers) {
      if (rev.state === 'approved') approvedCount += 1;
      else if (rev.state === 'changes_requested') changesRequestedCount += 1;
      else if (rev.state === 'pending') pendingReviewerCount += 1;
    }
    const decision = String(reviewsSummary?.decision ?? reviewDecision ?? '')
      .trim()
      .toUpperCase();
    const requiredApprovals = lifecycle?.requiredApprovals ?? 0;
    const remainingApprovals = Math.max(0, requiredApprovals - approvedCount);

    let approvalsSubtitle = '';
    let approvalsSubtitleClass = 'text-muted-foreground';
    let approvalsBar: ProgressBarModel = { mode: 'hatched' };
    let approvalsState = 'none';

    if (changesRequestedCount > 0 || decision === 'CHANGES_REQUESTED') {
      approvalsState = 'changes_requested';
      approvalsSubtitle =
        changesRequestedCount > 0
          ? t('sdui.readiness.approvalsChangesRequestedCount', { count: changesRequestedCount })
          : t('sdui.readiness.approvalsChangesRequested');
      approvalsSubtitleClass = 'text-destructive';
      approvalsBar = {
        mode: 'segments',
        segments: [{ key: 'changes', ratio: 1, tone: 'danger' }],
      };
    } else if (requiredApprovals > 0) {
      if (remainingApprovals === 0) {
        approvalsState = 'approved';
        approvalsSubtitle = t('sdui.readiness.approvalsProgress', {
          approved: approvedCount,
          required: requiredApprovals,
        });
        approvalsSubtitleClass = 'text-[var(--verdor-done)]';
        approvalsBar = {
          mode: 'segments',
          segments: [{ key: 'approved', ratio: 1, tone: 'done' }],
        };
      } else {
        approvalsState = 'required';
        approvalsSubtitle = t('sdui.readiness.approvalsStillRequired', { count: remainingApprovals });
        approvalsSubtitleClass = 'text-muted-foreground';
        approvalsBar =
          approvedCount > 0
            ? {
                mode: 'segments',
                segments: [
                  { key: 'approved', ratio: approvedCount / requiredApprovals, tone: 'done' },
                ],
              }
            : { mode: 'solid-muted' };
      }
    } else if (decision === 'APPROVED' || approvedCount > 0) {
      approvalsState = 'approved';
      approvalsSubtitle =
        approvedCount > 0
          ? t('sdui.readiness.approvalsApprovedCount', { count: approvedCount })
          : t('sdui.readiness.approvalsApproved');
      approvalsSubtitleClass = 'text-[var(--verdor-done)]';
      approvalsBar = {
        mode: 'segments',
        segments: [{ key: 'approved', ratio: 1, tone: 'done' }],
      };
    } else if (decision === 'REVIEW_REQUIRED') {
      approvalsState = 'required';
      approvalsSubtitle = t('sdui.readiness.approvalsReviewRequired');
      approvalsBar = { mode: 'solid-muted' };
    } else if (pendingReviewerCount > 0) {
      approvalsState = 'pending';
      approvalsSubtitle = t('sdui.readiness.approvalsPendingCount', {
        count: pendingReviewerCount,
      });
      approvalsBar = { mode: 'solid-muted' };
    } else {
      approvalsSubtitle = t('sdui.readiness.approvalsNone');
    }

    const approvalsTooltip = t('sdui.readiness.approvalsTooltip', {
      approved: approvedCount,
      pending: pendingReviewerCount,
    });

    // 4. 顶部 GitHub 实时状态总览横幅裁决
    const normEntityState = entityState.trim().toLowerCase();
    const isDraft = normEntityState === 'draft' || lifecycle?.isDraft === true;
    const isArchived = lifecycle?.repoArchived === true;
    const mergeStateStatus = (lifecycle?.mergeStateStatus ?? '').toUpperCase();
    const isConflicting = lifecycle?.mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY';

    const banner: BannerStatusModel = (() => {
      if (normEntityState === 'merged') {
        return {
          key: 'merged',
          tone: 'purple',
          title: t('sdui.readiness.statusMergedTitle'),
          description: t('sdui.readiness.statusMergedDesc'),
          icon: <GitMerge className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (normEntityState === 'closed') {
        return {
          key: 'closed',
          tone: 'danger',
          title: t('sdui.readiness.statusClosedTitle'),
          description: t('sdui.readiness.statusClosedDesc'),
          icon: <GitPullRequestClosed className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (isArchived) {
        return {
          key: 'archived',
          tone: 'muted',
          title: t('sdui.readiness.statusArchivedTitle'),
          description: t('sdui.readiness.statusArchivedDesc'),
          icon: <Archive className="size-3.5" strokeWidth={2.1} />,
        };
      }
      if (isDraft) {
        return {
          key: 'draft',
          tone: 'muted',
          title: t('sdui.readiness.statusDraftTitle'),
          description: t('sdui.readiness.statusDraftDesc'),
          icon: <GitPullRequestDraft className="size-3.5" strokeWidth={2.1} />,
        };
      }
      if (isConflicting) {
        return {
          key: 'conflict',
          tone: 'danger',
          title: t('sdui.readiness.statusConflictTitle'),
          description: t('sdui.readiness.statusConflictDesc'),
          icon: <AlertTriangle className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (changesRequestedCount > 0 || decision === 'CHANGES_REQUESTED') {
        return {
          key: 'changes_requested',
          tone: 'danger',
          title: t('sdui.readiness.statusChangesRequestedTitle'),
          description: t('sdui.readiness.statusChangesRequestedDesc'),
          icon: <XCircle className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (checksFailed > 0 || rollup === 'FAILURE' || rollup === 'ERROR') {
        return {
          key: 'checks_failed',
          tone: 'danger',
          title: t('sdui.readiness.statusChecksFailedTitle'),
          description:
            checksFailed > 0
              ? t('sdui.readiness.statusChecksFailedDesc', { count: checksFailed })
              : t('sdui.readiness.statusChecksFailedGenericDesc'),
          icon: <XCircle className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (checksWaiting > 0) {
        return {
          key: 'checks_waiting',
          tone: 'amber',
          title: t('sdui.readiness.statusChecksWaitingTitle'),
          description: t('sdui.readiness.statusChecksWaitingDesc', { count: checksWaiting }),
          icon: <Clock className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (checksPending > 0 || rollup === 'PENDING' || rollup === 'EXPECTED') {
        return {
          key: 'checks_running',
          tone: 'amber',
          title: t('sdui.readiness.statusChecksRunningTitle'),
          description:
            checksPending > 0
              ? t('sdui.readiness.statusChecksRunningDesc', { count: checksPending })
              : t('sdui.readiness.statusChecksRunningGenericDesc'),
          icon: <Loader2 className="size-3.5 animate-spin" strokeWidth={2.2} />,
        };
      }
      if (unresolvedThreads > 0) {
        return {
          key: 'unresolved_comments',
          tone: 'amber',
          title: t('sdui.readiness.statusUnresolvedCommentsTitle'),
          description: t('sdui.readiness.statusUnresolvedCommentsDesc', {
            count: unresolvedThreads,
          }),
          icon: <MessageSquare className="size-3.5" strokeWidth={2.1} />,
        };
      }
      if (remainingApprovals > 0 || decision === 'REVIEW_REQUIRED') {
        return {
          key: 'approval_required',
          tone: 'amber',
          title: t('sdui.readiness.statusApprovalRequiredTitle'),
          description:
            remainingApprovals > 0
              ? t('sdui.readiness.statusApprovalRequiredCountDesc', { count: remainingApprovals })
              : t('sdui.readiness.statusApprovalRequiredDesc'),
          icon: <Clock className="size-3.5" strokeWidth={2.2} />,
        };
      }
      if (mergeStateStatus === 'BEHIND') {
        return {
          key: 'behind',
          tone: 'amber',
          title: t('sdui.readiness.statusBehindTitle'),
          description: t('sdui.readiness.statusBehindDesc'),
          icon: <RefreshCw className="size-3.5" strokeWidth={2.1} />,
        };
      }
      if (mergeStateStatus === 'BLOCKED') {
        return {
          key: 'blocked',
          tone: 'amber',
          title: t('sdui.readiness.statusBlockedTitle'),
          description: t('sdui.readiness.statusBlockedDesc'),
          icon: <ShieldAlert className="size-3.5" strokeWidth={2.1} />,
        };
      }
      if (lifecycle?.autoMergeMethod) {
        return {
          key: 'auto_merge',
          tone: 'done',
          title: t('sdui.readiness.statusAutoMergeTitle'),
          description: t('sdui.readiness.statusAutoMergeDesc'),
          icon: <CheckCircle2 className="size-3.5" strokeWidth={2.2} />,
        };
      }
      return {
        key: 'ready',
        tone: 'done',
        title: t('sdui.readiness.statusReadyTitle'),
        description: t('sdui.readiness.statusReadyDesc'),
        icon: <CheckCircle2 className="size-3.5" strokeWidth={2.2} />,
      };
    })();

    const ringStyle = getBannerRingStyle(banner.tone);
    const isPanelPinned = pinnedTab !== null;
    const isFloatingOpen = !isPanelPinned && hoveredTab !== null;
    // 悬停浮层展开或退场收起期间保持主卡片底角方正衔接，确保左右边框与浮层 100% 连成直线零缺口
    const hasFloatingSurface = !isPanelPinned && (isFloatingOpen || floatingLeaving);
    const hasSeamlessBottom = isPanelPinned || pinnedLeaving || hasFloatingSurface;

    const canMarkReady =
      isDraft &&
      !isArchived &&
      viewerAuthenticated !== false &&
      Boolean(toggleDraftActionId && onAction && repo && number > 0);

    const handleMarkReady = async () => {
      if (!canMarkReady || !toggleDraftActionId || !onAction || markingReady) return;
      setMarkingReady(true);
      try {
        await onAction({
          actionId: toggleDraftActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({ repo, number, draft: false }),
        });
      } finally {
        setMarkingReady(false);
      }
    };

    const showQuickMergeControl =
      !isDraft &&
      normEntityState === 'open' &&
      Boolean(mergeActionId && onAction && repo && number > 0);

    const cells: readonly {
      readonly key: PrReadinessTabKey;
      readonly title: string;
      readonly subtitle: string;
      readonly subtitleClass: string;
      readonly state: string;
      readonly bar: ProgressBarModel;
      readonly tooltip: string;
    }[] = [
      {
        key: 'checks',
        title: t('sdui.readiness.checksTitle'),
        subtitle: checksSubtitle,
        subtitleClass: checksSubtitleClass,
        state: checksState,
        bar: checksBar,
        tooltip: checksTooltip,
      },
      {
        key: 'comments',
        title: t('sdui.readiness.commentsTitle'),
        subtitle: commentsSubtitle,
        subtitleClass: commentsSubtitleClass,
        state: commentsState,
        bar: commentsBar,
        tooltip: commentsTooltip,
      },
      {
        key: 'approvals',
        title: t('sdui.readiness.approvalsTitle'),
        subtitle: approvalsSubtitle,
        subtitleClass: approvalsSubtitleClass,
        state: approvalsState,
        bar: approvalsBar,
        tooltip: approvalsTooltip,
      },
    ];

    const checksCounts = {
      total: checksTotal,
      passed: checksPassed,
      skipped: checksSkipped,
      failed: checksFailed,
      pending: checksPending,
      waiting: checksWaiting,
    };

    return (
      <section
        data-slot="sdui-pr-readiness-bar"
        data-sdui-readiness-status={banner.key}
        data-sdui-readiness-floating={hasFloatingSurface ? 'true' : undefined}
        aria-label={t('sdui.readiness.ariaLabel')}
        onMouseEnter={handleCardMouseEnter}
        onMouseLeave={handleCardMouseLeave}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative mb-5 border border-border bg-card/55 select-none',
          hasFloatingSurface ? 'rounded-t-lg rounded-b-none' : 'rounded-lg',
        )}
      >
        {/* 顶层实时状态总览横幅（参考最新 GitHub PR Merge Box 头部） */}
        <div
          data-slot="sdui-pr-readiness-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-t-lg px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              style={ringStyle.outer}
              className="flex size-8 shrink-0 items-center justify-center rounded-full"
            >
              <span
                style={ringStyle.inner}
                className="flex size-5.5 items-center justify-center rounded-full"
              >
                {banner.icon}
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <div
                data-slot="sdui-pr-readiness-banner-title"
                className="truncate text-[13.5px] font-semibold leading-snug text-foreground"
              >
                {banner.title}
              </div>
              <p
                data-slot="sdui-pr-readiness-banner-desc"
                className="truncate text-[12px] leading-snug text-muted-foreground"
              >
                {banner.description}
              </p>
            </div>
          </div>

          {canMarkReady ? (
            <button
              type="button"
              data-sdui-readiness-mark-ready="true"
              disabled={markingReady}
              onClick={() => void handleMarkReady()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border/80 bg-background/80 px-3 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-55"
            >
              {markingReady ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>
                {markingReady
                  ? t('sdui.readiness.markingReady')
                  : t('sdui.readiness.markReadyAction')}
              </span>
            </button>
          ) : showQuickMergeControl && onAction ? (
            <div
              data-slot="sdui-pr-readiness-merge-action"
              className="shrink-0 min-w-[144px] max-w-[220px]"
            >
              <SduiPrLifecycleControls
                isPR
                entityState={entityState}
                repo={repo}
                number={number}
                lifecycle={fullLifecycle}
                reviewDecision={reviewDecision}
                reviewsSummary={reviewsSummary}
                viewerLogin={viewerLogin}
                viewerAuthenticated={viewerAuthenticated}
                mergeActionId={mergeActionId}
                updateBranchActionId={updateBranchActionId}
                onAction={onAction}
              />
            </div>
          ) : null}
        </div>

        {/* 中层三栏状态条：悬停自动弹出预览（>），点击原地固定展开（v） */}
        <div
          className={cn(
            'grid grid-cols-1 divide-y divide-border/60 border-t border-border/60 sm:grid-cols-3 sm:divide-x sm:divide-y-0',
            !hasSeamlessBottom && 'rounded-b-lg overflow-hidden',
          )}
        >
          {cells.map((cell) => {
            const isCellPinned = pinnedTab === cell.key;
            const isCellHovered = pinnedTab === null && hoveredTab === cell.key;
            const isCellActive = isCellPinned || isCellHovered;
            return (
              <button
                key={cell.key}
                type="button"
                data-sdui-readiness-cell={cell.key}
                data-sdui-readiness-state={cell.state}
                data-sdui-readiness-pinned={isCellPinned ? 'true' : undefined}
                data-sdui-readiness-hovered={isCellHovered ? 'true' : undefined}
                aria-expanded={isCellActive}
                title={cell.tooltip}
                onMouseEnter={() => handleCellMouseEnter(cell.key)}
                onClick={() => handleCellClick(cell.key)}
                className={cn(
                  'group/cell relative flex min-w-0 flex-col gap-2 px-3.5 py-2.5 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  isCellPinned
                    ? 'bg-card text-foreground'
                    : isCellHovered
                      ? 'bg-popover text-popover-foreground'
                      : 'hover:bg-accent/40',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="shrink-0 text-[12px] font-semibold leading-none text-foreground">
                      {cell.title}
                    </span>
                    {cell.subtitle ? (
                      <span
                        data-slot={`sdui-pr-readiness-${cell.key}-subtitle`}
                        className={cn(
                          'min-w-0 truncate text-[11px] leading-none tabular-nums',
                          cell.subtitleClass,
                        )}
                      >
                        {cell.subtitle}
                      </span>
                    ) : null}
                  </div>
                  {isCellPinned ? (
                    <ChevronDown
                      data-sdui-readiness-chevron="down"
                      className="size-3.5 shrink-0 text-foreground tx-fast"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronRight
                      data-sdui-readiness-chevron="right"
                      className={cn(
                        'size-3.5 shrink-0 tx-fast',
                        isCellHovered
                          ? 'translate-x-0.5 text-foreground'
                          : 'text-muted-foreground/65 group-hover/cell:translate-x-0.5 group-hover/cell:text-foreground',
                      )}
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                  )}
                </div>
                <ReadinessProgressBar cellKey={cell.key} model={cell.bar} />
                {isCellPinned ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 -bottom-px z-[1] h-[2px] bg-card"
                  />
                ) : isCellHovered ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 -bottom-px z-[calc(var(--z-popover)+1)] h-[2px] bg-popover"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* 底层固定展开面板：位于主卡片文档流内，丝绒展卷/收起 */}
        <AnimatePresence
          initial={false}
          custom={{ promoted: false, instantExit: false } satisfies ReadinessPanelMotionCustom}
          onExitComplete={() => {
            clearLeavingGuard();
            setPinnedLeaving(false);
          }}
        >
          {pinnedTab ? (
            <m.div
              key="pinned-panel"
              ref={pinnedElRef}
              custom={
                {
                  promoted: promotedFromHoverRef.current,
                  instantExit: false,
                } satisfies ReadinessPanelMotionCustom
              }
              variants={panelVariants}
              initial={effectiveMotionMode === 'off' ? false : 'initial'}
              animate="animate"
              exit="exit"
              onAnimationComplete={() => clearInlineMotionFilter(pinnedElRef.current)}
              className="overflow-hidden rounded-b-lg border-t border-border bg-card text-foreground"
            >
              <SduiPrReadinessDetailPanel
                activeTab={pinnedTab}
                isPinned
                checksSummary={checksSummary}
                checksCounts={checksCounts}
                timeline={timeline}
                reviewsSummary={reviewsSummary}
                codeOwners={codeOwners}
                requiredApprovals={requiredApprovals}
                inlineAvatarMap={inlineAvatarMap}
                avatarResolveDataKey={avatarResolveDataKey}
                onTogglePin={handleCellClick}
                onOpenChecks={onOpenChecks}
                onOpenComments={onOpenComments}
                onOpenApprovals={onOpenApprovals}
                onJumpToAnchor={onJumpToAnchor}
                onJumpToDiffFile={onJumpToDiffFile}
              />
            </m.div>
          ) : null}
        </AnimatePresence>

        {/* 底层悬停浮出预览卡：绝对定位与主卡片外框 1px 精准对齐，零缺口展卷/回卷 */}
        <AnimatePresence
          initial={false}
          custom={{ promoted: false, instantExit: isPanelPinned } satisfies ReadinessPanelMotionCustom}
          onExitComplete={() => {
            clearLeavingGuard();
            setFloatingLeaving(false);
          }}
        >
          {isFloatingOpen && hoveredTab ? (
            <m.div
              key="floating-panel"
              ref={floatingElRef}
              custom={
                {
                  promoted: false,
                  instantExit: isPanelPinned,
                } satisfies ReadinessPanelMotionCustom
              }
              variants={panelVariants}
              initial={effectiveMotionMode === 'off' ? false : 'initial'}
              animate="animate"
              exit="exit"
              onAnimationComplete={() => clearInlineMotionFilter(floatingElRef.current)}
              className="absolute -inset-x-px top-full z-[var(--z-popover)] overflow-hidden rounded-b-lg border-x border-b border-t border-border bg-popover text-popover-foreground shadow-lg"
            >
              <SduiPrReadinessDetailPanel
                activeTab={hoveredTab}
                isPinned={false}
                checksSummary={checksSummary}
                checksCounts={checksCounts}
                timeline={timeline}
                reviewsSummary={reviewsSummary}
                codeOwners={codeOwners}
                requiredApprovals={requiredApprovals}
                inlineAvatarMap={inlineAvatarMap}
                avatarResolveDataKey={avatarResolveDataKey}
                onTogglePin={handleCellClick}
                onOpenChecks={onOpenChecks}
                onOpenComments={onOpenComments}
                onOpenApprovals={onOpenApprovals}
                onJumpToAnchor={onJumpToAnchor}
                onJumpToDiffFile={onJumpToDiffFile}
              />
            </m.div>
          ) : null}
        </AnimatePresence>
      </section>
    );
  },
);
