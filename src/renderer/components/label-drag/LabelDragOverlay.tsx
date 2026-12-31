/**
 * `[Renderer]` 物理随风摇曳 Label 拖拽全局顶层悬浮动画渲染器。
 *
 * @remarks
 * - 基于 `motion/react`（`m.div` + `useMotionValue` + `useSpring` + `useVelocity` + `useAnimationFrame`）
 *   驱动真实二阶弹簧跟随与「随风摇曳」摆角，弹簧参数全部消费中心模块 `@/lib/motion` 唯一真源；
 * - 独立位于 `components/label-drag/`，不反向耦合任何业务 Feature，完整复刻三段式纸签胶囊视觉与多色文件图标；
 * - 完整支持 `full / reduced / off` 三级动效降级与窗口离屏自动静默。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  m,
  useAnimationFrame,
  useMotionValue,
  useSpring,
  useVelocity,
} from 'motion/react';
import {
  CheckCircle2,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Clock,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Globe,
  Hash,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  MessageSquare,
  MinusCircle,
  Play,
  Puzzle,
  Radar,
  Repeat,
  Sparkles,
  SquareTerminal,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  splitTrailingPluginRefSuffix,
  type InlineLabelPresentation,
  type InlineLabelTone,
} from '@shared/types/index';
import {
  FileTypeColorIcon,
  FolderTypeColorIcon,
  extractSymbolLookupPath,
  resolveFileTypeSymbolKey,
} from '@/components/icons';
import {
  SPRING_LABEL_DRAG_ABSORB,
  SPRING_LABEL_DRAG_FOLLOW,
  SPRING_LABEL_DRAG_RETURN,
  SPRING_LABEL_DRAG_SCALE,
  SPRING_LABEL_DRAG_SWAY,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { useActiveLabelDrag } from './manager';
import { computeSwayTransformOrigin, computeWindSwayState } from './physics';
import type { ActiveLabelDragSession } from './types';
import './label-drag.css';

// ==============================
// 私有图标与色系视觉映射辅助
// ==============================

const DRAG_TONE_CLASS_MAP: Readonly<Record<InlineLabelTone, string>> = Object.freeze({
  file: 'verdor-drag-label-card--file',
  folder: 'verdor-drag-label-card--folder',
  image: 'verdor-drag-label-card--image',
  session: 'verdor-drag-label-card--session',
  link: 'verdor-drag-label-card--link',
  plugin: 'verdor-drag-label-card--plugin',
  'plugin-indigo': 'verdor-drag-label-card--plugin-indigo',
  skill: 'verdor-drag-label-card--skill',
});

function renderFallbackLeadingIcon(iconName: string): React.ReactNode {
  const cls = 'size-3 shrink-0';
  switch (iconName.trim().toLowerCase()) {
    case 'file-code':
    case 'file-code-2':
      return <FileCode2 className={cls} strokeWidth={1.8} />;
    case 'folder':
    case 'dir':
    case 'directory':
      return <Folder className={cls} strokeWidth={1.8} />;
    case 'file-diff':
    case 'diff':
      return <FileDiff className={cls} strokeWidth={1.8} />;
    case 'file':
    case 'file-text':
      return <FileText className={cls} strokeWidth={1.8} />;
    case 'image':
      return <ImageIcon className={cls} strokeWidth={1.8} />;
    case 'message-square':
    case 'session':
      return <MessageSquare className={cls} strokeWidth={1.8} />;
    case 'globe':
      return <Globe className={cls} strokeWidth={1.8} />;
    case 'puzzle':
    case 'plugin':
      return <Puzzle className={cls} strokeWidth={1.8} />;
    case 'git-pull-request':
    case 'gitpullrequest':
    case 'pr':
    case 'pr-open':
      return <GitPullRequest className={cls} strokeWidth={1.9} />;
    case 'git-pull-request-closed':
    case 'gitpullrequestclosed':
    case 'pr-closed':
      return <GitPullRequestClosed className={cls} strokeWidth={1.9} />;
    case 'git-pull-request-draft':
    case 'gitpullrequestdraft':
    case 'pr-draft':
      return <GitPullRequestDraft className={cls} strokeWidth={1.9} />;
    case 'git-merge':
    case 'gitmerge':
    case 'pr-merged':
      return <GitMerge className={cls} strokeWidth={1.9} />;
    case 'git-commit-horizontal':
    case 'gitcommithorizontal':
    case 'git-commit':
    case 'commit':
      return <GitCommitHorizontal className={cls} strokeWidth={1.85} />;
    case 'circle-dot':
    case 'circledot':
    case 'issue':
    case 'issue-open':
      return <CircleDot className={cls} strokeWidth={1.9} />;
    case 'circle-check':
    case 'circlecheck':
    case 'issue-closed':
      return <CircleCheck className={cls} strokeWidth={1.9} />;
    case 'check-circle-2':
    case 'action-success':
    case 'action-pass':
      return <CheckCircle2 className={cls} strokeWidth={1.9} />;
    case 'x-circle':
    case 'action-failure':
    case 'action-fail':
      return <XCircle className={cls} strokeWidth={1.9} />;
    case 'loader-2':
    case 'action-running':
    case 'action-queued':
    case 'action-pending':
      return <Loader2 className={cn(cls, 'verdor-inline-label__spin')} strokeWidth={1.9} />;
    case 'minus-circle':
    case 'action-cancelled':
    case 'action-skipped':
      return <MinusCircle className={cls} strokeWidth={1.9} />;
    case 'play':
      return <Play className={cls} strokeWidth={1.9} />;
    case 'circle-slash':
    case 'circleslash':
    case 'issue-not-planned':
      return <CircleSlash className={cls} strokeWidth={1.9} />;
    case 'layers':
    case 'artifact':
      return <Layers className={cls} strokeWidth={1.8} />;
    case 'hash':
      return <Hash className={cls} strokeWidth={1.8} />;
    case 'sparkles':
    case 'skill':
      return <Sparkles className={cls} strokeWidth={1.8} />;
    case 'square-terminal':
      return <SquareTerminal className={cls} strokeWidth={1.8} />;
    case 'terminal':
      return <Terminal className={cls} strokeWidth={1.8} />;
    case 'radar':
      return <Radar className={cls} strokeWidth={1.8} />;
    case 'clock':
      return <Clock className={cls} strokeWidth={1.8} />;
    case 'repeat':
      return <Repeat className={cls} strokeWidth={1.8} />;
    default:
      return <Link2 className={cls} strokeWidth={1.8} />;
  }
}

function renderDragCardLeadingIcon(presentation: InlineLabelPresentation): React.ReactNode {
  const lookupPath = extractSymbolLookupPath(presentation.targetKey, presentation.displayName);
  if (presentation.kind === 'folder') {
    return <FolderTypeColorIcon folderPath={lookupPath} size={13} className="block shrink-0" />;
  }
  if (
    presentation.kind === 'file' ||
    presentation.kind === 'image' ||
    presentation.kind === 'diff'
  ) {
    if (
      lookupPath &&
      (resolveFileTypeSymbolKey(lookupPath) !== 'generic' ||
        /\.[a-z0-9]{1,10}$/i.test(lookupPath) ||
        lookupPath.includes('/'))
    ) {
      return <FileTypeColorIcon filePath={lookupPath} size={13} className="block shrink-0" />;
    }
  }
  return renderFallbackLeadingIcon(presentation.leadingIcon);
}

// ==============================
// 私有物理随风摇曳幽灵标签渲染器
// ==============================

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/** 宽幅实体淡化克隆体相对迷你纸签的摇曳倾角阻尼比例与上限（对齐 SidebarDragOverlay）。 */
const CLONE_GHOST_SWAY_ROTATE_FACTOR = 0.36;
const CLONE_GHOST_SWAY_MAX_ROTATE_DEG = 8.5;
const CLONE_GHOST_SWAY_SKEW_FACTOR = 0.35;
const CLONE_GHOST_SWAY_MAX_SKEW_DEG = 1.5;
const CLONE_GHOST_LIFT_SCALE = 1.02;
const CLONE_GHOST_ARMED_SCALE = 1.012;

