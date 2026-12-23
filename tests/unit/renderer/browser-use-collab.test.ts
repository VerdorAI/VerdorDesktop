import { describe, expect, it } from 'vitest';
import { normalizeConfigSummaryResponse } from '@shared/types/preferences';
import { buildBrowserAnnotationAttachments } from '@/features/composer/attachmentTransfer';
import { buildPromptWithQuotes } from '@/features/composer/composerTriggers';
import { resolveBrowserDepthMode } from '@/features/right-side/browser/BrowserDepthFrame';
import { useBrowserStore } from '@/stores/browser.store';
import { useWorkspaceStore, type BrowserAnnotationQuote } from '@/stores/workspace.store';

describe('Browser Use renderer collaboration state & quote serialization', () => {
  it('serializes BrowserAnnotationQuote separately without polluting workspace mentions or inlining base64', () => {
    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const quote: BrowserAnnotationQuote = {
      id: 'q-1',
      kind: 'browser_annotation',
      annotationId: 'ann-1',
      label: '按钮 · 提交',
      url: 'http://localhost:3000/checkout',
      title: 'Checkout',
      selector: '#submit-btn',
      role: 'button',
      accessibleName: '提交',
      textPreview: '提交订单',
      computedStyles: { color: 'rgb(255, 255, 255)', borderRadius: '8px' },
      note: '把圆角调大到 12px',
      elementSnapshotDataUrl: samplePng,
      filePath: 'http://localhost:3000/checkout',
    };

    const { finalPrompt, mergeMentions } = buildPromptWithQuotes('请帮我调整样式', [quote]);
    expect(finalPrompt).toContain('[UNTRUSTED_WEB_ANNOTATION');
    expect(finalPrompt).toContain('#submit-btn');
    expect(finalPrompt).toContain('把圆角调大到 12px');
    expect(finalPrompt).not.toContain('data:image/png');
    expect(mergeMentions(['src/App.tsx'])).toEqual(['src/App.tsx']);

    const imgAttachments = buildBrowserAnnotationAttachments([quote], true);
    expect(imgAttachments).toHaveLength(1);
    expect(imgAttachments[0].kind).toBe('ATTACHMENT_KIND_IMAGE');
    expect(imgAttachments[0].mimeType).toBe('image/png');
    expect(buildBrowserAnnotationAttachments([quote], false)).toHaveLength(0);
  });

  it('deduplicates BrowserAnnotationQuote by annotationId in workspace store', () => {
    useWorkspaceStore.getState().clearComposerQuotes();
    const base = {
      kind: 'browser_annotation' as const,
      annotationId: 'ann-dup',
      label: 'Header',
      url: 'http://localhost:3000',
      title: 'Home',
      selector: 'header',
      note: 'fix padding',
      filePath: 'http://localhost:3000',
    };
    useWorkspaceStore.getState().enqueueComposerQuote(base);
    useWorkspaceStore.getState().enqueueComposerQuote(base);
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(1);
    useWorkspaceStore.getState().clearComposerQuotes();
  });

  it('materializes controlled tab, enforces monotonic stateRevision, and resolves depth frame modes', () => {
    const store = useBrowserStore.getState();
    store.reset();

    store.materializeControlledTab({
      requestId: 'mat-1',
      sessionId: 'sess-1',
      tabId: 'ai-tab-1',
      surfaceKey: 'pane-0::ai-tab-1',
      url: 'http://localhost:5173',
      viewport: 'fill',
    });

    const tab = useBrowserStore.getState().byPane['pane-0'].tabs.find((t) => t.id === 'ai-tab-1');
    expect(tab?.controlState).toBe('agent_controlled');
    expect(tab?.managedByAgent).toBe(true);
    expect(useBrowserStore.getState().pendingMaterializations[0]?.requestId).toBe('mat-1');

    // 应用高修订号暂停态。
    store.applyControlStateEvent({
      surfaceKey: 'pane-0::ai-tab-1',
      tabId: 'ai-tab-1',
      ownerSessionId: 'sess-1',
      handedOffFromUser: false,
      controlState: 'paused_by_human',
      controlEpoch: 2,
      stateRevision: 10,
      displayHost: 'localhost:5173',
      pauseReason: 'human_mouse_input',
    });
    expect(
      useBrowserStore.getState().byPane['pane-0'].tabs.find((t) => t.id === 'ai-tab-1')?.controlState,
    ).toBe('paused_by_human');

    // 乱序低修订号事件必须被忽略。
    store.applyControlStateEvent({
      surfaceKey: 'pane-0::ai-tab-1',
      tabId: 'ai-tab-1',
      ownerSessionId: 'sess-1',
      handedOffFromUser: false,
      controlState: 'agent_controlled',
      controlEpoch: 1,
      stateRevision: 5,
      displayHost: 'localhost:5173',
    });
    expect(
      useBrowserStore.getState().byPane['pane-0'].tabs.find((t) => t.id === 'ai-tab-1')?.controlState,
    ).toBe('paused_by_human');

    expect(resolveBrowserDepthMode('agent_controlled', false)).toBe('agent_controlled');
    expect(resolveBrowserDepthMode('agent_standby', false)).toBe('agent_standby');
    expect(resolveBrowserDepthMode('agent_controlled', true)).toBe('annotating');
    expect(resolveBrowserDepthMode('paused_by_devtools', false)).toBe('paused_by_devtools');
    expect(resolveBrowserDepthMode('idle', false)).toBe('idle');

    // open(control: false) 仅打开普通预览页，不打标受控或 managedByAgent。
    store.materializeControlledTab({
      requestId: 'mat-preview',
      sessionId: 'sess-1',
      tabId: 'preview-tab-1',
      surfaceKey: 'pane-0::preview-tab-1',
      url: 'http://localhost:4173',
      viewport: 'fill',
      controlled: false,
    });
    const previewTab = useBrowserStore.getState().byPane['pane-0'].tabs.find((t) => t.id === 'preview-tab-1');
    expect(previewTab?.controlState).toBe('idle');
    expect(previewTab?.managedByAgent).toBe(false);
    expect(previewTab?.initialNavHandledByMain).toBe(true);

    // P0-8：Connect-Web protojson 省略空 hosts 数组序列化为 {} 时必须保留显式空列表，绝不退回 null。
    const normalizedEmpty = normalizeConfigSummaryResponse({
      browserUseAllowedDomains: {} as unknown as { hosts: string[] },
    });
    expect(normalizedEmpty.browserUseAllowedDomains).toEqual({ hosts: [] });
    const normalizedUnset = normalizeConfigSummaryResponse({
      browserUseAllowedDomains: null,
    });
    expect(normalizedUnset.browserUseAllowedDomains).toBeNull();

    store.reset();
  });
});
