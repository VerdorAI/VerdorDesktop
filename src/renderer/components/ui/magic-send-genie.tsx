/**
 * `[Renderer]` macOS 神奇效果（Genie）消息发射动效原语与全视口飞行覆盖层。
 *
 * @remarks
 * 严格遵循 `spec/0008`、`spec/0018` 与 `spec/0020`：
 * - **零业务 Store 耦合**：仅通过 `useUiStore` 读取全局动效档位（`resolvedMotionMode`）与窗口可见态
 *   （`isWindowVisible`），绝不引入业务领域 Store 或 IPC 调用；
 * - **100% 语义令牌且无边框干扰**：SVG 轮廓纯填充 `var(--secondary)`（无 `stroke` 边框、无外发光），
 *   与落位后的真实用户消息气泡做到静谧无缝融合；
 * - **无断层目标接力 + 每帧实时追踪**：当首条消息由 `FirstMessage` 在飞行中途无缝替换为真实回合
 *   `UserMessageBlock` 时，在途飞行直接接力追踪新气泡 DOM，并每帧动态读取 `getBoundingClientRect()`，
 *   彻底杜绝半空被提前中断或落位跳闪；
 * - **无障碍与离屏降级**：`'reduced'` 档自动退化为 `<= 120ms` 原地轻量淡入；`'off'` 档或窗口不可见时
 *   零帧跳过并立即显现目标气泡，绝不遗留透明元素或残留 rAF 循环。
 */

import * as React from 'react';
import { resolveEffectiveMotionMode, type ResolvedMotionMode } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量、状态队列与触发参数契约
// ==============================

/** macOS Genie 飞行标准时长（单位：`ms`，`full` 动效档位）。 */
export const MAGIC_SEND_GENIE_DURATION_MS = 460;

/** 接近目标时开始执行「飞行体渐出 + 真实气泡进入」交叉溶解的进度起点。 */
const GENIE_CROSSFADE_START = 0.62;

/** 真实对话气泡开始顺势淡入浮现的进度起点。 */
const TARGET_ENTER_START = 0.66;

/** 真实对话气泡淡入承接动势的轻微垂直上浮像素（`6px -> 0px`，绝不过冲）。 */
const TARGET_ENTER_OFFSET_PX = 6;

/** `'reduced'` 减弱动效档位的纯淡入时长（单位：`ms`）。 */
export const MAGIC_SEND_GENIE_REDUCED_DURATION_MS = 120;

/** 待发消息登记记录的过期时间（单位：`ms`），防止陈旧队列误触历史加载气泡。 */
const PENDING_GENIE_TTL_MS = 4500;

/** 发送按钮微后坐脉冲类名保持时长（单位：`ms`）。 */
const SEND_BTN_LAUNCH_CLASS_MS = 420;

/**
 * {@link triggerMessageGenieLaunch} 的调用参数。
 */
export interface MessageGenieLaunchOptions {
  /** 待展示的纯文本预览内容（通过 `textContent` 安全注入，绝不解析 HTML）。 */
  readonly text: string;
  /** 目标用户消息气泡 DOM 元素（飞行期间临时隐身，落位瞬间无痕接管）。 */
  readonly targetEl: HTMLElement;
  /** 可选所属会话 ID（用于 `FirstMessage` → `UserMessageBlock` 飞行中途无缝目标接力）。 */
  readonly sessionId?: string | null;
  /** 可选发射起点元素；缺省时自动定位当前可见的 `[data-slot="composer-send-btn"]`。 */
  readonly sourceEl?: HTMLElement | null;
  /** 可选显式覆写动效档位（单测或隔离场景使用）。 */
  readonly motionMode?: ResolvedMotionMode;
  /** 飞行完全落位或降级跳过后的回调。 */
  readonly onLanded?: () => void;
}

interface PendingGenieEntry {
  readonly sessionId: string;
  readonly normalizedText: string;
  readonly createdAtMs: number;
}

