/**
 * `[E2E Helper]` design/0052 & BUG 0128 几何零叠压专项隔离渲染夹具。
 *
 * @remarks
 * 在独立 Electron 渲染壳中挂载真实 `ChatTimeline`（带 `<LazyMotion features={domAnimation} strict>`），
 * 通过真实 `applySessionFrame` 注入状态帧，覆盖全部 4 类高危叠压场景与双主题三档动效复核。
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { domAnimation, LazyMotion } from 'motion/react';
import type { SessionServerFrame__Output } from '@shared/types/index';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { initRendererI18n, rendererI18n } from '@/i18n';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import '@/styles/globals.css';

const wrapper = document.createElement('div');
wrapper.style.cssText =
  'display:flex;flex-direction:column;width:960px;height:680px;margin:0 auto;overflow:hidden;background:var(--background);';
document.body.append(wrapper);

const root = createRoot(wrapper);

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settleFrames(count = 6) {
  for (let i = 0; i < count; i += 1) {
    await nextFrame();
  }
}

interface OverlapViolation {
  readonly prevKey: string;
  readonly nextKey: string;
  readonly prevBottom: number;
  readonly nextTop: number;
  readonly overlapPx: number;
}

/** 抽检所有可见块（历史块 + ActiveTurnTail）的包围盒，硬断言 prevRect.bottom <= nextRect.top + 0.5。 */
function inspectGeometryOverlap(): {
  readonly visibleBlockCount: number;
  readonly absoluteBlockCount: number;
  readonly violations: OverlapViolation[];
  readonly virtualized: boolean;
  readonly danglingRunningSpins: number;
} {
  const scroll = wrapper.querySelector<HTMLElement>('[data-timeline-scroll]');
  const virtualized = scroll?.dataset.virtualized === 'true';
  const blocks = Array.from(
    wrapper.querySelectorAll<HTMLElement>(
      '[data-slot="flow-timeline-block"], [data-slot="active-turn-tail"]',
    ),
  );
  const measured: { key: string; top: number; bottom: number; abs: boolean }[] = [];
  for (const el of blocks) {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0.5) continue;
    const pos = getComputedStyle(el).position;
    measured.push({
      key: el.dataset.flowBlockKey ?? el.dataset.slot ?? 'unknown',
      top: rect.top,
      bottom: rect.bottom,
      abs: pos === 'absolute' || pos === 'fixed',
    });
  }

  const violations: OverlapViolation[] = [];
  for (let i = 1; i < measured.length; i += 1) {
    const prev = measured[i - 1]!;
    const next = measured[i]!;
    const overlapPx = prev.bottom - next.top;
    if (overlapPx > 0.5) {
      violations.push({
        prevKey: prev.key,
        nextKey: next.key,
        prevBottom: prev.bottom,
        nextTop: next.top,
        overlapPx,
      });
    }
  }

  // 检查已提交历史区域内是否存在残留的 running-spin（仅允许活跃尾部存在）
  const historyList = wrapper.querySelector<HTMLElement>('[data-slot="flow-timeline-list"]');
  const danglingRunningSpins = historyList
    ? historyList.querySelectorAll('[data-kind="running-spin"]').length
    : 0;

  return {
    visibleBlockCount: measured.length,
    absoluteBlockCount: measured.filter((m) => m.abs).length,
    violations,
    virtualized,
    danglingRunningSpins,
  };
}

function pushViewToStore(view: ReturnType<typeof createEmptySessionViewState>) {
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: 'sess-e2e-0128',
    loadingSnapshot: false,
    committedTurns: view.committedTurns,
    activeTurn: view.activeTurn,
    view,
  }));
}

function makeFrame(
  seq: number,
  turnId: string,
  event: string,
  payload: Record<string, unknown>,
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-e2e-0128',
    seq: String(seq),
    turnId,
    timestampUnixMs: String(1_700_000_000_000 + seq * 100),
    event,
    [event]: payload,
  } as unknown as SessionServerFrame__Output;
}

