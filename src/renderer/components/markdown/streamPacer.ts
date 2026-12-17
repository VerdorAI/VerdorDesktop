/**
 * `[Renderer]` 幽篁自适应流式文本视觉流速缓冲器（`StreamPacer` · `design/0023`）。
 *
 * @remarks
 * 将网络层突发到达的大块增量（如 200–600 字）按人眼舒适的 60fps 视觉节奏拆分为平滑推进的可视切片，
 * 同时通过三档动态步长将最大视觉滞后封顶在约 `320ms` 内，并在以下时机保证零滞后同步收敛：
 * - 遇到未闭合 `{{ref:` 行内引用片段时暂留释放，避免芯片语法裸露闪烁；
 * - 窗口不可见（`setPaused(true)`）时完全停止 `rAF` 调度，零后台帧消耗；
 * - 回合结算、用户停止、切换会话或组件卸载时通过 `flush()` / `dispose()` 立即同步追平并释放帧句柄；
 * - 若新目标文本不再是当前文本的前缀（如快照重置），立即无缝对齐不倒带。
 */

// ==============================
// 导出 StreamPacer 契约与工厂函数
// ==============================

/** `StreamPacer` 可选构造参数（支持注入时钟与帧调度钩子用于确定性单测）。 */
export interface StreamPacerOptions {
  /** 每当可视文本前进一步时触发的回调。 */
  readonly onUpdate: (displayed: string) => void;
  /** 可选自定义帧调度函数（默认 `window.requestAnimationFrame`）。 */
  readonly scheduleFrame?: (cb: (ts: number) => void) => number;
  /** 可选自定义帧取消函数（默认 `window.cancelAnimationFrame`）。 */
  readonly cancelFrame?: (handle: number) => void;
  /** 是否开启减半滞后模式（适配 `reduced` 动效档位，加快收敛速度）。 */
  readonly reducedLag?: boolean;
  /** 是否开启原生高刷新率推送（`true` 跟随显示器原生 `rAF`，`false` 节流至约 60Hz，默认 `true`，见 BUG 0105）。 */
  readonly nativeFrameRate?: boolean;
  /** 可选初始已展示文本（重新启用流速缓冲器时从当前文本续接防倒放）。 */
  readonly initialDisplayed?: string;
}

/** `StreamPacer` 实例公开控制接口。 */
export interface StreamPacer {
  /** 推入最新完整流式文本目标。 */
  setTarget: (target: string) => void;
  /** 设置暂停状态（通常绑定 `useUiStore.isWindowVisible === false`）。 */
  setPaused: (paused: boolean) => void;
  /** 动态切换是否允许原生高刷新率提交（`true` 原生高刷 / `false` 60Hz 均衡节流）。 */
  setNativeFrameRate?: (enabled: boolean) => void;
  /** 立即将可视文本同步追平至最新目标并取消挂起帧。 */
  flush: () => void;
  /** 读取当前已对外展示的可视文本。 */
  getDisplayed: () => string;
  /** 读取尚未释放的积压字符长度。 */
  getBacklogLength: () => number;
  /** 销毁缓冲器并取消所有挂起帧回调。 */
  dispose: () => void;
}

/**
 * 创建自适应视觉流速缓冲器实例。
 */
export function createStreamPacer(options: StreamPacerOptions): StreamPacer {
  const schedule =
    options.scheduleFrame ??
    ((cb: (ts: number) => void) => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        return window.requestAnimationFrame(cb);
      }
      return globalThis.setTimeout(() => cb(Date.now()), 16) as unknown as number;
    });

  const cancel =
    options.cancelFrame ??
    ((handle: number) => {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(handle);
        return;
      }
      globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    });

  const reducedLag = Boolean(options.reducedLag);
  let nativeFrameRate = options.nativeFrameRate !== false;
  let target = options.initialDisplayed ?? '';
  let displayed = options.initialDisplayed ?? '';
  let paused = false;
  let disposed = false;
  let rafHandle: number | null = null;
  let lastCommitTs: number | null = null;

  const cancelPendingFrame = () => {
    if (rafHandle !== null) {
      cancel(rafHandle);
      rafHandle = null;
    }
  };

  const emitIfChanged = (nextDisplayed: string) => {
    if (nextDisplayed === displayed) return;
    displayed = nextDisplayed;
    options.onUpdate(displayed);
  };

  const tick = (ts: number) => {
    rafHandle = null;
    if (disposed || paused) return;

    const safeTargetLen = computeSafeReleaseLength(target);
    if (displayed.length >= safeTargetLen) {
      lastCommitTs = null;
      return;
    }

    // 按档位分级控制提交节拍（BUG 0105）：
    // - `nativeFrameRate === true`：原生高刷（如 120Hz ProMotion）每帧平滑推进，按真实 elapsedMs 缩放步长，不硬锁 60Hz；
    // - `nativeFrameRate === false`：均衡节能/精简档位封顶在 ~60Hz（跳过 < 15ms 帧）。
    let frameScale = 1;
    if (lastCommitTs !== null && Number.isFinite(ts)) {
      const elapsedMs = ts - lastCommitTs;
      if (!nativeFrameRate && elapsedMs >= 0 && elapsedMs < MIN_COMMIT_INTERVAL_MS) {
        rafHandle = schedule(tick);
        return;
      }
      if (nativeFrameRate && elapsedMs > 0 && elapsedMs < TARGET_FRAME_BUDGET_MS) {
        frameScale = Math.max(0.45, elapsedMs / TARGET_FRAME_BUDGET_MS);
      } else if (elapsedMs > TARGET_FRAME_BUDGET_MS) {
        frameScale = Math.min(4, Math.max(1, Math.round(elapsedMs / TARGET_FRAME_BUDGET_MS)));
      }
    }

    const backlog = safeTargetLen - displayed.length;
    const rawStep = Math.max(1, Math.round(computeStepSize(backlog, reducedLag) * frameScale));
    const nextEnd = advanceByGraphemes(target, displayed.length, rawStep, safeTargetLen);
    lastCommitTs = Number.isFinite(ts) ? ts : null;
    emitIfChanged(target.slice(0, nextEnd));

    if (displayed.length < safeTargetLen && !paused && !disposed) {
      rafHandle = schedule(tick);
    } else {
      lastCommitTs = null;
    }
  };

  const ensureScheduled = () => {
    if (disposed || paused || rafHandle !== null) return;
    const safeTargetLen = computeSafeReleaseLength(target);
    if (displayed.length < safeTargetLen) {
      rafHandle = schedule(tick);
    }
  };

  return {
    setTarget(nextTarget: string) {
      if (disposed) return;
      target = nextTarget;

      // 非前缀快照重置或截断：立即无缝对齐，不出现倒带闪烁
      if (!target.startsWith(displayed)) {
        cancelPendingFrame();
        lastCommitTs = null;
        const safeLen = computeSafeReleaseLength(target);
        emitIfChanged(target.slice(0, safeLen));
        return;
      }

      if (displayed.length === target.length) {
        cancelPendingFrame();
        lastCommitTs = null;
        return;
      }

      ensureScheduled();
    },

    setPaused(nextPaused: boolean) {
      if (disposed || paused === nextPaused) return;
      paused = nextPaused;
      if (paused) {
        cancelPendingFrame();
        lastCommitTs = null;
      } else {
        ensureScheduled();
      }
    },

    setNativeFrameRate(enabled: boolean) {
      nativeFrameRate = Boolean(enabled);
    },

    flush() {
      cancelPendingFrame();
      lastCommitTs = null;
      if (disposed) return;
      emitIfChanged(target);
    },

    getDisplayed() {
      return displayed;
    },

    getBacklogLength() {
      return Math.max(0, target.length - displayed.length);
    },

    dispose() {
      disposed = true;
      cancelPendingFrame();
    },
  };
}

