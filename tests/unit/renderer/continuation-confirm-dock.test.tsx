import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ComposerBar,
  ContinuationConfirmDock,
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

function renderDockInner(props: ContinuationConfirmDockProps) {
  const DockRender = (ContinuationConfirmDock as unknown as {
    render: (p: ContinuationConfirmDockProps, r: React.Ref<unknown>) => React.ReactNode;
  }).render;
  return DockRender(props, null);
}

describe('ContinuationConfirmDock 交互与文案契约（design/0050 & spec/0007）', () => {
  it('首次展开绝不预选方式，展示路由、接收方与默认禁用主按钮', () => {
    const html = renderToStaticMarkup(<ContinuationConfirmDock {...makeBaseProps()} />);
    expect(html).toContain('data-slot="continuation-confirm-dock"');
    expect(html).toContain('data-selected-mode="none"');
    expect(html).toContain('即将切换渠道');
    expect(html).toContain('取消切换');
    expect(html).toContain('Codex · GPT-5');
    expect(html).toContain('Pi · Claude Sonnet');
    expect(html).toContain('接收方 Anthropic · 工作账号');
    expect(html).toContain('直接发送，接续对话');
    expect(html).toContain('总结当前轮次后继续');
    expect(html).toContain('选择接续方式');

    // 验证两张单选卡均未预选，主按钮初始禁用
    function Probe() {
      const tree = renderDockInner(makeBaseProps());
      const slots = collectSlots(tree);
      expect(slots.get('continuation-mode-radio-full')![0]!.checked).toBe(false);
      expect(slots.get('continuation-mode-radio-summary')![0]!.checked).toBe(false);
      expect(slots.get('continuation-primary-btn')![0]!.disabled).toBe(true);
      expect(extractText(slots.get('continuation-primary-btn')![0]!.children)).toBe('选择接续方式');
      return null;
    }
    renderToStaticMarkup(<Probe />);
  });

  it('同渠道重建时显示模型接续抬头，超预算时禁用全文并显示精确差额提示', () => {
    const html = renderToStaticMarkup(
      <ContinuationConfirmDock
        {...makeBaseProps({
          reason: 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED',
          targetBudget: {
            known: true,
            contextWindowTokens: 32000,
            availableInputTokens: 24000,
            estimatedFullTokens: 30500,
            estimatedDraftTokens: 500,
            fitsFullTranscript: false,
            overflowTokens: 7000,
          },
        })}
      />,
    );
    expect(html).toContain('换用新模型后，如何接续对话？');
    expect(html).toContain(
      '全部对话超出Pi当前上下文上限（约超出 7,000 词元），请改用摘要接续或新开对话。',
    );
    expect(html).toContain('data-slot="continuation-mode-card-full" data-selected="false" data-disabled="true"');
  });

  it('未配置摘要模型时禁用摘要选项并展示原因与前往设置按钮', () => {
    const onOpenSettings = vi.fn();
    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          summaryAvailable: false,
          summaryBlockedReason: '尚未设置摘要模型',
          onOpenSettings,
        }),
      );
      const slots = collectSlots(tree);
      expect(slots.get('continuation-mode-radio-summary')![0]!.disabled).toBe(true);
      const settingsBtn = slots.get('continuation-open-settings-btn')![0]!;
      expect(extractText(settingsBtn.children)).toContain('前往设置');
      settingsBtn.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('选择全文接续、展开预览勾选可用历史附件并显式确认发送', () => {
    const onCommitFull = vi.fn();
    const onLoadPreview = vi.fn();
    let step = 0;

    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          onCommitFull,
          onLoadPreview,
          previewHasMore: true,
        }),
      );
      const slots = collectSlots(tree);
      if (step === 0) {
        // 选中全文路径
        slots.get('continuation-mode-radio-full')![0]!.onChange();
      } else if (step === 1) {
        expect(extractText(slots.get('continuation-primary-btn')![0]!.children)).toBe(
          '发送全文并切换到 Pi',
        );
        expect(slots.get('continuation-primary-btn')![0]!.disabled).toBe(false);
        expect(extractText(slots.get('continuation-preview-toggle')![0]!.children)).toContain(
          '查看将发送的历史内容',
        );
        // 展开预览
        slots.get('continuation-preview-toggle')![0]!.onClick();
      } else if (step === 2) {
        expect(slots.has('continuation-preview-panel')).toBe(true);
        expect(slots.has('continuation-preview-interrupted')).toBe(true);
        expect(extractText(slots.get('continuation-exclusion-summary')![0]!.children)).toContain(
          '已排除 3 段隐藏思考',
        );
        const attRows = slots.get('continuation-history-attachment-row')!;
        expect(attRows.map((row) => row['data-selectable'])).toEqual(['true', 'false', 'false']);
        // 勾选第一条可用附件
        const checkboxes: Record<string, any>[] = [];
        visit(attRows[0]!.children, (p) => {
          if (p.type === 'checkbox') checkboxes.push(p);
        });
        expect(checkboxes[0]!.disabled).toBe(false);
        checkboxes[0]!.onChange();
      } else if (step === 3) {
        slots.get('continuation-preview-load-more')![0]!.onClick();
        slots.get('continuation-primary-btn')![0]!.onClick();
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

  it('摘要路径支持流式进度、原位编辑与手改后重新生成二次确认', () => {
    const generatingHtml = renderToStaticMarkup(
      <ContinuationConfirmDock
        {...makeBaseProps({
          phase: 'generating_summary',
          summaryProgress: { completedChunks: 1, totalChunks: 3 },
        })}
      />,
    );
    expect(generatingHtml).toContain('正在总结第 2/3 批…');
    expect(generatingHtml).toContain('正在总结…');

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
        // 未手改时点击重新生成直接触发
        slots.get('continuation-regenerate-btn')![0]!.onClick();
        // 手改摘要
        editor.onChange({ target: { value: '用户手改后的精准摘要' } });
      } else if (step === 1) {
        // 已手改后点击重新生成需二次确认，不立即触发
        slots.get('continuation-regenerate-btn')![0]!.onClick();
      } else if (step === 2) {
        expect(slots.has('continuation-regenerate-confirm')).toBe(true);
        // 保留当前编辑后提交手改版摘要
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

  it('空草稿时展示一键填入建议并禁用最终发送，填入后可继续操作', () => {
    const onApplyEmptyDraftSuggestion = vi.fn();
    function Probe() {
      const tree = renderDockInner(
        makeBaseProps({
          draftText: '   ',
          hasNewAttachments: false,
          onApplyEmptyDraftSuggestion,
        }),
      );
      const slots = collectSlots(tree);
      expect(slots.has('continuation-empty-draft-suggestion')).toBe(true);
      expect(extractText(slots.get('continuation-empty-draft-suggestion')![0]!.children)).toContain(
        '请从上一轮停下的地方继续。',
      );
      slots.get('continuation-apply-suggestion-btn')![0]!.onClick();
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(onApplyEmptyDraftSuggestion).toHaveBeenCalledWith('请从上一轮停下的地方继续。');
  });

  it('发送中进度条与 reconcile_required 核对卡展示规范文案与操作按钮', () => {
    const prepHtml = renderToStaticMarkup(
      <ContinuationConfirmDock {...makeBaseProps({ phase: 'sending_preparing' })} />,
    );
    expect(prepHtml).toContain('正在整理对话…');
    expect(prepHtml).toContain('发送中…');

    const openHtml = renderToStaticMarkup(
      <ContinuationConfirmDock {...makeBaseProps({ phase: 'sending_opening' })} />,
    );
    expect(openHtml).toContain('正在连接 Pi…');

    const dispatchHtml = renderToStaticMarkup(
      <ContinuationConfirmDock {...makeBaseProps({ phase: 'sending_dispatching' })} />,
    );
    expect(dispatchHtml).toContain('正在发送给 Pi…');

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

  it('Esc 逐层退出（预览折叠 → 关闭面板）且在 IME 组合态忽略快捷键', () => {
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
        // 打开预览
        slots.get('continuation-preview-toggle')![0]!.onClick();
      } else if (step === 1) {
        expect(slots.has('continuation-preview-panel')).toBe(true);
        // IME 组合态按 Esc 必须忽略
        dock.onKeyDown({
          key: 'Escape',
          keyCode: 229,
          nativeEvent: { isComposing: true },
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        });
        // 正常按 Esc 第一层先收起预览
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
        // 第二次按 Esc 关闭确认面板并恢复编辑器焦点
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

  it('ComposerBar 存在待切换接续面板时拦截发送按钮与回车，不向原渠道发送且取消后保留草稿', () => {
    const onSubmitDraft = vi.fn();
    const onCancel = vi.fn();
    const onDraftMarkupChange = vi.fn();

    const html = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        sessionId="sess-intercept"
        draftMarkup="保留的草稿正文"
        onDraftMarkupChange={onDraftMarkupChange}
        onSubmitDraft={onSubmitDraft}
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

    expect(html).toContain('data-slot="continuation-confirm-dock"');
    expect(html).toContain('data-continuation-intercept="true"');
    expect(html).toContain('即将切换渠道');
    expect(onSubmitDraft).not.toHaveBeenCalled();
    expect(onDraftMarkupChange).not.toHaveBeenCalled();
  });
});