interface ActiveGenieFlight {
  readonly sessionId: string;
  readonly normalizedText: string;
  /** 将正在飞行的动画目标无缝移交至新挂载的真实气泡 DOM（返回解除绑定函数）。 */
  readonly attachTarget: (newTargetEl: HTMLElement) => () => void;
  /** 彻底中止并清理飞行 DOM。 */
  readonly cancel: () => void;
}

// 模块级单次待发登记队列与活跃飞行集合（纯视觉协调，不触发任何 React 重渲染）
const pendingGenieQueue: PendingGenieEntry[] = [];
const activeFlights = new Set<ActiveGenieFlight>();
let overlayHostEl: HTMLDivElement | null = null;
let genieClipSeed = 0;

/**
 * 归一化用户消息文本，消除首尾空白与连续空格差异，便于精准匹配待发气泡。
 */
function normalizeGenieText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function textsMatchForGenie(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function pruneExpiredPendingEntries(nowMs: number): void {
  for (let i = pendingGenieQueue.length - 1; i >= 0; i -= 1) {
    if (nowMs - pendingGenieQueue[i]!.createdAtMs > PENDING_GENIE_TTL_MS) {
      pendingGenieQueue.splice(i, 1);
    }
  }
}

/**
 * 查找同会话、同文本且仍在进行中的飞行动画，供 `FirstMessage` → `UserMessageBlock` 接力。
 */
function findMatchingActiveFlight(
  sessionId: string | null | undefined,
  rawText: string,
): ActiveGenieFlight | null {
  if (activeFlights.size === 0) return null;
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(rawText);
  if (!cleanSessionId || !normalizedText) return null;
  for (const flight of activeFlights) {
    if (
      flight.sessionId === cleanSessionId &&
      textsMatchForGenie(flight.normalizedText, normalizedText)
    ) {
      return flight;
    }
  }
  return null;
}

/**
 * `[Renderer]` 为指定会话登记一条即将发射的用户消息，供紧随其后挂载的气泡一次性消费并触发 Genie 飞行。
 */
export function markPendingGenieMessage(sessionId: string | null | undefined, text: string): void {
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(text);
  if (!cleanSessionId || !normalizedText) return;
  const nowMs = Date.now();
  pruneExpiredPendingEntries(nowMs);
  pendingGenieQueue.push({
    sessionId: cleanSessionId,
    normalizedText,
    createdAtMs: nowMs,
  });
}

/**
 * `[Renderer]` 尝试按会话与文本一次性消费待发射记录；命中后立即出队，确保同一条消息绝不重播二次飞行。
 */
export function consumePendingGenieMessage(
  sessionId: string | null | undefined,
  text: string,
): boolean {
  if (pendingGenieQueue.length === 0) return false;
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(text);
  if (!cleanSessionId || !normalizedText) return false;
  const nowMs = Date.now();
  pruneExpiredPendingEntries(nowMs);
  const idx = pendingGenieQueue.findIndex(
    (entry) =>
      entry.sessionId === cleanSessionId &&
      textsMatchForGenie(entry.normalizedText, normalizedText),
  );
  if (idx < 0) return false;
  pendingGenieQueue.splice(idx, 1);
  return true;
}

/**
 * `[Renderer]` 清空所有未消费的待发记录并安全中止在途飞行（用于测试清理或会话重置）。
 */
export function resetMagicSendGenieState(): void {
  pendingGenieQueue.length = 0;
  for (const flight of Array.from(activeFlights)) {
    flight.cancel();
  }
  activeFlights.clear();
}

// ==============================
// 导出目标气泡挂载 Hook 与飞行发射器
// ==============================

type GenieInitAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'launch' }
  | { readonly kind: 'handoff'; readonly flight: ActiveGenieFlight };