// ==============================
// 私有三档步长、安全截断与字簇边界辅助
// ==============================

/** 文本提交目标帧间隔（~60Hz，120Hz 高刷屏自动隔帧合并提交，避免每 8.3ms 触发全量 Markdown 重算）。 */
const TARGET_FRAME_BUDGET_MS = 16;
/** 最小提交间隔阈值（留出 1ms 抖动余量以让 60Hz `dt=16ms` 正常每帧推进，120Hz `dt≈8.3ms` 合并）。 */
const MIN_COMMIT_INTERVAL_MS = 15;

const graphemeSegmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * 三档动态步长策略（保证 60Hz 下任意突发积压在 <= 19 帧 ≈ 320ms 内 100% 追平归零）：
 * - 低积压（B <= 80）：每帧步进 max(4, ceil(B / 5))，小步落墨平滑自然且尾字绝不拖沓；
 * - 中积压（80 < B <= 240）：每帧按 ceil(B / 5) 均匀追赶；
 * - 高背压（B > 240）：每帧按 ceil(B / 3) 强力削峰。
 */
function computeStepSize(backlog: number, reducedLag: boolean): number {
  let step: number;
  if (backlog <= 80) {
    step = Math.max(4, Math.ceil(backlog / 5));
  } else if (backlog <= 240) {
    step = Math.ceil(backlog / 5);
  } else {
    step = Math.ceil(backlog / 3);
  }
  return reducedLag ? Math.max(step * 2, 6) : step;
}

/**
 * 保护尾部的未闭合 `{{ref:` 片段暂留不释放，待其遇到 `}}` 或 `flush()` 时整块释放。
 */
function computeSafeReleaseLength(text: string): number {
  const openIdx = text.lastIndexOf('{{ref:');
  if (openIdx === -1) return text.length;
  const closeIdx = text.indexOf('}}', openIdx + 6);
  if (closeIdx !== -1) return text.length;
  // 若尾部超出合理芯片长度（> 240 字符）或跨行，视为普通文本直接释放不卡死
  const tail = text.slice(openIdx);
  if (tail.length > 240 || tail.includes('\n')) {
    return text.length;
  }
  return openIdx;
}

/**
 * 从 `startIndex` 起安全推进 `graphemeCount` 个字簇，绝不撕裂 Emoji 代理对或组合字符。
 */
function advanceByGraphemes(
  text: string,
  startIndex: number,
  graphemeCount: number,
  maxEnd: number,
): number {
  if (startIndex >= maxEnd) return maxEnd;
  const slice = text.slice(startIndex, maxEnd);
  if (graphemeSegmenter) {
    let taken = 0;
    let offset = 0;
    for (const seg of graphemeSegmenter.segment(slice)) {
      offset = seg.index + seg.segment.length;
      taken += 1;
      if (taken >= graphemeCount) break;
    }
    return Math.min(maxEnd, startIndex + Math.max(1, offset));
  }

  // 无 Intl.Segmenter 时的 UTF-16 代理对安全回退
  let cursor = Math.min(maxEnd, startIndex + Math.max(1, graphemeCount));
  if (cursor < maxEnd) {
    const prevCode = text.charCodeAt(cursor - 1);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      cursor = Math.min(maxEnd, cursor + 1);
    }
  }
  return cursor;
}
