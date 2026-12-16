import * as fs from 'node:fs';
import * as path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PendingApproval__Output } from '@shared/types/index';
import { DockedRim } from '@/components/ui/docked-rim';
import {
  ApprovalDock,
  LocalQueueBar,
  PendingFirstTurnDock,
} from '@/features/approval/index';
import { DockedPlanRimBar } from '@/features/chat-timeline/FloatingPlanPill';
import {
  ComposerBar,
  DOCKED_RIM_PRIORITY,
  resolveDockedRimLayers,
} from '@/features/composer/index';

const sampleApproval: PendingApproval__Output = {
  approvalId: 'apr-0129-1',
  sessionId: 'sess-0129',
  turnId: 'turn-1',
  toolCallId: 'tc-0129-1',
  toolName: 'bash',
  inputJson: JSON.stringify({ command: 'git status' }),
  reason: '查看仓库状态',
  supportsRewrite: false,
  createdUnixMs: '1700000000000',
  originSessionId: '',
  expandsParentScope: false,
  syncProjectIds: [],
  interactionKind: '',
  options: [],
  placeholder: '',
  prefill: '',
  subagentId: '',
  subagentTitle: '',
  elicitationId: '',
  elicitationUrl: '',
  originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
  originModelId: '',
  originTitle: '',
  decisionContext: '',
};

