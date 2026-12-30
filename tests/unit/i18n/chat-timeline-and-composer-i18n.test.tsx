import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import {
  deriveLiveActivitySnapshot,
  getActivityVerbLabel,
  tChat,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { BootstrapTimeline } from '@/features/chat-timeline/BootstrapTimeline';
import { ContinuationMarkerRow } from '@/features/chat-timeline/ContinuationMarkerRow';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { TurnFooterActions } from '@/features/chat-timeline/MessageTurnParts';
import { SubSessionManagedBar } from '@/features/chat-timeline/SubSessionManagedBar';
import { SubSessionTakeoverDock } from '@/features/chat-timeline/SubSessionTakeoverDock';
import { TimelineErrorCard } from '@/features/chat-timeline/TimelineErrorCard';
import { BrowserUseRimContent } from '@/features/composer/BrowserUseRimContent';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { ComputerUseRimContent } from '@/features/composer/ComputerUseRimContent';
import { ContinuationConfirmDock } from '@/features/composer/ContinuationConfirmDock';
import { HashMentionPopover } from '@/features/composer/HashMentionPopover';
import { InlineRichEditor } from '@/features/composer/InlineRichEditor';
import { MentionPopover } from '@/features/composer/MentionPopover';
import { PermissionModePopover } from '@/features/composer/PermissionModePopover';
import { ProviderPickerContent } from '@/features/composer/ProviderSelectorPopover';
import { SessionContextStrip } from '@/features/composer/SessionContextStrip';
import { SlashCommandPopover } from '@/features/composer/SlashCommandPopover';
import {
  buildBambooConfigOptionsFromSummary,
  buildProviderCatalog,
} from '@/features/composer/providerCatalog';
import {
  changeRendererLanguage,
  getActiveRendererLocale,
  rendererI18n,
  setTestSystemLocaleOverride,
} from '@/i18n';
import { formatNumberIntl, formatRelativeTimeIntl } from '@/lib/formatIntl';

function flattenJson(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenJson(v as Record<string, unknown>, key));
    } else {
      out[key] = v;
    }
  }
  return out;
}

function extractPlaceholders(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
}

function renderWithI18n(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nextProvider, { i18n: rendererI18n }, node));
}

afterEach(async () => {
  setTestSystemLocaleOverride('zh-CN');
  await changeRendererLanguage('zh-CN', 'zh-CN');
});