interface LabelDragGhostProps {
  readonly session: ActiveLabelDragSession;
  readonly effectiveMode: ResolvedMotionMode;
}

const LabelDragGhost: React.FC<LabelDragGhostProps> = ({ session, effectiveMode }) => {
  const { source, pointer, phase, outcome, hoveredZoneId, hoveredZoneKind, dropPoint } = session;
  const isFullMotion = effectiveMode === 'full';
  const isCloneGhost = Boolean(source.ghostCloneNode);
  const isOverDropZone = phase === 'dragging' && Boolean(hoveredZoneId);
  const isOverTrash =
    (phase === 'dragging' && hoveredZoneKind === 'trash') ||
    (phase === 'settling' && outcome === 'discarded');

  const cloneHostRef = React.useRef<HTMLDivElement | null>(null);
  useIsoLayoutEffect(() => {
    const host = cloneHostRef.current;
    const cloneNode = source.ghostCloneNode;
    if (!host || !cloneNode) return;
    host.replaceChildren(cloneNode);
    return () => {
      if (cloneNode.parentNode === host) {
        host.removeChild(cloneNode);
      }
    };
  }, [source.ghostCloneNode]);

  const origin = React.useMemo(
    () => computeSwayTransformOrigin(source.grabOffset, source.sourceRect),
    [source.grabOffset, source.sourceRect],
  );

  // 目标左上角坐标：常规拖拽保持鼠标抓取偏移零跳变；回收坞移除时向图标座圆心收缩吸附
  const discardAnchor = dropPoint ?? pointer;
  const targetLeft =
    phase === 'settling' && outcome === 'cancelled'
      ? source.sourceRect.left
      : phase === 'settling' && outcome === 'discarded'
        ? discardAnchor.x - source.sourceRect.width / 2
        : pointer.x - source.grabOffset.x;
  const targetTop =
    phase === 'settling' && outcome === 'cancelled'
      ? source.sourceRect.top
      : phase === 'settling' && outcome === 'discarded'
        ? discardAnchor.y - source.sourceRect.height / 2
        : pointer.y - source.grabOffset.y;

  const rawX = useMotionValue(source.sourceRect.left);
  const rawY = useMotionValue(source.sourceRect.top);
  const springX = useSpring(rawX, SPRING_LABEL_DRAG_FOLLOW);
  const springY = useSpring(rawY, SPRING_LABEL_DRAG_FOLLOW);

  const velocityX = useVelocity(springX);
  const velocityY = useVelocity(springY);

  const rawRotate = useMotionValue(0);
  const rawSkewX = useMotionValue(0);
  const rawScale = useMotionValue(1);

  const swayRotate = useSpring(rawRotate, SPRING_LABEL_DRAG_SWAY);
  const swaySkewX = useSpring(rawSkewX, SPRING_LABEL_DRAG_SWAY);
  const liftScale = useSpring(rawScale, SPRING_LABEL_DRAG_SCALE);

  // 同步指针目标坐标至 MotionValue（不经 React state 逐帧重算）
  React.useEffect(() => {
    if (isFullMotion) {
      rawX.set(targetLeft);
      rawY.set(targetTop);
    } else {
      rawX.jump(targetLeft);
      rawY.jump(targetTop);
      springX.jump(targetLeft);
      springY.jump(targetTop);
    }
  }, [isFullMotion, rawX, rawY, springX, springY, targetLeft, targetTop]);

  // 释放结算阶段归零摇曳倾角并交由外层执行吸入或回弹
  React.useEffect(() => {
    if (phase === 'settling' || !isFullMotion) {
      rawRotate.set(0);
      rawSkewX.set(0);
      rawScale.set(1);
    }
  }, [isFullMotion, phase, rawRotate, rawScale, rawSkewX]);

  // 借助 motion/react 统一帧调度采样真实弹簧速度并合成空气阻力 + 微风摇曳目标姿态
  useAnimationFrame((elapsedMs) => {
    if (!isFullMotion || phase !== 'dragging') return;
    const elapsedSec = Math.max(0, elapsedMs / 1000);
    const sway = computeWindSwayState({
      velocityX: velocityX.get(),
      velocityY: velocityY.get(),
      grabRatioX: origin.grabRatioX,
      elapsedSec,
      isOverDropZone,
      effectiveMode,
    });
    if (isCloneGhost) {
      const clampedRotate = Math.max(
        -CLONE_GHOST_SWAY_MAX_ROTATE_DEG,
        Math.min(CLONE_GHOST_SWAY_MAX_ROTATE_DEG, sway.rotateDeg * CLONE_GHOST_SWAY_ROTATE_FACTOR),
      );
      const clampedSkew = Math.max(
        -CLONE_GHOST_SWAY_MAX_SKEW_DEG,
        Math.min(CLONE_GHOST_SWAY_MAX_SKEW_DEG, sway.skewXDeg * CLONE_GHOST_SWAY_SKEW_FACTOR),
      );
      rawRotate.set(clampedRotate);
      rawSkewX.set(clampedSkew);
      rawScale.set(isOverDropZone ? CLONE_GHOST_ARMED_SCALE : CLONE_GHOST_LIFT_SCALE);
      return;
    }
    rawRotate.set(sway.rotateDeg);
    rawSkewX.set(sway.skewXDeg);
    rawScale.set(sway.scale);
  });

  const toneClass = DRAG_TONE_CLASS_MAP[source.presentation.tone] ?? DRAG_TONE_CLASS_MAP.link;

  const settleAnimate =
    phase === 'settling'
      ? outcome === 'discarded'
        ? { opacity: 0, scale: isFullMotion ? 0.36 : 0.92 }
        : outcome === 'dropped'
          ? { opacity: 0, scale: isFullMotion ? (isCloneGhost ? 0.92 : 0.72) : 0.96 }
          : { opacity: 0, scale: 1 }
      : { opacity: isCloneGhost ? 0.74 : 1, scale: 1 };

  const settleTransition =
    effectiveMode === 'off'
      ? TRANSITION_INSTANT
      : effectiveMode === 'reduced'
        ? TRANSITION_REDUCED_FADE
        : outcome === 'dropped' || outcome === 'discarded'
          ? SPRING_LABEL_DRAG_ABSORB
          : SPRING_LABEL_DRAG_RETURN;

  return (
    <m.div
      data-slot="label-drag-ghost"
      data-drag-ghost-mode={isCloneGhost ? 'clone' : 'label'}
      data-drag-phase={phase}
      data-drag-outcome={outcome}
      data-motion-mode={effectiveMode}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        ...(isCloneGhost
          ? {
              width: `${source.sourceRect.width}px`,
              height: `${source.sourceRect.height}px`,
            }
          : {}),
        x: isFullMotion ? springX : rawX,
        y: isFullMotion ? springY : rawY,
        rotate: isFullMotion ? swayRotate : 0,
        skewX: isFullMotion ? swaySkewX : 0,
        scale: isFullMotion ? liftScale : 1,
        transformOrigin: origin.transformOrigin,
        willChange: 'transform',
      }}
      className="pointer-events-none select-none"
    >
      {isCloneGhost ? (
        <m.div
          initial={false}
          animate={settleAnimate}
          transition={settleTransition}
          data-slot="label-drag-clone-ghost"
          data-over-dropzone={isOverDropZone ? 'true' : 'false'}
          data-over-trash={isOverTrash ? 'true' : undefined}
          className="verdor-drag-clone-ghost h-full w-full"
        >
          <div ref={cloneHostRef} className="h-full w-full" />
        </m.div>
      ) : (
        <m.div
          initial={false}
          animate={settleAnimate}
          transition={settleTransition}
          data-over-dropzone={isOverDropZone ? 'true' : 'false'}
          data-over-trash={isOverTrash ? 'true' : undefined}
          className={cn(
            'verdor-drag-label-card',
            toneClass,
            source.compact && 'verdor-drag-label-card--compact',
          )}
        >
          <span
            className="verdor-drag-label-card__leading"
            data-leading-icon={source.presentation.leadingIcon}
            data-leading-icon-tone={source.presentation.leadingIconTone}
            aria-hidden="true"
          >
            {renderDragCardLeadingIcon(source.presentation)}
          </span>
          <span className="verdor-drag-label-card__text">
            {(() => {
              const hasLineRange = Boolean(source.presentation.lineRange?.trim());
              const pluginRefSplit =
                !hasLineRange && source.presentation.kind === 'plugin'
                  ? splitTrailingPluginRefSuffix(source.presentation.displayName)
                  : null;
              return (
                <>
                  <span className="verdor-drag-label-card__name">
                    {pluginRefSplit ? pluginRefSplit.base : source.presentation.displayName}
                  </span>
                  {hasLineRange ? (
                    <span
                      data-slot="label-drag-line-range"
                      className="verdor-drag-label-card__line-range"
                    >
                      {source.presentation.lineRange!.trim().startsWith(':')
                        ? source.presentation.lineRange!.trim()
                        : `:${source.presentation.lineRange!.trim()}`}
                    </span>
                  ) : pluginRefSplit ? (
                    <span
                      data-slot="label-drag-ref-suffix"
                      className="verdor-drag-label-card__ref-suffix"
                    >
                      {pluginRefSplit.suffix}
                    </span>
                  ) : null}
                </>
              );
            })()}
          </span>
        </m.div>
      )}
    </m.div>
  );
};

// ==============================
// 导出全局物理拖拽顶层挂载组件
// ==============================

/**
 * `[Renderer]` 挂载于全局 `<Providers>` 顶层的物理随风摇曳 Label 拖拽覆盖层。
 *
 * @remarks
 * 无活跃拖拽时零 DOM 挂载开销；拖拽激活时以最高标准语义层级 `z-[var(--z-toast)]`
 * 渲染完整纸签胶囊，支持任意跨区域拖入对话输入舱并严格阻断浏览器原生 HTML/CSS 注入。
 */
export const LabelDragOverlay: React.FC = () => {
  const session = useActiveLabelDrag();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  if (!session) return null;

  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  return (
    <div
      data-slot="label-drag-overlay"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[var(--z-toast)] overflow-hidden"
    >
      <LabelDragGhost
        key={session.sessionId}
        session={session}
        effectiveMode={effectiveMode}
      />
    </div>
  );
};
