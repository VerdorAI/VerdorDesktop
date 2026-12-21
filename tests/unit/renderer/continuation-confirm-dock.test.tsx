import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped = {
    ...actual,
    useImperativeHandle: ((ref: React.Ref<unknown> | undefined, init: () => unknown) => {
      if (ref && typeof ref === 'object' && 'current' in ref) {
        (ref as { current: unknown }).current = init();
      }
    }) as typeof actual.useImperativeHandle,
  };
  return { ...wrapped, default: wrapped };
});
import {
  ComposerBar,
  ContinuationConfirmDock,
  DOCKED_RIM_PRIORITY,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
  type ContinuationConfirmDockHandle,
  type ContinuationConfirmDockProps,
} from '@/features/composer/index';

function visit(node: React.ReactNode, inspect: (props: Record<string, any>) => void) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Record<string, any>>(child)) return;
    inspect(child.props);
    visit(child.props.children, inspect);
  });
}

function collectSlots(node: React.ReactNode): Map<string, Record<string, any>[]> {
  const slots = new Map<string, Record<string, any>[]>();
  visit(node, (props) => {
    const key = props['data-slot'];
    if (typeof key === 'string') {
      slots.set(key, [...(slots.get(key) ?? []), props]);
    }
  });
  return slots;
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function makeBaseProps(
  overrides: Partial<ContinuationConfirmDockProps> = {},
): ContinuationConfirmDockProps {
  return {
    instanceKey: 'preview-1',
    reason: 'cross_provider',
    sourceChannelLabel: 'Codex',
    sourceModelLabel: 'GPT-5',
    targetChannelLabel: 'Pi',
    targetModelLabel: 'Claude Sonnet',
    targetRecipient: {
      displayLabel: 'Anthropic · 工作账号',
      providerLabel: 'Anthropic',
      accountAlias: '工作账号',
    },
    includedTurnCount: 12,
    targetBudget: {
      known: true,
      contextWindowTokens: 200000,
      availableInputTokens: 160000,
      estimatedFullTokens: 4200,
      estimatedDraftTokens: 80,
      fitsFullTranscript: true,
      overflowTokens: 0,
    },
    fullTranscriptAvailable: true,
    summaryAvailable: true,
    summaryRecipient: {
      displayLabel: '本地摘要模型',
    },
    exclusions: {
      hiddenThinkingCount: 3,
      rolledBackMessageCount: 1,
      omittedAttachmentCount: 2,
      redactedSecretCount: 1,
    },
    historyAttachments: [
      {
        attachmentKey: 'att-ok',
        turnNumber: 2,
        name: 'arch.png',
        mimeType: 'image/png',
        sizeBytes: 24576,
        availableLocally: true,
        supportedByTarget: true,
      },
      {
        attachmentKey: 'att-missing',
        turnNumber: 4,
        name: 'deleted.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 102400,
        availableLocally: false,
        supportedByTarget: true,
        unavailableReason: '本机文件不存在',
      },
      {
        attachmentKey: 'att-unsupported',
        turnNumber: 5,
        name: 'video.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 512000,
        availableLocally: true,
        supportedByTarget: false,
      },
    ],
    previewRecords: [
      {
        turnNumber: 1,
        messageId: 'm-1',
        role: 'user',
        authorLabel: '用户',
        purifiedText: '先验证模型选择器目录切换。',
      },
      {
        turnNumber: 1,
        messageId: 'm-2',
        role: 'assistant',
        authorLabel: 'Codex',
        purifiedText: '已整理两组目录对照方案。',
        interrupted: true,
      },
    ],
    draftText: '按刚才的方案补测试。',
    onCancel: vi.fn(),
    onCommitFull: vi.fn(),
    onCommitSummary: vi.fn(),
    onGenerateSummary: vi.fn(),
    ...overrides,
  };
}

function renderDockInner(
  props: ContinuationConfirmDockProps,
  ref: React.Ref<ContinuationConfirmDockHandle> = null,
) {
  const DockRender = (ContinuationConfirmDock as unknown as {
    render: (
      p: ContinuationConfirmDockProps,
      r: React.Ref<ContinuationConfirmDockHandle>,
    ) => React.ReactNode;
  }).render;
  return DockRender(props, ref);
}

describe('ContinuationConfirmDock 极简单开关高权重 Rim 契约', () => {
  it('默认仅渲染单行 Rim 且「总结」开关关闭（默认直接发送），不含旧双单选大卡片', () => {
    const html = renderToStaticMarkup(<ContinuationConfirmDock {...makeBaseProps()} bare />);
    expect(html).toContain('data-slot="continuation-confirm-dock"');
    expect(html).toContain('data-selected-mode="full"');
    expect(html).toContain('data-slot="continuation-rim-row"');
    expect(html).toContain('data-slot="continuation-summary-switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('切换至');
    expect(html).toContain('Pi · Claude Sonnet');
    expect(html).not.toContain('data-slot="continuation-mode-fieldset"');
    expect(html).not.toContain('data-slot="docked-rim-body"');
  });

  it('开关关闭时 submitFromComposer 直接发送全文；打开开关后 submitFromComposer 触发生成摘要', () => {
    const onCommitFull = vi.fn();
    const onGenerateSummary = vi.fn();
    const handleRef = React.createRef<ContinuationConfirmDockHandle>();

    let step = 0;
    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({ onCommitFull, onGenerateSummary }),
        handleRef,
      );
      const slots = collectSlots(tree);
      if (step === 0) {
        // 默认开关关闭：输入舱回车/发送直接走全文接续
        expect(slots.get('continuation-summary-switch')![0]!['aria-checked']).toBe(false);
        expect(handleRef.current?.submitFromComposer()).toBe(true);
        // 打开「总结」开关
        slots.get('continuation-summary-switch')![0]!.onClick();
      } else if (step === 1) {
        expect(slots.get('continuation-summary-switch')![0]!['aria-checked']).toBe(true);
        expect(slots.has('continuation-primary-btn')).toBe(true);
        expect(extractText(slots.get('continuation-primary-btn')![0]!.children)).toContain(
          '生成摘要',
        );
        // 打开开关后从输入舱发送自动触发生成摘要
        expect(handleRef.current?.submitFromComposer()).toBe(true);
      }
      step += 1;
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(onCommitFull).toHaveBeenCalledWith({ selectedHistoryAttachmentKeys: [] });
    expect(onGenerateSummary).toHaveBeenCalledTimes(1);
  });

  it('全文超预算时自动开启总结开关并展示紧凑超限说明；未配摘要模型时提供前往设置入口', () => {
    const onOpenSettings = vi.fn();
    const overflowHtml = renderToStaticMarkup(
      <ContinuationConfirmDock
        {...makeBaseProps({
          targetBudget: {
            known: true,
            contextWindowTokens: 32000,
            availableInputTokens: 24000,
            estimatedFullTokens: 30500,
            estimatedDraftTokens: 500,
            fitsFullTranscript: false,
            overflowTokens: 7000,
          },
          summaryAvailable: true,
        })}
      />,
    );
    expect(overflowHtml).toContain('data-selected-mode="summary"');
    expect(overflowHtml).toContain('约超出 7,000 词元');

    function UnconfiguredProbe() {
      const tree = renderDockInner(
        makeBaseProps({
          summaryAvailable: false,
          summaryBlockedReason: '尚未设置摘要模型',
          onOpenSettings,
        }),
      );
      const slots = collectSlots(tree);
      expect(slots.get('continuation-summary-switch')![0]!.disabled).toBe(true);
      const settingsBtn = slots.get('continuation-open-settings-btn')![0]!;
      settingsBtn.onClick();
      return null;
    }
    renderToStaticMarkup(<UnconfiguredProbe />);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('支持按需展开预览、勾选可用历史附件并随直接发送一并提交', () => {
    const onCommitFull = vi.fn();
    const onLoadPreview = vi.fn();
    const handleRef = React.createRef<ContinuationConfirmDockHandle>();
    let step = 0;

    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          onCommitFull,
          onLoadPreview,
          previewHasMore: true,
        }),
        handleRef,
      );
      const slots = collectSlots(tree);
      if (step === 0) {
        slots.get('continuation-preview-toggle')![0]!.onClick();
      } else if (step === 1) {
        expect(slots.has('continuation-preview-panel')).toBe(true);
        expect(slots.has('continuation-preview-interrupted')).toBe(true);
        expect(extractText(slots.get('continuation-exclusion-summary')![0]!.children)).toContain(
          '已排除 3 段隐藏思考',
        );
        const attRows = slots.get('continuation-history-attachment-row')!;
        expect(attRows.map((row) => row['data-selectable'])).toEqual(['true', 'false', 'false']);
        const checkboxes: Record<string, any>[] = [];
        visit(attRows[0]!.children, (p) => {
          if (p.type === 'checkbox') checkboxes.push(p);
        });
        checkboxes[0]!.onChange();
      } else if (step === 2) {
        slots.get('continuation-preview-load-more')![0]!.onClick();
        expect(handleRef.current?.submitFromComposer()).toBe(true);
      }
      step += 1;
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(onLoadPreview).toHaveBeenCalledTimes(1);
    expect(onCommitFull).toHaveBeenCalledWith({
      selectedHistoryAttachmentKeys: ['att-ok'],
    });
  });

  it('摘要路径支持流式进度、原位编辑、手改后重新生成二次确认与提交摘要', () => {
    const generatingHtml = renderToStaticMarkup(
      <ContinuationConfirmDock
        {...makeBaseProps({
          phase: 'generating_summary',
          summaryProgress: { completedChunks: 1, totalChunks: 3 },
        })}
      />,
    );
    expect(generatingHtml).toContain('正在总结第 2/3 批…');

    const onGenerateSummary = vi.fn();
    const onCommitSummary = vi.fn();
    let step = 0;

    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          phase: 'review_summary',
          generatedSummaryText: '原始自动生成摘要',
          onGenerateSummary,
          onCommitSummary,
        }),
      );
      const slots = collectSlots(tree);
      const editor = slots.get('continuation-summary-editor')![0]!;
      expect(editor.className).toContain('select-text');

      if (step === 0) {
        slots.get('continuation-regenerate-btn')![0]!.onClick();
        editor.onChange({ target: { value: '用户手改后的精准摘要' } });
      } else if (step === 1) {
        slots.get('continuation-regenerate-btn')![0]!.onClick();
      } else if (step === 2) {
        expect(slots.has('continuation-regenerate-confirm')).toBe(true);
        slots.get('continuation-regenerate-cancel-btn')![0]!.onClick();
      } else if (step === 3) {
        expect(slots.has('continuation-regenerate-confirm')).toBe(false);
        slots.get('continuation-primary-btn')![0]!.onClick();
      }
      step += 1;
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(onGenerateSummary).toHaveBeenCalledTimes(1);
    expect(onCommitSummary).toHaveBeenCalledWith({
      summaryText: '用户手改后的精准摘要',
      selectedHistoryAttachmentKeys: [],
    });
  });

  it('waiting_idle 等待态温和提示且绝不渲染红色错误条，核对态展示规范核对卡', () => {
    const waitingHtml = renderToStaticMarkup(
      <ContinuationConfirmDock
        {...makeBaseProps({
          phase: 'waiting_idle',
          errorText: null,
        })}
      />,
    );
    expect(waitingHtml).toContain('等待当前回复完成后生效');
    expect(waitingHtml).not.toContain('data-slot="continuation-error-banner"');
    expect(waitingHtml).not.toContain('data-slot="docked-rim-body"');

    const onViewTargetHistory = vi.fn();
    const onAbandonReconcile = vi.fn();
    let step = 0;
    function ReconcileProbe() {
      const tree = renderDockInner(
        makeBaseProps({
          phase: 'reconcile_required',
          onViewTargetHistory,
          onAbandonReconcile,
        }),
      );
      const slots = collectSlots(tree);
      const card = slots.get('continuation-reconcile-card')![0]!;
      const cardText = extractText(card.children);
      expect(cardText).toContain('正在确认 Pi 是否已收到消息，暂勿重复发送');
      expect(cardText).toContain('目标可能已收到本次消息，重复发送可能产生额外消耗。');
      if (step === 0) {
        slots.get('continuation-reconcile-view-btn')![0]!.onClick();
        slots.get('continuation-reconcile-abandon-btn')![0]!.onClick();
      }
      step += 1;
      return null;
    }
    renderToStaticMarkup(<ReconcileProbe />);
    expect(onViewTargetHistory).toHaveBeenCalledTimes(1);
    expect(onAbandonReconcile).toHaveBeenCalledTimes(1);
  });

  it('Esc 逐层退出（预览折叠 → 关闭切换）且在 IME 组合态忽略快捷键', () => {
    const onCancel = vi.fn();
    const onRestoreComposerFocus = vi.fn();
    let step = 0;

    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          onCancel,
          onRestoreComposerFocus,
        }),
      );
      const slots = collectSlots(tree);
      const dock = slots.get('continuation-confirm-dock')![0]!;
      if (step === 0) {
        slots.get('continuation-preview-toggle')![0]!.onClick();
      } else if (step === 1) {
        expect(slots.has('continuation-preview-panel')).toBe(true);
        dock.onKeyDown({
          key: 'Escape',
          keyCode: 229,
          nativeEvent: { isComposing: true },
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
        dock.onKeyDown({
          key: 'Escape',
          keyCode: 27,
          nativeEvent: { isComposing: false },
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
      } else if (step === 2) {
        expect(slots.has('continuation-preview-panel')).toBe(false);
        expect(onCancel).not.toHaveBeenCalled();
        dock.onKeyDown({
          key: 'Escape',
          keyCode: 27,
          nativeEvent: { isComposing: false },
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
      }
      step += 1;
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onRestoreComposerFocus).toHaveBeenCalledTimes(1);
  });

  it('ComposerBar 直接复用既有 ComposerDockedRim 单一悬浮托盘（priority=45），不与队列/审批叠加', () => {
    const onSubmitDraft = vi.fn();
    const onCancel = vi.fn();
    const onDraftMarkupChange = vi.fn();

    const queueRim: ComposerDockedRimConfig = {
      key: 'queued-messages:sess-1',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      dataSlot: 'queued-messages-rim-dock',
      content: <div>已受理，等待发送 1 条</div>,
    };
    const approvalRim: ComposerDockedRimConfig = {
      key: 'approval:sess-1',
      priority: DOCKED_RIM_PRIORITY.APPROVAL,
      presentation: 'docked',
      dataSlot: 'approval-rim-dock',
      content: <div>待审批</div>,
    };
    const continuationRim: ComposerDockedRimConfig = {
      key: 'continuation-rim',
      priority: DOCKED_RIM_PRIORITY.CONTINUATION,
      presentation: 'floating-glass',
      dataSlot: 'continuation-rim-dock',
      content: <div>切换渠道</div>,
    };
    const askExpandedRim: ComposerDockedRimConfig = {
      key: 'ask-turn:q-1',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass',
      dataSlot: 'ask-question-rim-dock',
      collapsed: false,
      collapsedContent: <div>已收起问答</div>,
      content: <div>展开问答</div>,
    };

    // 1. 接续托盘激活时直接独占复用既有单一 Rim，队列与低优先级常驻托盘均不叠加
    const layers = resolveDockedRimLayers([queueRim, approvalRim, continuationRim]);
    expect(layers.floatingItem?.key).toBe('continuation-rim');
    expect(layers.dockedItems).toEqual([]);
    expect(layers.stackOverlay).toBeNull();

    // 2. 阻塞型展开 Ask（priority=50）仍高于接续托盘（priority=45），同样保持单一 Rim 不叠加
    const withExpandedAsk = resolveDockedRimLayers([queueRim, continuationRim, askExpandedRim]);
    expect(withExpandedAsk.floatingItem?.key).toBe('ask-turn:q-1');
    expect(withExpandedAsk.dockedItems).toEqual([]);
    expect(withExpandedAsk.stackOverlay).toBeNull();

    // 3. Ask 已收起时，展开态接续托盘接管单一 Rim
    const withCollapsedAsk = resolveDockedRimLayers([
      queueRim,
      continuationRim,
      { ...askExpandedRim, collapsed: true },
    ]);
    expect(withCollapsedAsk.floatingItem?.key).toBe('continuation-rim');
    expect(withCollapsedAsk.dockedItems).toEqual([]);
    expect(withCollapsedAsk.stackOverlay).toBeNull();

    // 4. 真实渲染 ComposerBar 时仅复用既有单一 Rim，且不将队列叠加在上方
    const html = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        sessionId="sess-intercept"
        draftMarkup="保留的草稿正文"
        onDraftMarkupChange={onDraftMarkupChange}
        onSubmitDraft={onSubmitDraft}
        dockedRim={[queueRim, approvalRim]}
        continuationEnabled
        continuationDockProps={{
          instanceKey: 'intercept-1',
          sourceChannelLabel: 'Codex',
          sourceModelLabel: 'GPT-5',
          targetChannelLabel: 'Pi',
          targetModelLabel: 'Claude Sonnet',
          includedTurnCount: 3,
          onCancel,
        }}
      />,
    );

    expect(html).toContain('data-slot="continuation-rim-dock"');
    expect(html).toContain('data-slot="continuation-confirm-dock"');
    expect(html).toContain('data-rim-surface="glass"');
    expect(html).toContain(`data-rim-priority="${DOCKED_RIM_PRIORITY.CONTINUATION}"`);
    expect(html).not.toContain('data-ask-floating="true"');
    expect(html).not.toContain('data-slot="queued-messages-rim-dock"');
    expect(html).not.toContain('data-slot="approval-rim-dock"');
    expect(html).not.toContain('data-slot="composer-top-dock-slot"');
    expect(html).toContain('data-continuation-intercept="true"');
    expect(onSubmitDraft).not.toHaveBeenCalled();
    expect(onDraftMarkupChange).not.toHaveBeenCalled();
  });
});