/**
 * `[Renderer]` 挂载在用户消息气泡上的轻量 Hook：
 * - 优先检测是否有同会话同文本的在途飞行（如 `FirstMessage` 飞行途中被真实 `UserMessageBlock` 替换），
 *   若是则零断层接管目标元素继续飞至落位；
 * - 否则仅在首次挂载且命中一次性待发记录时自动触发 macOS Genie 飞行。
 *
 * @remarks
 * 历史快照恢复、分页加载或切换会话时队列与活跃飞行均为空，仅做 `O(1)` 判空即返回，零性能开销。
 */
export function useMagicSendGenieTarget(
  targetRef: React.RefObject<HTMLElement | null>,
  sessionId: string | null | undefined,
  rawText: string,
  enabled = true,
): boolean {
  const initActionRef = React.useRef<GenieInitAction | null>(null);
  if (initActionRef.current === null) {
    if (!enabled) {
      initActionRef.current = { kind: 'none' };
    } else {
      const existingFlight = findMatchingActiveFlight(sessionId, rawText);
      if (existingFlight) {
        initActionRef.current = { kind: 'handoff', flight: existingFlight };
      } else if (consumePendingGenieMessage(sessionId, rawText)) {
        initActionRef.current = { kind: 'launch' };
      } else {
        initActionRef.current = { kind: 'none' };
      }
    }
  }

  React.useLayoutEffect(() => {
    const action = initActionRef.current;
    if (!action || !enabled) return undefined;
    const el = targetRef.current;
    if (!el) return undefined;
    if (action.kind === 'none') {
      return findMatchingActiveFlight(sessionId, rawText)?.attachTarget(el);
    }

    // StrictMode 重放布局效果时接回原飞行，后续更新不能再次触发 launch。
    const flight = action.kind === 'handoff'
      ? action.flight
      : findMatchingActiveFlight(sessionId, rawText);
    initActionRef.current = { kind: 'none' };
    if (flight) return flight.attachTarget(el);

    return triggerMessageGenieLaunch({
      text: rawText,
      targetEl: el,
      sessionId,
    });
  }, [enabled, rawText, sessionId, targetRef]);

  return initActionRef.current !== null && initActionRef.current.kind !== 'none';
}

/**
 * `[Renderer]` 从发送按钮向目标用户气泡发射一次 macOS 神奇效果（Genie）曲线飞行动画。
 *
 * @returns 用于解除初始目标绑定（若后续有真实气泡接力则无缝续飞）的清理函数。
 */