describe('Stage 4C · 对话时间线与输入舱双语抽离、键对称性与 formatIntl', () => {
  it('chat.json 与 composer.json 在 zh-CN / en-US 下键集合、非空值与 {{param}} 占位符 100% 对称', () => {
    const localesRoot = path.resolve(process.cwd(), 'src/shared/i18n/locales');
    for (const ns of ['chat', 'composer'] as const) {
      const zh = flattenJson(
        JSON.parse(fs.readFileSync(path.join(localesRoot, 'zh-CN', `${ns}.json`), 'utf8')),
      );
      const en = flattenJson(
        JSON.parse(fs.readFileSync(path.join(localesRoot, 'en-US', `${ns}.json`), 'utf8')),
      );
      const zhKeys = Object.keys(zh).sort();
      const enKeys = Object.keys(en).sort();

      expect(enKeys, `${ns}.json key sets must match`).toEqual(zhKeys);
      expect(zhKeys.length).toBeGreaterThan(100);

      for (const key of zhKeys) {
        const zhVal = zh[key];
        const enVal = en[key];
        expect(typeof zhVal === 'string' && zhVal.trim().length > 0, `${ns} zh ${key}`).toBe(true);
        expect(typeof enVal === 'string' && enVal.trim().length > 0, `${ns} en ${key}`).toBe(true);
        expect(extractPlaceholders(String(enVal)), `${ns} params at ${key}`).toEqual(
          extractPlaceholders(String(zhVal)),
        );
      }
    }
  });

  it('热切 en-US 后对话时间线（审批/回退/错误/冷启动/跨渠道标记/协作托管/心跳/相对时间）均切换为地道英文', async () => {
    await changeRendererLanguage('en-US', 'en-US');
    expect(getActiveRendererLocale()).toBe('en-US');

    expect(getActivityVerbLabel('read')).toEqual({ active: 'Reading', done: 'Read' });
    expect(getActivityVerbLabel('exec')).toEqual({ active: 'Running', done: 'Ran' });
    expect(tChat('recap.title')).toBe('Recap');
    expect(tChat('recap.nextActionsAria')).toBe('Suggested next steps');

    const nowMs = Date.UTC(2026, 4, 1, 12, 0, 0);
    const relEn = formatRelativeTimeIntl(nowMs - 5 * 60 * 1000, { locale: 'en-US', nowMs });
    expect(relEn).toContain('5 minutes ago');
    expect(tChat('recap.updatedAt', { time: relEn })).toBe(`Updated ${relEn}`);
    expect(formatRelativeTimeIntl(nowMs - 5 * 60 * 1000, { locale: 'zh-CN', nowMs })).toContain(
      '5分钟前',
    );
    expect(formatNumberIntl(12345, { locale: 'en-US' })).toBe('12,345');

    const turn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      startedUnixMs: nowMs,
      items: [
        { id: 'u-1', kind: 'user', turnId: 'turn-1', text: 'Refactor timeline', timestampUnixMs: nowMs },
        { id: 't-1', kind: 'thinking', turnId: 'turn-1', text: 'Checking components', timestampUnixMs: nowMs },
        {
          id: 'tool-1',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'c-1',
          toolName: 'bash',
          activity: { verb: 'exec', verbLabel: { active: '执行中', done: '已执行' }, target: 'pnpm test' },
          inputJson: '{"command":"pnpm test"}',
          status: 'completed',
          isError: false,
          output: 'ok',
          timestampUnixMs: nowMs,
        },
        { id: 'a-1', kind: 'assistant', turnId: 'turn-1', text: 'All updated.', timestampUnixMs: nowMs },
      ],
    };

    const heartbeat = deriveLiveActivitySnapshot({
      activeTurn: { ...turn, status: 'running' },
      pendingApprovals: [],
      nowMs: nowMs + 2000,
    });
    expect(heartbeat.stageLabel).not.toMatch(/[\u4e00-\u9fff]/);

    const turnHtml = renderWithI18n(
      React.createElement(MessageTurn, {
        turn,
        isLatestTurn: true,
        canFork: true,
        onForkFromTurn: vi.fn(),
        canRollback: true,
        onRollbackToTurn: vi.fn(),
        onOpenCheckpoints: vi.fn(),
      }),
    );
    expect(turnHtml).toContain('Thought');
    expect(turnHtml).toContain('Ran');
    expect(turnHtml).toContain('Fork from here');
    expect(turnHtml).toContain('Roll back');
    expect(turnHtml).not.toContain('已思考');
    expect(turnHtml).not.toContain('从此处分叉');

    const footerHtml = renderWithI18n(
      React.createElement(TurnFooterActions, {
        turn,
        assistantPlainText: 'All updated.',
        canRollbackFiles: true,
        onOpenCheckpoints: vi.fn(),
      }),
    );
    expect(footerHtml).toContain('Copy reply');
    expect(footerHtml).toContain('Checkpoints');
    expect(footerHtml).not.toContain('复制回复');

    const errHtml = renderWithI18n(
      React.createElement(TimelineErrorCard, {
        title: 'This reply was interrupted',
        errorMessage: 'network timeout',
        onRetryDirect: vi.fn(),
        onResync: vi.fn(),
      }),
    );
    expect(errHtml).toContain('Retry now');
    expect(errHtml).toContain('Resync');
    expect(errHtml).not.toContain('直接重试');

    const bootstrapHtml = renderWithI18n(
      React.createElement(BootstrapTimeline, {
        providerName: 'Bamboo',
        isBootstrapping: true,
        steps: [{ id: 's1', phase: 'prepare_workspace', status: 'running', target: 'Verdor', detail: '', durationMs: 0, startedAtMs: nowMs }],
      }),
    );
    expect(bootstrapHtml).toContain('Activating Bamboo environment…');
    expect(bootstrapHtml).not.toContain('正在准备');

    const markerHtml = renderWithI18n(
      React.createElement(ContinuationMarkerRow, {
        marker: {
          operationId: 'op-1', firstTurnId: 'turn-2', markerSeq: '2',
          sourceSegmentId: 'seg-1', targetSegmentId: 'seg-2', reason: 'cross_provider', mode: 'summary',
          sourceProviderId: 'bamboo', sourceHarnessKind: 'HARNESS_KIND_BAMBOO', sourceModelProvider: 'openai', sourceModelId: 'gpt-5',
          targetProviderId: 'codex', targetHarnessKind: 'HARNESS_KIND_CODEX', targetModelProvider: 'openai', targetModelId: 'o3',
          targetRecipientLabel: 'Codex', includedTurnCount: 3, throughTurnId: 'turn-1',
          firstSourceMessageId: 'm-1', lastSourceMessageId: 'm-2',
          includedAttachmentNames: [], omittedAttachmentNames: [],
          confirmedSummaryText: 'Summary text here', createdUnixMs: String(nowMs),
        },
        defaultExpanded: true,
      }),
    );
    expect(markerHtml).toContain('Channel switched · Bamboo → Codex');
    expect(markerHtml).toContain('Confirmed summary sent');
    expect(markerHtml).not.toContain('已切换至');

    const managedHtml = renderWithI18n(
      React.createElement(SubSessionManagedBar, { parentSessionId: 'main-1', isTurnRunning: true, pendingApprovalCount: 2, onReturnToMain: vi.fn(), onTakeover: vi.fn() }),
    );
    expect(managedHtml).toContain('Back to main chat');
    expect(managedHtml).toContain('Automatically driven by main conversation');
    expect(managedHtml).not.toContain('返回主对话');

    const takeoverHtml = renderWithI18n(
      React.createElement(SubSessionTakeoverDock, { parentSessionId: 'main-1', isTurnRunning: false, onRelease: vi.fn() }),
    );
    expect(takeoverHtml).toContain('Temporary takeover active');
    expect(takeoverHtml).toContain('Hand back control');
    expect(takeoverHtml).not.toContain('临时介入');
  });

  it('热切 en-US 后输入舱全域组件（编辑器/工具栏/@/#/斜杠/权限/模型/接续停靠栏/底栏/控制条）均切换为地道英文', async () => {
    await changeRendererLanguage('en-US', 'en-US');
    expect(getActiveRendererLocale()).toBe('en-US');

    const provider = buildProviderCatalog([])[0]!;
    expect(provider.version).toBe('Built-in core');
    expect(provider.summary).toContain('Verdor built-in assistant');

    const editorHtml = renderWithI18n(
      React.createElement(InlineRichEditor, { draftMarkup: '', syncVersion: 0, onDraftMarkupChange: vi.fn(), onSubmit: vi.fn() }),
    );
    expect(editorHtml).toContain('Message input');
    expect(editorHtml).toContain('Continue the conversation');
    expect(editorHtml).not.toContain('继续对话');

    const toolbarHtml = renderWithI18n(
      React.createElement(ComposerToolbar, {
        mode: 'chat',
        isDisconnected: false,
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null, null),
        activeProvider: provider,
        providers: [provider],
        canSwitchProvider: false,
        onSelectProvider: vi.fn(),
        configOptions: [],
        onPickExternalFiles: vi.fn(),
        onTriggerShortcut: vi.fn(),
        interrupting: false,
        onInterrupt: vi.fn(),
        submitDisabled: false,
        onSubmit: vi.fn(),
      }),
    );
    expect(toolbarHtml).toContain('Add files, references, or commands');
    expect(toolbarHtml).toContain('aria-label="Send"');
    expect(toolbarHtml).not.toContain('添加文件、引用或指令');

    const mentionHtml = renderWithI18n(
      React.createElement(MentionPopover, {
        open: true,
        workspaceRoot: '',
        query: '',
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(mentionHtml).toContain('Files &amp; chats');
    expect(mentionHtml).toContain('Mount a project folder to reference workspace files');

    const hashHtml = renderWithI18n(
      React.createElement(HashMentionPopover, { open: true, query: '', onSelect: vi.fn(), onClose: vi.fn() }),
    );
    expect(hashHtml).toContain('Extensions (#)');
    expect(hashHtml).toContain('No extension references available');

    const slashHtml = renderWithI18n(
      React.createElement(SlashCommandPopover, {
        open: true,
        query: '',
        commands: [],
        skills: [{ name: 'review-code', description: 'Review diff', scope: 'project', path: '/repo/SKILL.md', enabled: true, hasReferences: false, sourcePluginId: '', sourceMarketId: '' }],
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(slashHtml).toContain('Common · Chat commands');
    expect(slashHtml).toContain('Quick skills');
    expect(slashHtml).not.toContain('技能快捷调用');

    const permHtml = renderWithI18n(
      React.createElement(PermissionModePopover, {
        mode: 'chat',
        providerId: 'bamboo',
        configOptions: buildBambooConfigOptionsFromSummary(null),
        variant: 'segmented',
      }),
    );
    expect(permHtml).toContain('Full access');
    expect(permHtml).toContain('Ask');
    expect(permHtml).not.toContain('完全权限');

    const pickerHtml = renderWithI18n(
      React.createElement(ProviderPickerContent, { activeProvider: provider, providers: [provider], isReadOnly: false }),
    );
    expect(pickerHtml).toContain('Choose assistant');
    expect(pickerHtml).toContain('Ready (1)');

    const dockHtml = renderWithI18n(
      React.createElement(ContinuationConfirmDock, {
        sourceChannelLabel: 'Bamboo',
        sourceModelLabel: 'GPT-5',
        targetChannelLabel: 'Codex',
        targetModelLabel: 'o3',
        includedTurnCount: 4,
        targetBudget: { known: true, estimatedFullTokens: 3200, fitsFullTranscript: true },
        draftText: 'Continue',
        onCancel: vi.fn(),
      }),
    );
    expect(dockHtml).toContain('Switch to');
    expect(dockHtml).toContain('4 turns · ~3,200');
    expect(dockHtml).toContain('Summary');
    expect(dockHtml).not.toContain('切换至');

    const stripHtml = renderWithI18n(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        providerId: 'bamboo',
        contextUsage: { usedTokens: 0, maxTokens: 0, isUnmatched: true },
      }),
    );
    expect(stripHtml).toContain('Limit unknown');
    expect(stripHtml).not.toContain('未识别上限');

    const browserRimHtml = renderWithI18n(
      React.createElement(BrowserUseRimContent, {
        target: { tabId: 't1', paneKey: 'pane-0', surfaceKey: 'pane-0::t1', controlState: 'agent_controlled', title: 'Docs', controlledCount: 1 },
        onFocusTab: vi.fn(),
        onAction: vi.fn(),
      }),
    );
    expect(browserRimHtml).toContain('Controlling built-in browser');
    expect(browserRimHtml).toContain('Take over');

    const computerRimHtml = renderWithI18n(
      React.createElement(ComputerUseRimContent, {
        activeLease: { leaseId: 'l1', sessionId: 's1', turnId: 'turn-1', controlEpoch: 1, appName: 'Terminal', windowTitle: 'zsh', targetAlias: 'Terminal', targetAlive: true, state: 'active' },
        pendingConfirm: null,
        handbackHint: null,
        onRespondConfirmation: vi.fn(),
        onTakeover: vi.fn(),
        onStop: vi.fn(),
        onConfirmHandback: vi.fn(),
        onDismissHandback: vi.fn(),
      }),
    );
    expect(computerRimHtml).toContain('Controlling');
    expect(computerRimHtml).toContain('Stop');

    const attachmentsHtml = renderWithI18n(
      React.createElement(ComposerAttachments, {
        externalFiles: [{ id: 'f1', kind: 'image', name: 'shot.png', sizeLabel: '12 KB' }],
        supportsMultimodalImage: false,
      }),
    );
    expect(attachmentsHtml).toContain('View 1 attachments, current assistant does not support images');
  });
});