describe('BUG 0129 · 一体化顶沿托盘（DockedRim）优先级叠栈、自下而上动效与真毛玻璃', () => {
  it('队列悬浮在常驻审批上沿，不增加布局高度，展开问答时让出位置', () => {
    const queue = {
      key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'floating-glass' as const,
      floatingAnchor: 'stack-top' as const, dataSlot: 'queued-messages-rim-dock', content: <div>待发消息</div>,
    };
    const approval = {
      key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'docked' as const,
      dataSlot: 'approval-rim-dock', content: <div>待审批</div>,
    };
    const ask = {
      key: 'ask', priority: DOCKED_RIM_PRIORITY.ASK_FLOATING, presentation: 'floating-glass' as const,
      content: <div>问答</div>, collapsedContent: <div>已收起</div>,
    };
    const html = renderToStaticMarkup(
      <ComposerBar mode="chat" draftKey="queue-overlay" dockedRim={[queue, approval]} />,
    );
    expect(html).toContain('data-rim-stack-count="1"');
    expect(html).toMatch(/data-slot="composer-stack-overlay-slot"[^>]*class="[^"]*absolute[^"]*bottom-full/);
    expect(html).toMatch(/data-slot="queued-messages-rim-dock"[^>]*data-rim-surface="glass"/);
    expect(html).toContain('data-slot="approval-rim-dock"');
    expect(resolveDockedRimLayers([queue]).dockedItems).toHaveLength(0);
    expect(resolveDockedRimLayers([queue, ask]).stackOverlay).toBeNull();
    expect(resolveDockedRimLayers([queue, { ...ask, collapsed: true }]).stackOverlay).toBe(queue);
  });

  it('多项审批只挂载快捷键对应的队首，后续项不显示操作，处理后原位补位', () => {
    const second = { ...sampleApproval, approvalId: 'apr-2', toolCallId: 'tc-2', reason: '第二项授权' };
    const third = { ...sampleApproval, approvalId: 'apr-3', toolCallId: 'tc-3', toolName: 'ask_question' };
    const render = (approvals: PendingApproval__Output[]) => renderToStaticMarkup(
      <ApprovalDock approvals={approvals} variant="rim" />,
    );
    const first = render([sampleApproval, second, third]);
    expect(first).toContain('data-approval-count="3"');
    expect(first).toContain('data-slot="approval-stack-back"');
    expect(first).toContain('另有 2 项待审批');
    expect(first).toContain('data-approval-id="apr-0129-1"');
    expect(first).not.toContain('第二项授权');
    expect(first).not.toContain('data-ask-floating="true"');
    expect(first.match(/data-slot="approval-panel"/g)).toHaveLength(1);
    expect(first.match(/<button\b/g)?.length).toBe(render([sampleApproval]).match(/<button\b/g)?.length);
    const next = render([second, third]);
    expect(next).toContain('data-approval-id="apr-2"');
    expect(next).toContain('另有 1 项待审批');
    expect(next).not.toContain('data-approval-id="apr-0129-1"');
    expect(render([third])).toContain('data-ask-floating="true"');
    expect(render([second])).not.toContain('approval-stack-back');
    expect(render([])).toBe('');
  });

  it('ComposerBar 解除 isolate Backdrop Root 截断，且输入舱卡片（z-[5]）严格压在悬浮毛玻璃托盘（z-[4]）前方', () => {
    const floatingHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:0129:floating"
        showContextStrip={false}
        dockedRim={{
          key: 'ask-turn:tc-1',
          priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
          presentation: 'floating-glass',
          dataSlot: 'ask-question-rim-dock',
          content: <div>悬浮磨砂确认内容</div>,
        }}
      />,
    );

    // 1. 严禁再出现截断 backdrop-filter 的 isolation: isolate（Tailwind `isolate`）
    expect(floatingHtml).not.toMatch(/\bisolate\b/);

    // 2. 悬浮顶沿托盘位于 z-[4] + bottom-full -mb-3（12px 精准藏入输入舱 rounded-xl 圆角背面）且带 overflow-y-clip 裁剪底沿滑出
    expect(floatingHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(floatingHtml).toContain('bottom-full -mb-3 z-[4] overflow-y-clip');
    expect(floatingHtml).toContain('data-slot="ask-question-rim-dock"');
    expect(floatingHtml).toContain('docked-rim-glass');
    expect(floatingHtml).toContain('ask-question-glass');
    expect(floatingHtml).toContain('pb-3');

    // 3. 输入舱主卡片为 z-[5]，永远高于所有顶沿托盘层（z-[1..4]），杜绝底边阴影压住输入框
    const cardMatch = /data-slot="composer-floating-card"[^>]*class="([^"]+)"/.exec(floatingHtml);
    expect(cardMatch?.[1]).toContain('z-[5]');
  });

  it('优先级叠栈按「越靠下优先级越高」自上而下排布，并逐级阶梯缩进与递增层级', () => {
    // 故意乱序传入：高优审批(30)、低优计划(10)、中优队列(20)
    const stackedHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:0129:stack"
        showContextStrip={false}
        dockedRim={[
          {
            key: 'approval:apr-1',
            priority: DOCKED_RIM_PRIORITY.APPROVAL,
            presentation: 'docked',
            tone: 'amber',
            dataSlot: 'approval-rim-dock',
            content: <ApprovalDock approvals={[sampleApproval]} variant="rim" bare enableShortcuts={false} />,
          },
          {
            key: 'docked-plan',
            priority: DOCKED_RIM_PRIORITY.PLAN,
            presentation: 'docked',
            dataSlot: 'docked-plan-rim-shell',
            content: <DockedPlanRimBar bare entries={[{ content: '整理架构设计', status: 'in_progress' }]} />,
          },
          {
            key: 'queued-messages',
            priority: DOCKED_RIM_PRIORITY.QUEUE,
            presentation: 'docked',
            dataSlot: 'queued-messages-rim-dock',
            content: (
              <LocalQueueBar
                variant="rim"
                bare
                items={[
                  {
                    id: 'q-0129',
                    sessionId: 'sess-0129',
                    markup: '待发消息',
                    plainText: '待发消息',
                    createdUnixMs: 1_700_000_000_000,
                  },
                ]}
                onEditItem={() => undefined}
                onMoveUpItem={() => undefined}
                onRemoveItem={() => undefined}
              />
            ),
          },
        ]}
      />,
    );

    expect(stackedHtml).toContain('data-rim-stack-count="3"');
    // 渲染顺序必须严格为：计划(10，最上) → 队列(20，居中) → 审批(30，最靠下贴近输入框)
    const planPos = stackedHtml.indexOf('data-slot="docked-plan-rim-shell"');
    const queuePos = stackedHtml.indexOf('data-slot="queued-messages-rim-dock"');
    const approvalPos = stackedHtml.indexOf('data-slot="approval-rim-dock"');
    expect(planPos).toBeGreaterThan(-1);
    expect(queuePos).toBeGreaterThan(planPos);
    expect(approvalPos).toBeGreaterThan(queuePos);

    // 阶梯缩进与景深：最上 mx-7 (depth=2)，中层 mx-5 (depth=1)，最下最高优 mx-2.5 (depth=0)
    expect(stackedHtml).toContain('data-rim-stack-depth="2"');
    expect(stackedHtml).toContain('data-rim-stack-depth="1"');
    expect(stackedHtml).toContain('data-rim-stack-depth="0"');
    expect(stackedHtml).toContain('docked-rim-stacked-upper');
    // 3 层各只有 1 个壳体（bare 子组件不套娃）
    expect(stackedHtml.match(/rounded-t-xl border border-b-0/g)?.length).toBe(3);
  });

  it('resolveDockedRimLayers 最多保留优先级最高的 3 层常驻托盘，悬浮毛玻璃展开时常驻层优雅退让', () => {
    const fourDocked = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', content: null },
      { key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'docked', content: null },
      { key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'docked', content: null },
      { key: 'ask-collapsed', priority: DOCKED_RIM_PRIORITY.ASK_COLLAPSED, presentation: 'docked', content: null },
    ]);
    expect(fourDocked.floatingItem).toBeNull();
    expect(fourDocked.dockedItems.map((i) => i.key)).toEqual(['queue', 'approval', 'ask-collapsed']);

    const withFloating = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', content: null },
      { key: 'ask-floating', priority: DOCKED_RIM_PRIORITY.ASK_FLOATING, presentation: 'floating-glass', content: null },
    ]);
    expect(withFloating.dockedItems).toHaveLength(0);
    expect(withFloating.floatingItem?.key).toBe('ask-floating');

    // 连续 Sheet 收起为单行摘要态时，其余低优先级常驻托盘可继续在上方叠放（最多 2 层 + 1 层收起条 = 3 层）
    const withCollapsedFloating = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', content: null },
      { key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'docked', content: null },
      { key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'docked', content: null },
      {
        key: 'ask-floating',
        priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
        presentation: 'floating-glass',
        collapsed: true,
        collapsedContent: <div>已收起摘要</div>,
        content: <div>完整问答</div>,
      },
    ]);
    expect(withCollapsedFloating.floatingItem?.key).toBe('ask-floating');
    expect(withCollapsedFloating.floatingItem?.collapsed).toBe(true);
    expect(withCollapsedFloating.dockedItems.map((i) => i.key)).toEqual(['queue', 'approval']);
  });

  it('连续 Sheet 展开 ↔ 收起共用同一壳体与 verdo-sheet-section 连贯过渡，不销毁重建', () => {
    const expandedSheetHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:0129:sheet-expanded"
        showContextStrip={false}
        dockedRim={{
          key: 'ask-turn:tc-sheet',
          priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
          presentation: 'floating-glass',
          dataSlot: 'ask-question-rim-dock',
          collapsed: false,
          collapsedDataSlot: 'ask-question-collapsed-bar',
          collapsedContent: <div>已收起摘要条</div>,
          content: <div>完整交互确认面板</div>,
        }}
      />,
    );
    expect(expandedSheetHtml).toContain('data-rim-sheet-collapsed="false"');
    expect(expandedSheetHtml).toContain('data-rim-surface="glass"');
    expect(expandedSheetHtml).toContain('data-slot="docked-rim-sheet-expanded" data-open="true"');
    expect(expandedSheetHtml).toContain('data-slot="ask-question-collapsed-bar" data-open="false"');

    const collapsedSheetHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:0129:sheet-collapsed"
        showContextStrip={false}
        dockedRim={{
          key: 'ask-turn:tc-sheet',
          priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
          presentation: 'floating-glass',
          dataSlot: 'ask-question-rim-dock',
          collapsed: true,
          collapsedDataSlot: 'ask-question-collapsed-bar',
          collapsedContent: <div>已收起摘要条</div>,
          content: <div>完整交互确认面板</div>,
        }}
      />,
    );
    expect(collapsedSheetHtml).toContain('data-rim-sheet-collapsed="true"');
    expect(collapsedSheetHtml).toContain('data-rim-surface="default"');
    expect(collapsedSheetHtml).toContain('data-slot="docked-rim-sheet-expanded" data-open="false"');
    expect(collapsedSheetHtml).toContain('data-slot="ask-question-collapsed-bar" data-open="true"');
  });

  it('DockedRim surface="glass" 不与默认实底 bg-muted/92 冲突，且 globals.css 使用向上投影与强磨砂毛玻璃', () => {
    const glassHtml = renderToStaticMarkup(
      <DockedRim surface="glass" data-slot="ask-question-rim-dock">
        <div>毛玻璃测试</div>
      </DockedRim>,
    );

    expect(glassHtml).toContain('docked-rim-glass');
    expect(glassHtml).toContain('ask-question-glass');
    expect(glassHtml).not.toContain('bg-muted/92');
    expect(glassHtml).not.toContain('border-border/80');

    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    const glassRuleMatch = /\.docked-rim-glass,\s*\.ask-question-glass\s*\{([^}]+)\}/.exec(globalsCss);
    expect(glassRuleMatch).not.toBeNull();
    const glassRuleBody = glassRuleMatch![1];
    expect(glassRuleBody).toContain('backdrop-filter: blur(28px)');
    expect(glassRuleBody).toContain('var(--shadow-docked-rim-glass)');
    expect(glassRuleBody).not.toContain('var(--shadow-popover)');
    // BUG 0151 防回归：-webkit-backdrop-filter 必须写在标准 backdrop-filter 之前，
    // 否则 LightningCSS 会保留末条声明并抹除标准属性，导致 Chromium/Electron 退化为清玻璃。
    const webkitIdx = glassRuleBody.indexOf('-webkit-backdrop-filter:');
    const stdIdx = glassRuleBody.search(/(?<!-webkit-)backdrop-filter:/);
    expect(stdIdx).toBeGreaterThan(-1);
    if (webkitIdx !== -1) {
      expect(webkitIdx).toBeLessThan(stdIdx);
    }
    expect(globalsCss).toContain('--shadow-docked-rim-glass:');
    expect(globalsCss).toContain('.docked-rim-stacked-upper');
  });

  it('拆分后的业务纯内容子组件在 bare 模式下不自行渲染 DockedRim 外壳', () => {
    const approvalBare = renderToStaticMarkup(
      <ApprovalDock approvals={[sampleApproval]} variant="rim" bare enableShortcuts={false} />,
    );
    expect(approvalBare).not.toContain('rounded-t-xl border border-b-0');

    const queueBare = renderToStaticMarkup(
      <LocalQueueBar
        variant="rim"
        bare
        items={[
          {
            id: 'q-0129',
            sessionId: 'sess-0129',
            markup: '测试待发消息',
            plainText: '测试待发消息',
            createdUnixMs: 1_700_000_000_000,
          },
        ]}
        onEditItem={() => undefined}
        onMoveUpItem={() => undefined}
        onRemoveItem={() => undefined}
      />,
    );
    expect(queueBare).toContain('data-slot="local-queue-bar"');
    expect(queueBare).not.toContain('rounded-t-xl border border-b-0');

    const planBare = renderToStaticMarkup(
      <DockedPlanRimBar
        bare
        entries={[{ content: '整理架构设计', status: 'in_progress' }]}
      />,
    );
    expect(planBare).toContain('data-slot="docked-plan-rim-bar"');
    expect(planBare).not.toContain('rounded-t-xl border border-b-0');

    const firstTurnBare = renderToStaticMarkup(
      <PendingFirstTurnDock
        bare
        statusText="正在准备会话环境…"
        promptPreview="帮我排查一下日志"
        onCancelAndRestore={() => undefined}
      />,
    );
    expect(firstTurnBare).toContain('data-slot="pending-first-turn-dock"');
    expect(firstTurnBare).not.toContain('rounded-t-xl border border-b-0');
  });
});