export function triggerMessageGenieLaunch({
  text,
  targetEl,
  sessionId,
  sourceEl,
  motionMode,
  onLanded,
}: MessageGenieLaunchOptions): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    onLanded?.();
    return () => {};
  }

  const ui = useUiStore.getState();
  const effectiveMotion = resolveEffectiveMotionMode(
    motionMode ?? ui.resolvedMotionMode,
    ui.isWindowVisible,
  );

  if (effectiveMotion === 'off' || typeof window.requestAnimationFrame !== 'function') {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  // `'reduced'` 减弱动效档：零形变、零长距离飞行，仅执行 <= 120ms 原地轻量淡入
  if (effectiveMotion === 'reduced') {
    let cancelled = false;
    targetEl.style.opacity = '0';
    targetEl.style.transition = `opacity ${MAGIC_SEND_GENIE_REDUCED_DURATION_MS}ms ease-out`;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      targetEl.style.opacity = '1';
    });
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      targetEl.style.transition = '';
      targetEl.style.opacity = '';
      onLanded?.();
    }, MAGIC_SEND_GENIE_REDUCED_DURATION_MS + 20);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      targetEl.style.transition = '';
      targetEl.style.opacity = '';
    };
  }

  const host = overlayHostEl;
  const resolvedSourceEl = sourceEl ?? findVisibleComposerSendButton();
  if (!host || !resolvedSourceEl) {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  const initialTargetRect = targetEl.getBoundingClientRect();
  const srcRect = resolvedSourceEl.getBoundingClientRect();
  if (
    initialTargetRect.width < 4 ||
    initialTargetRect.height < 4 ||
    srcRect.width < 4 ||
    srcRect.height < 4
  ) {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  // 发送按钮触发一次性物理微后坐与墨绿波纹环
  triggerSendButtonPulse(resolvedSourceEl);

  // 动态目标引用：支持飞行中途由 FirstMessage 无缝交接给 UserMessageBlock，绝不半空闪断
  let currentTargetEl: HTMLElement | null = targetEl;
  let savedTargetOpacity = targetEl.style.opacity;
  let savedTargetTransform = targetEl.style.transform;
  let appliedOffsetY = 0;
  let detachedAtMs: number | null = null;
  targetEl.style.opacity = '0';

  let lastRect = {
    left: initialTargetRect.left,
    top: initialTargetRect.top,
    right: initialTargetRect.right,
    bottom: initialTargetRect.bottom,
    width: initialTargetRect.width,
    height: initialTargetRect.height,
  };

  const sx = srcRect.left + srcRect.width / 2;
  const sy = srcRect.top + srcRect.height / 2;
  const sw = Math.max(12, Math.min(20, srcRect.width * 0.46));

  const computedTarget = window.getComputedStyle(targetEl);
  const borderRadiusPx = parseFloat(computedTarget.borderRadius) || 12;

  const clipId = `verdor-genie-clip-${++genieClipSeed}`;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'verdor-genie-svg');
  svg.setAttribute('width', String(window.innerWidth));
  svg.setAttribute('height', String(window.innerHeight));
  svg.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
  svg.setAttribute('aria-hidden', 'true');

  const defs = document.createElementNS(svgNS, 'defs');
  const clipPath = document.createElementNS(svgNS, 'clipPath');
  clipPath.setAttribute('id', clipId);
  const clipShape = document.createElementNS(svgNS, 'path');
  clipPath.appendChild(clipShape);
  defs.appendChild(clipPath);
  svg.appendChild(defs);

  const shapePath = document.createElementNS(svgNS, 'path');
  shapePath.setAttribute('class', 'verdor-genie-shape');
  svg.appendChild(shapePath);

  const foreignObject = document.createElementNS(svgNS, 'foreignObject');
  foreignObject.setAttribute('clip-path', `url(#${clipId})`);
  foreignObject.setAttribute('x', '0');
  foreignObject.setAttribute('y', '0');
  foreignObject.setAttribute('width', String(window.innerWidth));
  foreignObject.setAttribute('height', String(window.innerHeight));

  const textLayer = document.createElement('div');
  textLayer.className = 'verdor-genie-text-layer';
  textLayer.style.opacity = '0';

  const foText = document.createElement('div');
  foText.className = 'verdor-genie-text';
  foText.inert = true;

  // 沿用已经排版的 Markdown 子树（含段落、换行与行内标签），不重新解析用户输入。
  // 以真实内容盒相对气泡的偏移代替外层 padding，包含边框占位及附件等前置内容。
  const syncPreview = (bubble: HTMLElement, rect: DOMRect) => {
    const style = window.getComputedStyle(bubble);
    foText.style.font = style.font;
    foText.style.letterSpacing = style.letterSpacing;
    const markdown = bubble.querySelector<HTMLElement>('[data-md-profile="chat-user"]');
    const content = markdown?.getBoundingClientRect();
    if (markdown && content && content.width > 0) {
      const preview = markdown.cloneNode(true) as HTMLElement;
      preview.removeAttribute('id');
      preview.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      foText.replaceChildren(preview);
      foText.style.width = `${content.width}px`;
      foText.style.left = `${content.left - rect.left}px`;
      foText.style.top = `${content.top - rect.top}px`;
      foText.style.padding = '0';
      foText.style.whiteSpace = 'normal';
    } else {
      foText.textContent = text;
      foText.style.width = `${rect.width}px`;
      foText.style.left = '0';
      foText.style.top = '0';
      foText.style.padding = [
        `calc(${style.paddingTop} + ${style.borderTopWidth})`,
        `calc(${style.paddingRight} + ${style.borderRightWidth})`,
        `calc(${style.paddingBottom} + ${style.borderBottomWidth})`,
        `calc(${style.paddingLeft} + ${style.borderLeftWidth})`,
      ].join(' ');
      foText.style.whiteSpace = 'pre-wrap';
    }
  };
  textLayer.appendChild(foText);
  syncPreview(targetEl, initialTargetRect);
  foreignObject.appendChild(textLayer);
  svg.appendChild(foreignObject);
  host.appendChild(svg);

  const startTime = performance.now();
  let rafId = 0;
  let finished = false;

  const restoreCurrentTarget = () => {
    if (currentTargetEl) {
      currentTargetEl.style.opacity = savedTargetOpacity;
      currentTargetEl.style.transform = savedTargetTransform;
      appliedOffsetY = 0;
      currentTargetEl = null;
    }
  };

  const finishFlight = (invokeCallback: boolean) => {
    if (finished) return;
    finished = true;
    activeFlights.delete(flightHandle);
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    // 先恢复真实气泡完全可见，再同帧移除 SVG 幻影，确保 0 帧空档零闪烁
    restoreCurrentTarget();
    svg.remove();
    if (invokeCallback) {
      onLanded?.();
    }
  };

  const attachTarget = (newTargetEl: HTMLElement): (() => void) => {
    if (finished) {
      newTargetEl.style.opacity = '';
      return () => {};
    }
    // 若先前绑定了旧元素（如 FirstMessage），安全恢复其样式后无缝接管新元素
    if (currentTargetEl && currentTargetEl !== newTargetEl) {
      currentTargetEl.style.opacity = savedTargetOpacity;
      currentTargetEl.style.transform = savedTargetTransform;
    }
    currentTargetEl = newTargetEl;
    detachedAtMs = null;
    savedTargetOpacity = newTargetEl.style.opacity;
    savedTargetTransform = newTargetEl.style.transform;
    appliedOffsetY = 0;
    newTargetEl.style.opacity = '0';

    const nextRect = newTargetEl.getBoundingClientRect();
    if (nextRect.width >= 4 && nextRect.height >= 4) {
      lastRect = {
        left: nextRect.left,
        top: nextRect.top,
        right: nextRect.right,
        bottom: nextRect.bottom,
        width: nextRect.width,
        height: nextRect.height,
      };
      syncPreview(newTargetEl, nextRect);
    }

    return () => {
      if (currentTargetEl === newTargetEl) {
        newTargetEl.style.opacity = savedTargetOpacity;
        newTargetEl.style.transform = savedTargetTransform;
        appliedOffsetY = 0;
        currentTargetEl = null;
        detachedAtMs = performance.now();
      }
    };
  };

  const flightHandle: ActiveGenieFlight = {
    sessionId: (sessionId ?? '').trim(),
    normalizedText: normalizeGenieText(text),
    attachTarget,
    cancel: () => finishFlight(false),
  };
  activeFlights.add(flightHandle);

  const step = (now: number) => {
    if (finished) return;

    // 若旧元素卸载后超过 80ms 仍无新气泡接力（例如切离当前会话），立即静默收尾避免跨会话残影
    if (!currentTargetEl && detachedAtMs !== null) {
      if (now - detachedAtMs > 80) finishFlight(false);
      else rafId = window.requestAnimationFrame(step);
      return;
    }

    // 每帧实时读取最新目标矩形（扣除本帧淡入上浮位移，避免自反馈循环）
    if (currentTargetEl && currentTargetEl.isConnected) {
      const liveRect = currentTargetEl.getBoundingClientRect();
      if (liveRect.width >= 4 && liveRect.height >= 4) {
        const trueTop = liveRect.top - appliedOffsetY;
        const trueBottom = liveRect.bottom - appliedOffsetY;
        if (
          appliedOffsetY === 0 &&
          (liveRect.width !== lastRect.width || liveRect.height !== lastRect.height)
        ) {
          syncPreview(currentTargetEl, liveRect);
        }
        lastRect = {
          left: liveRect.left,
          top: trueTop,
          right: liveRect.right,
          bottom: trueBottom,
          width: liveRect.width,
          height: liveRect.height,
        };
      }
    }

    const rawT = Math.max(0, Math.min(1, (now - startTime) / MAGIC_SEND_GENIE_DURATION_MS));

    // 紧凑柔和的双相进度：顶沿率先飞向目标（leadP），底沿滞后 8% 丝滑抽离（trailP）
    const leadRaw = Math.min(1, rawT / 0.84);
    const leadP = 1 - Math.pow(1 - leadRaw, 3);

    const trailRaw = Math.max(0, Math.min(1, (rawT - 0.08) / 0.92));
    const trailP = 1 - Math.pow(1 - trailRaw, 3.2);

    const targetCx = lastRect.left + lastRect.width / 2;
    const topY = sy + (lastRect.top - sy) * leadP;
    const botY = sy + (lastRect.bottom - sy) * trailP;

    const topWidthP = Math.pow(leadP, 0.72);
    const botWidthP = Math.pow(trailP, 1.3);

    const topW = sw + (lastRect.width - sw) * topWidthP;
    const botW = sw + (lastRect.width - sw) * botWidthP;

    const topCx = sx + (targetCx - sx) * Math.pow(leadP, 0.88);
    const botCx = sx + (targetCx - sx) * Math.pow(trailP, 1.12);

    const xTL = topCx - topW / 2;
    const xTR = topCx + topW / 2;
    const xBL = botCx - botW / 2;
    const xBR = botCx + botW / 2;

    const spanH = Math.max(4, botY - topY);
    const rTop = Math.min(borderRadiusPx, topW * 0.35, spanH * 0.45);
    const rBot = Math.min(borderRadiusPx, botW * 0.35, spanH * 0.45);

    // 标志性 macOS Genie 双 S 贝塞尔侧边轮廓
    const cy1 = topY + spanH * 0.44;
    const cy2 = topY + spanH * 0.56;

    const d = [
      `M ${(xTL + rTop).toFixed(1)} ${topY.toFixed(1)}`,
      `L ${(xTR - rTop).toFixed(1)} ${topY.toFixed(1)}`,
      `Q ${xTR.toFixed(1)} ${topY.toFixed(1)} ${xTR.toFixed(1)} ${(topY + rTop).toFixed(1)}`,
      `C ${xTR.toFixed(1)} ${cy1.toFixed(1)} ${xBR.toFixed(1)} ${cy2.toFixed(1)} ${xBR.toFixed(1)} ${(botY - rBot).toFixed(1)}`,
      `Q ${xBR.toFixed(1)} ${botY.toFixed(1)} ${(xBR - rBot).toFixed(1)} ${botY.toFixed(1)}`,
      `L ${(xBL + rBot).toFixed(1)} ${botY.toFixed(1)}`,
      `Q ${xBL.toFixed(1)} ${botY.toFixed(1)} ${xBL.toFixed(1)} ${(botY - rBot).toFixed(1)}`,
      `C ${xBL.toFixed(1)} ${cy2.toFixed(1)} ${xTL.toFixed(1)} ${cy1.toFixed(1)} ${xTL.toFixed(1)} ${(topY + rTop).toFixed(1)}`,
      `Q ${xTL.toFixed(1)} ${topY.toFixed(1)} ${(xTL + rTop).toFixed(1)} ${topY.toFixed(1)}`,
      'Z',
    ].join(' ');

    shapePath.setAttribute('d', d);
    clipShape.setAttribute('d', d);
    shapePath.style.opacity = '0.96';

    // 文字严禁超过 1.0 倍拉伸（防止中段拖尾拉高时字形变形）
    const textCx = topCx + (botCx - topCx) * (1 - leadRaw) * 0.5;
    const textWidth = topW + (botW - topW) * (1 - leadRaw) * 0.28;
    const textScaleX = Math.min(1, Math.max(0.32, textWidth / lastRect.width));
    const textScaleY = Math.min(1, Math.max(0.36, spanH / Math.max(1, lastRect.height)));
    const tx = textCx - (lastRect.width * textScaleX) / 2;
    textLayer.style.transform = `translate(${tx}px, ${topY}px) scale(${textScaleX}, ${textScaleY})`;
    textLayer.style.opacity = String(Math.min(1, Math.max(0, (rawT - 0.1) / 0.34)));

    // 末段交叉溶解：快抵达目标时整层 SVG 飞行幻影柔和渐出，真实对话气泡同步顺势轻浮进入，彻底消除硬切与亚像素闪动
    const fadeOutRaw = Math.max(0, Math.min(1, (rawT - GENIE_CROSSFADE_START) / (1 - GENIE_CROSSFADE_START)));
    const fadeOutEase = 1 - Math.pow(1 - fadeOutRaw, 2.4);
    svg.style.opacity = String(Math.max(0, 1 - fadeOutEase));

    if (currentTargetEl) {
      if (rawT >= TARGET_ENTER_START) {
        const enterRaw = Math.max(0, Math.min(1, (rawT - TARGET_ENTER_START) / (1 - TARGET_ENTER_START)));
        const enterEase = 1 - Math.pow(1 - enterRaw, 3);
        appliedOffsetY = (1 - enterEase) * TARGET_ENTER_OFFSET_PX;
        currentTargetEl.style.opacity = String(enterEase);
        currentTargetEl.style.transform =
          appliedOffsetY > 0.05 ? `translate3d(0, ${appliedOffsetY.toFixed(2)}px, 0)` : savedTargetTransform;
      } else {
        appliedOffsetY = 0;
        currentTargetEl.style.opacity = '0';
        currentTargetEl.style.transform = savedTargetTransform;
      }
    }

    if (rawT < 1) {
      rafId = window.requestAnimationFrame(step);
    } else {
      finishFlight(true);
    }
  };

  rafId = window.requestAnimationFrame(step);

  // 初始元素卸载时仅解绑旧目标引用，允许同会话同文本的 UserMessageBlock 接力续飞至终帧
  return () => {
    if (currentTargetEl === targetEl) {
      targetEl.style.opacity = savedTargetOpacity;
      targetEl.style.transform = savedTargetTransform;
      appliedOffsetY = 0;
      currentTargetEl = null;
      detachedAtMs = performance.now();
    }
  };
}