/** 构造 > 60 块长会话 + 中断续发 + 活跃流式尾部场景并逐帧检查几何零叠压。 */
async function runAllOverlapScenarios() {
  useUiStore.getState().reset();
  useUiStore.setState({
    timelineDisplayMode: 'all',
    timelineRecentCount: 10,
    resolvedMotionMode: 'full',
    isWindowVisible: true,
  });

  let seq = 1;
  let view = createEmptySessionViewState();

  // 场景 1：构造 18 轮 × 多步工具调用与中间回复（总块数 > 90，触发单层 FlowTimelineViewport 虚拟化）
  for (let t = 1; t <= 18; t += 1) {
    const turnId = `turn-${t}`;
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'userTurnCommitted', {
        messageId: `u-${t}`,
        prompt: `第 ${t} 轮：检查并重构核心模块`,
        clientId: 'desktop',
        mentions: [],
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'thinkingDelta', {
        itemId: `th-${t}`,
        delta: `第 ${t} 轮思考：分析依赖结构与模块边界。`,
      }),
    );
    for (let s = 1; s <= 4; s += 1) {
      const tcId = `tc-${t}-${s}`;
      view = applySessionFrame(
        view,
        makeFrame(seq++, turnId, 'toolCallStarted', {
          toolCallId: tcId,
          toolName: s % 2 === 0 ? 'bash' : 'read_file',
          inputJson:
            s % 2 === 0
              ? JSON.stringify({ command: `grep -rn "step_${t}_${s}" src/` })
              : JSON.stringify({ path: `src/module-${t}/file-${s}.ts` }),
        }),
      );
      view = applySessionFrame(
        view,
        makeFrame(seq++, turnId, 'toolCallCompleted', {
          toolCallId: tcId,
          output: `line 1\nline 2\nmatched ${t}-${s}`,
          isError: t === 17 && s === 2,
          durationMs: 42,
        }),
      );
    }
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'textDelta', {
        itemId: `mid-${t}`,
        delta: `中间结论 ${t}：已完成检查，继续下一步验证。\n\n- 要点 A\n- 要点 B`,
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'toolCallStarted', {
        toolCallId: `tc-${t}-post`,
        toolName: 'edit_file',
        inputJson: JSON.stringify({ path: `src/module-${t}/index.ts` }),
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'toolCallCompleted', {
        toolCallId: `tc-${t}-post`,
        output: 'updated',
        isError: false,
        durationMs: 25,
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'textDelta', {
        itemId: `final-${t}`,
        delta: `第 ${t} 轮最终回复：改动已完成并通过检查。`,
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, turnId, 'turnSettled', {
        status: 'TURN_STATUS_IDLE',
      }),
    );
  }

  pushViewToStore(view);
  await settleFrames(8);

  const s1 = inspectGeometryOverlap();

  // 场景 2：在长会话上连续快速展开/收起过程组与命令详情，逐帧抽检零叠压，并检验展开瞬间与稳态下头圆点/颈线/子步竖线严格共轴且零缝隙衔接
  const s2Violations: OverlapViolation[] = [];
  let maxRailAxisDeltaPx = 0;
  let maxNeckJoinGapPx = 0;
  const sampleGroupRailAlignment = () => {
    const openGroups = wrapper.querySelectorAll<HTMLElement>(
      '[data-slot="semantic-collapsible-group"][data-chained="true"][data-group-open="true"]',
    );
    for (const group of openGroups) {
      const headDot = group.querySelector<HTMLElement>('.st-head-wrap > .st-dot');
      const neck = group.querySelector<HTMLElement>('.st-head-wrap > .st-group-neck');
      const firstSub = group.querySelector<HTMLElement>('.st-sub-step[data-first-step="true"]');
      const firstLineIn = firstSub?.querySelector<HTMLElement>(':scope > .st-line-in');
      const firstDot = firstSub?.querySelector<HTMLElement>(':scope > .st-dot');
      if (!headDot || !neck || !firstLineIn || !firstDot) continue;
      const hd = headDot.getBoundingClientRect();
      const nk = neck.getBoundingClientRect();
      const li = firstLineIn.getBoundingClientRect();
      const fd = firstDot.getBoundingClientRect();
      if (hd.width === 0 || fd.width === 0 || nk.height === 0 || li.height === 0) continue;
      const dotAxisDelta = Math.abs(hd.left + hd.width / 2 - (fd.left + fd.width / 2));
      const lineAxisDelta = Math.abs(nk.left - li.left);
      const neckJoinGap = Math.abs(nk.bottom - li.top);
      maxRailAxisDeltaPx = Math.max(maxRailAxisDeltaPx, dotAxisDelta, lineAxisDelta);
      maxNeckJoinGapPx = Math.max(maxNeckJoinGapPx, neckJoinGap);
    }
  };

  const toggleButtons = Array.from(
    wrapper.querySelectorAll<HTMLElement>('[data-slot="semantic-group-header"]'),
  ).slice(0, 4);
  // 先验证点击「过程步骤」能真实收起（含带失败步骤的组）且再次点击能重新展开
  let committedGroupCollapsedActually = false;
  let committedGroupReexpandedActually = false;
  const firstBtn = toggleButtons[0];
  if (firstBtn) {
    const groupHost = firstBtn.closest<HTMLElement>('[data-slot="timeline-tool-group"]');
    firstBtn.click();
    await settleFrames(4);
    await new Promise((resolve) => setTimeout(resolve, 320));
    const collapseBox = groupHost?.querySelector<HTMLElement>('[data-slot="velvet-collapse"]');
    committedGroupCollapsedActually =
      firstBtn.getAttribute('aria-expanded') === 'false' &&
      collapseBox?.dataset.open === 'false' &&
      (collapseBox?.getBoundingClientRect().height ?? 999) <= 1;
    firstBtn.click();
    await settleFrames(4);
    await new Promise((resolve) => setTimeout(resolve, 380));
    committedGroupReexpandedActually =
      firstBtn.getAttribute('aria-expanded') === 'true' &&
      collapseBox?.dataset.open === 'true' &&
      (collapseBox?.getBoundingClientRect().height ?? 0) > 20;
  }

  for (let round = 0; round < 3; round += 1) {
    for (const btn of toggleButtons) {
      btn.click();
      await nextFrame();
      s2Violations.push(...inspectGeometryOverlap().violations);
      sampleGroupRailAlignment();
    }
  }
  await settleFrames(6);
  s2Violations.push(...inspectGeometryOverlap().violations);
  sampleGroupRailAlignment();

  // 场景 3：1:1 复现 BUG 0128 —— 连续 user_requested 中断 + 立即续发新消息 + ActiveTurnTail 流式增长 + SemanticTailOrb
  const s3Violations: OverlapViolation[] = [];
  for (let k = 1; k <= 2; k += 1) {
    const abortTurnId = `turn-abort-${k}`;
    view = applySessionFrame(
      view,
      makeFrame(seq++, abortTurnId, 'userTurnCommitted', {
        messageId: `u-abort-${k}`,
        prompt: `尝试执行耗时命令 #${k}`,
        clientId: 'desktop',
        mentions: [],
      }),
    );
    view = applySessionFrame(
      view,
      makeFrame(seq++, abortTurnId, 'toolCallStarted', {
        toolCallId: `tc-abort-${k}`,
        toolName: 'bash',
        inputJson: '{"command":"grep -rnE pattern src/"}',
      }),
    );
    pushViewToStore(view);
    await nextFrame();
    s3Violations.push(...inspectGeometryOverlap().violations);

    // 触发 user_requested 中断：在途工具必须收敛为 aborted，严禁残留 running-spin
    view = applySessionFrame(
      view,
      makeFrame(seq++, abortTurnId, 'turnAborted', {
        reason: 'user_requested',
        clientId: 'desktop',
      }),
    );
    pushViewToStore(view);
    await nextFrame();
    s3Violations.push(...inspectGeometryOverlap().violations);
  }

  // 立刻续发新一轮活跃消息并流式增长，检验 SemanticTailOrb 与末条中断块零叠压
  const liveTurnId = 'turn-live-final';
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'userTurnCommitted', {
      messageId: 'u-live',
      prompt: '现在开始正式执行最终方案',
      clientId: 'desktop',
      mentions: [],
    }),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'usageUpdated', {
      turnUsage: {
        inputTokens: '4200',
        outputTokens: '2600',
        cacheReadTokens: '0',
        cacheWriteTokens: '0',
        costUsd: 0,
      },
    }),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallStarted', {
      toolCallId: 'tc-live-edit',
      toolName: 'edit_file',
      inputJson: '{"path":"src/renderer/features/chat-timeline/ChatTimeline.tsx"}',
    }),
  );
  pushViewToStore(view);
  await settleFrames(5);

  const s3Live = inspectGeometryOverlap();
  s3Violations.push(...s3Live.violations);
  const liveIndicatorDetached = Boolean(
    wrapper.querySelector('[data-slot="active-turn-live-indicator"][data-detached="true"]'),
  );
  const legacyTailOrbAbsent = !wrapper.querySelector('[data-slot="semantic-tail-orb"]');
  const liveRowShimmerActive =
    Boolean(
      wrapper.querySelector(
        '[data-slot="active-turn-tail"] [data-step-running="true"] .verdor-step-text-shimmer',
      ),
    ) &&
    !wrapper.querySelector(
      '[data-slot="active-turn-tail"] [data-step-running="true"].verdor-step-row-shimmer',
    );
  const liveIndicatorNoShimmer = !wrapper.querySelector(
    '[data-slot="active-turn-live-indicator"] .verdor-step-row-shimmer, [data-slot="active-turn-live-indicator"] .verdor-step-text-shimmer, [data-slot="active-turn-live-indicator"] .verdor-step-text-shimmer-muted',
  );
  const blurSwapTextPresent = Boolean(
    wrapper.querySelector('[data-slot="active-turn-tail"] [data-slot="blur-swap-text"]'),
  );
  const tailTokenText =
    wrapper.querySelector('[data-slot="active-turn-live-tokens"]')?.textContent ?? '';

  // 先流式输出一段助手文本（尚无后续工具）：应按乐观结项文本贴左无圆点渲染
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallCompleted', {
      toolCallId: 'tc-live-edit',
      output: 'ok',
      isError: false,
      durationMs: 30,
    }),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'textDelta', {
      itemId: 'a-live-mid',
      delta: '先同步一下当前修改进度，下面再补跑一轮类型校验。',
    }),
  );
  pushViewToStore(view);
  await settleFrames(4);
  const streamingProseStartsUnchained = Boolean(
    wrapper.querySelector('[data-slot="active-turn-tail"] [data-slot="final-prose"][data-chained="false"]'),
  );
  const streamingProseHasNoDotInitially = !wrapper.querySelector(
    '[data-slot="active-turn-tail"] [data-slot="final-prose-rail"] .st-dot',
  );

  // 随后追加新工具：刚刚那段文本原位平滑右移升级为带空心灰点的 interim_prose，并接上新工具
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallStarted', {
      toolCallId: 'tc-live-verify',
      toolName: 'bash',
      inputJson: '{"command":"pnpm run typecheck"}',
    }),
  );
  pushViewToStore(view);
  await settleFrames(4);
  const streamingProseUpgradedToChained = Boolean(
    wrapper.querySelector(
      '[data-slot="active-turn-tail"] [data-slot="interim-prose-rail"][data-chained="true"] .st-dot[data-kind="neutral-ring"]',
    ),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallCompleted', {
      toolCallId: 'tc-live-verify',
      output: '0 errors',
      isError: false,
      durationMs: 40,
    }),
  );
  // 同时验证活跃轮次（MessageTurn 路径）里的多步过程组也能真实点击收起与重新展开
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallStarted', {
      toolCallId: 'tc-live-verify-2',
      toolName: 'read_file',
      inputJson: '{"path":"package.json"}',
    }),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'toolCallCompleted', {
      toolCallId: 'tc-live-verify-2',
      output: 'ok',
      isError: true,
      durationMs: 20,
    }),
  );
  pushViewToStore(view);
  await settleFrames(4);
  const activeGroupBtn = wrapper.querySelector<HTMLElement>(
    '[data-slot="active-turn-tail"] [data-slot="semantic-group-header"]',
  );
  let activeTurnGroupCollapsedActually = false;
  if (activeGroupBtn) {
    const activeGroupHost = activeGroupBtn.closest<HTMLElement>('[data-slot="timeline-tool-group"]');
    activeGroupBtn.click();
    await settleFrames(4);
    activeTurnGroupCollapsedActually =
      activeGroupBtn.getAttribute('aria-expanded') === 'false' &&
      activeGroupHost?.dataset.collapsed === 'true';
    activeGroupBtn.click();
    await settleFrames(4);
  }

  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'textDelta', {
      itemId: 'a-live-final',
      delta: '已完成最终重构并验证零叠压。',
    }),
  );
  view = applySessionFrame(
    view,
    makeFrame(seq++, liveTurnId, 'turnSettled', {
      status: 'TURN_STATUS_IDLE',
    }),
  );
  pushViewToStore(view);
  await settleFrames(6);
  const s3Settled = inspectGeometryOverlap();
  s3Violations.push(...s3Settled.violations);
  const finalProseDetached = Boolean(
    wrapper.querySelector('[data-slot="final-prose"][data-chained="false"]'),
  );
  const liveIndicatorAfterSettled = Boolean(
    wrapper.querySelector('[data-slot="active-turn-live-indicator"]'),
  );
  const settledGroupRetainsRail = Boolean(
    wrapper.querySelector(
      '[data-slot="flow-timeline-list"] [data-slot="semantic-collapsible-group"][data-chained="true"] .st-sub-step .st-line-in',
    ),
  );

  // 场景 4：拖拽改变主走廊宽度 + 双主题（日和竹影 Light / 墨竹夜露 Dark）× 三档动效复核
  const s4Violations: OverlapViolation[] = [];
  const themeRailTokens: Record<string, { bamboo: string; halo: string }> = {};
  for (const theme of ['light', 'dark'] as const) {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    for (const widthPx of [960, 480, 740]) {
      wrapper.style.width = `${widthPx}px`;
      await settleFrames(3);
      s4Violations.push(...inspectGeometryOverlap().violations);
    }
    const cs = getComputedStyle(document.documentElement);
    themeRailTokens[theme] = {
      bamboo: cs.getPropertyValue('--rail-bamboo').trim(),
      halo: cs.getPropertyValue('--rail-halo').trim(),
    };
  }
  for (const motionMode of ['full', 'reduced', 'off'] as ResolvedMotionMode[]) {
    document.documentElement.dataset.motion = motionMode;
    useUiStore.setState({ resolvedMotionMode: motionMode });
    await settleFrames(2);
    s4Violations.push(...inspectGeometryOverlap().violations);
  }

  return {
    s1,
    s2Violations,
    committedGroupCollapsedActually,
    committedGroupReexpandedActually,
    activeTurnGroupCollapsedActually,
    maxRailAxisDeltaPx,
    maxNeckJoinGapPx,
    s3Violations,
    s3DanglingRunningSpins: s3Settled.danglingRunningSpins,
    liveIndicatorDetached,
    legacyTailOrbAbsent,
    liveRowShimmerActive,
    liveIndicatorNoShimmer,
    blurSwapTextPresent,
    streamingProseStartsUnchained,
    streamingProseHasNoDotInitially,
    streamingProseUpgradedToChained,
    tailTokenText,
    finalProseDetached,
    liveIndicatorAfterSettled,
    settledGroupRetainsRail,
    s4Violations,
    themeRailTokens,
  };
}

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  root.render(
    <I18nextProvider i18n={rendererI18n}>
      <LazyMotion features={domAnimation} strict>
        <ChatTimeline />
      </LazyMotion>
    </I18nextProvider>,
  );
  Object.assign(window, { noOverlapTest: { runAllOverlapScenarios } });
});
export type NoOverlapReport = Awaited<ReturnType<typeof runAllOverlapScenarios>>;
