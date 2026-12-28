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
import {
  ChatTimeline,
  DockedPlanRimBar,
  TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
} from '@/features/chat-timeline/index';
import {
  ComposerBar,
  DOCKED_RIM_PRIORITY,
  isFloatingRimGlassSurfaceActive,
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
  toolMeta: null,
};

describe('BUG 0129 · 一体化唯一顶沿托盘（DockedRim）单壳体分段、自下而上动效与真毛玻璃', () => {
  it('展开态队列与审批并发时合并进唯一 1 个毛玻璃 Rim 壳体并用 <hr> 分隔（绝不 Rim 套 Rim），展开问答时独占让位', () => {
    const queue = {
      key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'floating-glass' as const,
      floatingAnchor: 'stack-top' as const, dataSlot: 'queued-messages-rim-dock', content: <div>待发消息</div>,
    };
    const approval = {
      key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'docked' as const,
      tone: 'amber' as const, dataSlot: 'approval-rim-dock', content: <div>待审批</div>,
    };
    const ask = {
      key: 'ask', priority: DOCKED_RIM_PRIORITY.ASK_FLOATING, presentation: 'floating-glass' as const,
      content: <div>问答</div>, collapsedContent: <div>已收起</div>,
    };
    const html = renderToStaticMarkup(
      <ComposerBar mode="chat" draftKey="queue-overlay" dockedRim={[queue, approval]} />,
    );
    // 唯一 1 个悬浮 Rim 外框：绝不出现常规流 composer-work-rim-slot、第二层 composer-stack-overlay-slot 或双圆角外框
    expect(html.match(/rounded-t-xl border border-b-0/g)?.length).toBe(1);
    expect(html).not.toContain('composer-stack-overlay-slot');
    expect(html).not.toContain('data-slot="composer-work-rim-slot"');
    expect(html).toContain('data-slot="composer-floating-rim-slot"');
    expect(html).toContain('data-rim-stack-count="2"');
    expect(html).toContain('data-slot="composer-unified-rim"');
    expect(html).toContain('data-rim-surface="glass"');
    expect(html).toContain('data-rim-section-count="2"');
    expect(html.match(/<hr[^>]*data-slot="docked-rim-divider"/g)?.length).toBe(1);
    expect(html).toContain('data-slot="queued-messages-rim-dock"');
    expect(html).toContain('data-slot="approval-rim-dock"');

    // 纯函数分层裁决：dockedItems 与 floatingItems 永远互斥
    expect(resolveDockedRimLayers([queue]).dockedItems).toHaveLength(0);
    expect(resolveDockedRimLayers([queue]).floatingItems.map((i) => i.key)).toEqual(['queue']);
    expect(resolveDockedRimLayers([queue, ask]).floatingItems.map((i) => i.key)).toEqual(['ask']);
    expect(resolveDockedRimLayers([queue, ask]).dockedItems).toHaveLength(0);
    // 队列展开 + Ask 收起：合并进唯一悬浮壳体，中间以分割线分隔
    const queueAndCollapsedAsk = resolveDockedRimLayers([queue, { ...ask, collapsed: true }]);
    expect(queueAndCollapsedAsk.dockedItems).toHaveLength(0);
    expect(queueAndCollapsedAsk.floatingItems.map((i) => i.key)).toEqual(['queue', 'ask']);
    expect(queueAndCollapsedAsk.stackOverlay).toBeNull();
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

  it('多项并发常驻托盘合并进唯一 1 个 Rim 壳体：按「越靠下优先级越高」自上而下排布，分段间以 <hr> 分隔、零缩进套娃', () => {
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
    expect(stackedHtml).toContain('data-slot="composer-unified-rim"');
    expect(stackedHtml).toContain('data-rim-section-count="3"');
    // 渲染顺序必须严格为：计划(10，最上) → 队列(20，居中) → 审批(30，最靠下贴近输入框)
    const planPos = stackedHtml.indexOf('data-slot="docked-plan-rim-shell"');
    const queuePos = stackedHtml.indexOf('data-slot="queued-messages-rim-dock"');
    const approvalPos = stackedHtml.indexOf('data-slot="approval-rim-dock"');
    expect(planPos).toBeGreaterThan(-1);
    expect(queuePos).toBeGreaterThan(planPos);
    expect(approvalPos).toBeGreaterThan(queuePos);

    // 永远只有唯一 1 个 Rim 圆角外框，3 个分段之间恰好 2 条 <hr> 分割线，彻底消灭多层缩进套娃
    expect(stackedHtml.match(/rounded-t-xl border border-b-0/g)?.length).toBe(1);
    expect(stackedHtml.match(/<hr[^>]*data-slot="docked-rim-divider"/g)?.length).toBe(2);
    expect(stackedHtml).not.toContain('docked-rim-stacked-upper');
    expect(stackedHtml).not.toContain('data-rim-stack-depth');
  });

  it('resolveDockedRimLayers 彻底取消常规流占位，最多保留优先级最高的 3 段并全部收口至唯一悬浮层，独占毛玻璃展开时其余段退让', () => {
    const fourItems = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', compact: true, content: null },
      { key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'docked', compact: true, content: null },
      { key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'floating-glass', floatingAnchor: 'stack-top', content: null },
      { key: 'ask-collapsed', priority: DOCKED_RIM_PRIORITY.ASK_COLLAPSED, presentation: 'docked', compact: true, content: null },
    ]);
    expect(fourItems.dockedItems).toHaveLength(0);
    expect(fourItems.floatingItems.map((i) => i.key)).toEqual(['queue', 'approval', 'ask-collapsed']);
    expect(fourItems.floatingItem?.key).toBe('approval');

    const withFloating = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', compact: true, content: null },
      { key: 'ask-floating', priority: DOCKED_RIM_PRIORITY.ASK_FLOATING, presentation: 'floating-glass', content: null },
    ]);
    expect(withFloating.dockedItems).toHaveLength(0);
    expect(withFloating.floatingItem?.key).toBe('ask-floating');
    expect(withFloating.floatingItems.map((i) => i.key)).toEqual(['ask-floating']);

    // 连续 Sheet 收起为单行摘要态并与其它段并发时，依然全部归口唯一悬浮壳体（最多 3 段，零常规流占位、零双壳叠压）
    const withCollapsedFloating = resolveDockedRimLayers([
      { key: 'plan', priority: DOCKED_RIM_PRIORITY.PLAN, presentation: 'docked', compact: true, content: null },
      { key: 'queue', priority: DOCKED_RIM_PRIORITY.QUEUE, presentation: 'docked', compact: true, content: null },
      { key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'floating-glass', floatingAnchor: 'stack-top', content: null },
      {
        key: 'ask-floating',
        priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
        presentation: 'floating-glass',
        collapsed: true,
        collapsedContent: <div>已收起摘要</div>,
        content: <div>完整问答</div>,
      },
    ]);
    expect(withCollapsedFloating.dockedItems).toHaveLength(0);
    expect(withCollapsedFloating.floatingItems.map((i) => i.key)).toEqual([
      'queue',
      'approval',
      'ask-floating',
    ]);
  });

  it('挂载项目审批等交互 Rim 统一悬浮磨砂不占文档流，最小单行紧凑态落入 Timeline 内部永久【伪占位】且保持低噪实底', () => {
    const mountApproval: PendingApproval__Output = {
      ...sampleApproval,
      approvalId: 'apr-mount-1',
      toolName: 'mcp__verdor__request_project_mount',
      inputJson: JSON.stringify({ action: 'attach', repo_id: 'repo-1', reason: '补充挂载目标仓库' }),
      reason: '补充挂载目标仓库',
    };
    const mountHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:mount-floating"
        showContextStrip={false}
        dockedRim={{
          key: 'approval:sess-mount',
          priority: DOCKED_RIM_PRIORITY.APPROVAL,
          presentation: 'floating-glass',
          floatingAnchor: 'stack-top',
          tone: 'amber',
          dataSlot: 'approval-rim-dock',
          content: <ApprovalDock approvals={[mountApproval]} variant="rim" bare enableShortcuts={false} />,
        }}
      />,
    );
    expect(mountHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(mountHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(mountHtml).toContain('bottom-full -mb-3 z-[4]');
    expect(mountHtml).toContain('data-slot="approval-rim-dock"');
    expect(mountHtml).toContain('data-rim-surface="glass"');
    expect(mountHtml).toContain('data-rim-tone="amber"');
    expect(mountHtml).not.toContain('data-rim-compact="true"');

    // 单行紧凑态（如收起的执行计划条 / 单行浏览器状态条）同在唯一悬浮壳体内但降为实底 default，不激活毛玻璃
    const compactPlanConfig = {
      key: 'docked-plan',
      priority: DOCKED_RIM_PRIORITY.PLAN,
      presentation: 'floating-glass' as const,
      floatingAnchor: 'stack-top' as const,
      compact: true,
      dataSlot: 'docked-plan-rim-shell',
      content: <DockedPlanRimBar bare entries={[{ content: '整理架构设计', status: 'in_progress' }]} />,
    };
    expect(isFloatingRimGlassSurfaceActive([compactPlanConfig])).toBe(false);
    expect(isFloatingRimGlassSurfaceActive([{ ...compactPlanConfig, compact: false }])).toBe(true);

    const compactHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:compact-plan"
        showContextStrip={false}
        dockedRim={compactPlanConfig}
      />,
    );
    expect(compactHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(compactHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(compactHtml).toContain('data-rim-surface="default"');
    expect(compactHtml).toContain('data-rim-compact="true"');

    // 即使当前没有任何 Rim，ChatTimeline 滚筒内部底部也始终预留最小单行【伪占位】留白
    const timelineHtml = renderToStaticMarkup(<ChatTimeline />);
    expect(timelineHtml).toContain('data-rim-placeholder="true"');
    expect(timelineHtml).toContain(TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS);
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
    expect(globalsCss).not.toContain('.docked-rim-stacked-upper');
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

  it('单一 Rim 不变量：任意并发组合下输入舱顶沿永远最多 1 个圆角 Rim 外框，同步显示严格用 <hr> 分隔', () => {
    const plan = {
      key: 'plan',
      priority: DOCKED_RIM_PRIORITY.PLAN,
      presentation: 'docked' as const,
      dataSlot: 'docked-plan-rim-shell',
      content: <div>执行计划</div>,
    };
    const queueCollapsed = {
      key: 'queue',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass' as const,
      floatingAnchor: 'stack-top' as const,
      collapsed: true,
      collapsedDataSlot: 'queued-messages-collapsed-bar',
      collapsedContent: <div>已收起队列</div>,
      content: <div>完整队列</div>,
    };
    const queueExpanded = { ...queueCollapsed, collapsed: false };
    const approval = {
      key: 'approval',
      priority: DOCKED_RIM_PRIORITY.APPROVAL,
      presentation: 'docked' as const,
      tone: 'amber' as const,
      dataSlot: 'approval-rim-dock',
      content: <div>权限审批</div>,
    };
    const browser = {
      key: 'browser',
      priority: DOCKED_RIM_PRIORITY.BROWSER_CONTROL,
      presentation: 'docked' as const,
      dataSlot: 'browser-use-rim-dock',
      content: <div>浏览器受控</div>,
    };
    const computer = {
      key: 'computer',
      priority: DOCKED_RIM_PRIORITY.COMPUTER_CONTROL,
      presentation: 'docked' as const,
      tone: 'destructive' as const,
      dataSlot: 'computer-use-rim-dock',
      content: <div>电脑受控异常</div>,
    };
    const askCollapsed = {
      key: 'ask',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass' as const,
      collapsed: true,
      collapsedDataSlot: 'ask-question-collapsed-bar',
      collapsedContent: <div>已收起提问</div>,
      content: <div>完整提问</div>,
    };
    const askExpanded = { ...askCollapsed, collapsed: false };

    const scenarios = [
      { name: '计划+收起队列+收起Ask', items: [plan, queueCollapsed, askCollapsed], expectedDividers: 2 },
      { name: '审批+浏览器+电脑控制', items: [approval, browser, computer], expectedDividers: 2 },
      { name: '展开队列+计划+审批', items: [queueExpanded, plan, approval], expectedDividers: 2 },
      { name: '展开Ask独占', items: [plan, queueExpanded, approval, askExpanded], expectedDividers: 0 },
    ] as const;

    for (const scenario of scenarios) {
      const html = renderToStaticMarkup(
        <ComposerBar
          mode="chat"
          draftKey={`single-rim:${scenario.name}`}
          showContextStrip={false}
          dockedRim={scenario.items}
        />,
      );
      expect(html.match(/rounded-t-xl border border-b-0/g)?.length, scenario.name).toBe(1);
      expect(html.match(/<hr[^>]*data-slot="docked-rim-divider"/g)?.length ?? 0, scenario.name).toBe(
        scenario.expectedDividers,
      );
      if (scenario.expectedDividers > 0) {
        // 多段模式下分段容器带 shrink-0 且外层为块级限高滚动区，防止按钮被 Flexbox 压扁裁切，且不挂载无名 role="region"
        expect(html, scenario.name).toContain('shrink-0 overflow-hidden');
        expect(html, scenario.name).toContain('overflow-y-auto overscroll-contain');
        expect(html, scenario.name).not.toMatch(/role="region"[^>]*data-slot="composer-unified-rim"/);
      }
    }
  });
});