// ==============================
// 导出全视口飞行覆盖层组件
// ==============================

/**
 * `[Renderer]` 承载 macOS Genie 飞行幻影的全视口无阻挡覆盖层（在工作台根壳层挂载一次即可）。
 */
export const MagicSendGenieOverlay: React.FC = React.memo(function MagicSendGenieOverlay() {
  const hostRef = React.useCallback((node: HTMLDivElement | null) => {
    overlayHostEl = node;
    if (!node) {
      for (const flight of Array.from(activeFlights)) {
        flight.cancel();
      }
      activeFlights.clear();
    }
  }, []);

  return (
    <div
      ref={hostRef}
      data-slot="magic-send-genie-layer"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[var(--z-popover)] overflow-hidden select-none"
    />
  );
});
MagicSendGenieOverlay.displayName = 'MagicSendGenieOverlay';

// ==============================
// 私有 DOM 辅助函数
// ==============================

function findVisibleComposerSendButton(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<HTMLElement>('[data-slot="composer-send-btn"]');
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const el = candidates[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

function triggerSendButtonPulse(btn: HTMLElement): void {
  btn.classList.remove('verdor-send-btn-launching');
  void btn.offsetWidth;
  btn.classList.add('verdor-send-btn-launching');
  window.setTimeout(() => {
    btn.classList.remove('verdor-send-btn-launching');
  }, SEND_BTN_LAUNCH_CLASS_MS);
}
