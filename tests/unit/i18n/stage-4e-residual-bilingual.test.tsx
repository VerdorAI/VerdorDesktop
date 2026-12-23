/**
 * Stage 4E 残余高频目录与共享文案生成器全双语回归单测。
 *
 * @remarks
 * 覆盖 Carbon R1 `[P1-3]` 全部漏网目录与共享/主进程文案生成器：
 * 1. `chat` / `composer` / `rightSide` / `common` / `diagnostics` / `notifications` 双语词典 100% 对称且 `en-US` 零中文残留；
 * 2. 切换至 `en-US` 后，`approval`、`archive`、`harness-config`、`fonts/presets`、`FileHoverCard`、
 *    `markdown-editor`、`FloatingFindBar`、`streamdownConfig`、`SessionSkillsPopover`、`capabilities`
 *    均输出英文且零中文泄漏；
 * 3. `notifications-policy`、`plugin/normalizers`（默认 `zh-CN` 兼容 + `en-US` 切换）与主进程 `tMain`
 *    （`connection.transport.*` / `computer.errors.*`）双语输出准确无误。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import zhChat from '@shared/i18n/locales/zh-CN/chat.json';
import enChat from '@shared/i18n/locales/en-US/chat.json';
import zhComposer from '@shared/i18n/locales/zh-CN/composer.json';
import enComposer from '@shared/i18n/locales/en-US/composer.json';
import zhRightSide from '@shared/i18n/locales/zh-CN/rightSide.json';
import enRightSide from '@shared/i18n/locales/en-US/rightSide.json';
import zhCommon from '@shared/i18n/locales/zh-CN/common.json';
import enCommon from '@shared/i18n/locales/en-US/common.json';
import zhDiagnostics from '@shared/i18n/locales/zh-CN/diagnostics.json';
import enDiagnostics from '@shared/i18n/locales/en-US/diagnostics.json';
import zhNotifications from '@shared/i18n/locales/zh-CN/notifications.json';
import enNotifications from '@shared/i18n/locales/en-US/notifications.json';
import { NotificationFloodGuard, buildNotificationFromNotice } from '@shared/notifications-policy';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '@shared/types/notifications';
import { describePluginPermission } from '@shared/types/plugin/normalizers';
import type { NoticeFrame__Output, PendingApproval__Output } from '@shared/types/index';

import { setMainLocale, tMain } from '../../../src/main/i18n';
import { changeRendererLanguage } from '@/i18n';
import {
  ApprovalResolvedBanner,
  AuthGuideCard,
  ElicitationDock,
  LocalQueueBar,
  PendingFirstTurnDock,
  formatLocalQueuePausedLabel,
} from '@/features/approval';
import { AskUserQuestionCard } from '@/features/approval/AskUserQuestionCard';
import { buildAskUserQuestionSubmission } from '@/features/approval/askQuestion';
import { extractApprovalPreview, parseProjectMountApproval } from '@/features/approval/approvalPreview';
import { ArchiveToggle } from '@/features/archive/ArchiveList';
import {
  DiagnosticsView,
  HARNESS_ISOLATION_MODE_OPTIONS,
  HarnessIsolationPanel,
} from '@/features/harness-config';
import { FontFamilyCombobox } from '@/features/harness-config/FontFamilyCombobox';
import { CODE_FONT_PRESETS, PROSE_FONT_PRESETS, UI_FONT_PRESETS } from '@/lib/fonts/presets';
import { FileHoverCard } from '@/features/link-preview/FileHoverCard';
import { VERDOR_STREAMDOWN_TRANSLATIONS } from '@/components/markdown/streamdownConfig';
import { FloatingFindBar } from '@/components/find-bar/FloatingFindBar';
import { SessionSkillsPopover, resolveSkillScopeMeta } from '@/components/layout/SessionSkillsPopover';
import { BLOCK_KIND_LABELS, insertBlockAfterInDoc, parseMarkdownToBlocks } from '@/components/markdown-editor/blockModel';
import { ParagraphGutter } from '@/components/markdown-editor/ParagraphGutter';
import { ReviewDraftPopover } from '@/components/markdown-editor/ReviewDraftPopover';
import { FrontmatterEditorCard } from '@/components/markdown-editor/nodes/FrontmatterEditorCard';
import { buildHarnessComparisonMatrix, evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { useArchiveStore } from '@/stores/archive.store';

const CJK_RE = /[\u4e00-\u9fff]/;
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function flattenLeaves(obj: unknown, prefix = ''): Record<string, string> {
  const result: Record<string, string> = {};
  if (!obj || typeof obj !== 'object') return result;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(result, flattenLeaves(v, key));
    } else if (typeof v === 'string') {
      result[key] = v;
    }
  }
  return result;
}

function extractPlaceholders(value: string): string[] {
  const vars = new Set<string>();
  for (const match of value.matchAll(PLACEHOLDER_RE)) {
    if (match[1]) vars.add(match[1]);
  }
  return [...vars].sort();
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

describe('Stage 4E · 专属双语词典对称性与零中文泄漏校验', () => {
  const namespaces = [
    { name: 'chat', zh: zhChat, en: enChat },
    { name: 'composer', zh: zhComposer, en: enComposer },
    { name: 'rightSide', zh: zhRightSide, en: enRightSide },
    { name: 'common', zh: zhCommon, en: enCommon },
    { name: 'diagnostics', zh: zhDiagnostics, en: enDiagnostics },
    { name: 'notifications', zh: zhNotifications, en: enNotifications },
  ] as const;

  for (const { name, zh, en } of namespaces) {
    it(`${name}.json 键集合与占位符 100% 对称且 en-US 无中文残留`, () => {
      const zhFlat = flattenLeaves(zh);
      const enFlat = flattenLeaves(en);
      expect(Object.keys(enFlat).sort()).toEqual(Object.keys(zhFlat).sort());
      for (const [key, zhVal] of Object.entries(zhFlat)) {
        const enVal = enFlat[key] ?? '';
        expect(zhVal.trim(), `zh-CN empty: ${key}`).not.toBe('');
        expect(enVal.trim(), `en-US empty: ${key}`).not.toBe('');
        expect(extractPlaceholders(enVal), `placeholder mismatch: ${key}`).toEqual(
          extractPlaceholders(zhVal),
        );
        expect(CJK_RE.test(enVal), `en-US contains CJK at ${key}: ${enVal}`).toBe(false);
      }
    });
  }
});

describe('Stage 4E · 渲染层漏网目录 en-US 切换无中文泄漏', () => {
  afterEach(async () => {
    await changeRendererLanguage('zh-CN');
    setMainLocale('zh-CN');
  });

  it('approval 与 archive 组件及纯函数在 en-US 下正确输出英文', async () => {
    await changeRendererLanguage('en-US');

    const resolvedHtml = renderToStaticMarkup(
      <ApprovalResolvedBanner
        item={{
          id: 'r1',
          kind: 'approval_resolved',
          turnId: 't1',
          approvalId: 'a1',
          toolCallId: 'tc1',
          toolName: 'request_project_mount',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'cli-1',
          timestampUnixMs: Date.now(),
        }}
        variant="banner"
      />,
    );
    expect(stripTags(resolvedHtml)).toContain('Approved by VerdorCLI');
    expect(CJK_RE.test(stripTags(resolvedHtml))).toBe(false);

    const authHtml = renderToStaticMarkup(
      <AuthGuideCard providerName="Claude Code" authUrl="https://claude.ai/login" onResumeSubmit={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(stripTags(authHtml)).toContain('Sign in to Claude Code');
    expect(CJK_RE.test(stripTags(authHtml))).toBe(false);

    const elicitHtml = renderToStaticMarkup(
      <ElicitationDock requests={[{ kind: 'url', elicitationId: 'el-1', title: '', url: 'https://example.com/oauth' }]} onRespond={vi.fn()} />,
    );
    expect(stripTags(elicitHtml)).toContain('External Sign-In Confirmation');
    expect(CJK_RE.test(stripTags(elicitHtml))).toBe(false);

    const pendingHtml = renderToStaticMarkup(
      <PendingFirstTurnDock promptPreview="Hello" onCancelAndRestore={vi.fn()} />,
    );
    expect(stripTags(pendingHtml)).toContain('Cancel &amp; Edit');
    expect(CJK_RE.test(stripTags(pendingHtml))).toBe(false);

    const queueHtml = renderToStaticMarkup(
      <LocalQueueBar
        items={[{ id: 'q1', sessionId: 's1', plainText: 'Next step', markup: 'Next step', mentions: [], createdUnixMs: Date.now(), pausedReason: 'approval' }]}
        onEditItem={vi.fn()}
        onMoveUpItem={vi.fn()}
        onRemoveItem={vi.fn()}
      />,
    );
    expect(CJK_RE.test(stripTags(queueHtml))).toBe(false);
    expect(CJK_RE.test(formatLocalQueuePausedLabel('error'))).toBe(false);

    const askParsed = {
      sourceFormat: 'AskUserQuestion' as const,
      sourceKind: 'tool_call' as const,
      questions: [
        {
          id: 'q1',
          header: 'Scope',
          question: 'Pick target',
          multiSelect: false,
          options: [{ id: 'o1', label: 'Web', recommended: true, rawValue: 'Web' }],
        },
      ],
    };
    const askHtml = renderToStaticMarkup(
      <AskUserQuestionCard parsed={askParsed} mode="approval" onSubmit={vi.fn()} />,
    );
    expect(stripTags(askHtml)).toContain('Confirmation Needed');
    expect(CJK_RE.test(stripTags(askHtml))).toBe(false);
    const sub = buildAskUserQuestionSubmission(askParsed, {
      q1: { selectedOptionIds: ['o1'], customEnabled: false, customText: '' },
    });
    expect(CJK_RE.test(sub.summaryText)).toBe(false);
    expect(sub.replyPrompt).toContain('[Q&A Confirmation]');

    const mountMeta = parseProjectMountApproval({
      approvalId: 'a2',
      toolName: 'request_project_mount',
      inputJson: JSON.stringify({ action: 'attach', repo_id: 'repo-12345678' }),
    } as PendingApproval__Output);
    expect(mountMeta?.actionTitle).toContain('Assistant requested');
    expect(CJK_RE.test(mountMeta?.actionTitle ?? '')).toBe(false);
    expect(
      CJK_RE.test(
        extractApprovalPreview({ approvalId: 'a3', toolName: '', inputJson: '' } as PendingApproval__Output)
          .commandOrTarget,
      ),
    ).toBe(false);

    useArchiveStore.setState({ supported: true, viewing: false, items: [] });
    const archiveHtml = renderToStaticMarkup(<ArchiveToggle />);
    expect(stripTags(archiveHtml)).toContain('Archived');
    expect(CJK_RE.test(stripTags(archiveHtml))).toBe(false);
  });

  it('harness-config、fonts、FileHoverCard、markdown-editor、FindBar、Skills 与 capabilities 在 en-US 下无中文泄漏', async () => {
    await changeRendererLanguage('en-US');

    const diagHtml = renderToStaticMarkup(<DiagnosticsView />);
    expect(stripTags(diagHtml)).toContain('Node Status');
    expect(CJK_RE.test(stripTags(diagHtml))).toBe(false);

    const isoHtml = renderToStaticMarkup(
      <HarnessIsolationPanel harnesses={[]} initialHarnessConfigs={[]} />,
    );
    expect(stripTags(isoHtml)).toContain('External Engine Configuration');
    expect(CJK_RE.test(stripTags(isoHtml))).toBe(false);
    expect(HARNESS_ISOLATION_MODE_OPTIONS.every((o) => !CJK_RE.test(o.label) && !CJK_RE.test(o.description))).toBe(true);

    const fontHtml = renderToStaticMarkup(
      <FontFamilyCombobox domain="ui" value="default" onChange={vi.fn()} ariaLabel="UI Font" />,
    );
    expect(stripTags(fontHtml)).toContain('System Default');
    expect(CJK_RE.test(stripTags(fontHtml))).toBe(false);
    for (const preset of [...UI_FONT_PRESETS, ...PROSE_FONT_PRESETS, ...CODE_FONT_PRESETS]) {
      expect(CJK_RE.test(preset.label)).toBe(false);
      expect(CJK_RE.test(preset.hint)).toBe(false);
    }

    const hoverHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'src/demo.ts' }}
        patch={'@@ -1,1 +1,1 @@\n-old\n+new'}
      />,
    );
    expect(CJK_RE.test(stripTags(hoverHtml))).toBe(false);

    expect(VERDOR_STREAMDOWN_TRANSLATIONS.copyCode).toBe('Copy code');
    expect(CJK_RE.test(Object.values(VERDOR_STREAMDOWN_TRANSLATIONS).join(' '))).toBe(false);

    const findHtml = renderToStaticMarkup(
      <FloatingFindBar
        open
        query="foo"
        options={{ caseSensitive: false, wholeWord: false, regex: false }}
        canReplace
        replaceExpanded
        currentIndex={-1}
        totalMatches={0}
        onQueryChange={vi.fn()}
        onOptionsChange={vi.fn()}
        onNext={vi.fn()}
        onPrev={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(stripTags(findHtml)).toContain('No results');
    expect(CJK_RE.test(stripTags(findHtml))).toBe(false);

    expect(resolveSkillScopeMeta('project').label).toBe('Project');
    const skillsHtml = renderToStaticMarkup(
      <SessionSkillsPopover
        mode="draft"
        defaultOpen
        initialSkills={[{ name: 'lint', description: 'Run linter', scope: 'project', path: '/repo/skills/lint', enabled: true, hasReferences: false, sourcePluginId: '', sourceMarketId: '' }]}
      />,
    );
    expect(CJK_RE.test(stripTags(skillsHtml))).toBe(false);

    expect(BLOCK_KIND_LABELS.heading).toBe('Heading');
    const inserted = insertBlockAfterInDoc(parseMarkdownToBlocks(''), 0, '');
    expect(inserted.markdown).toContain('New paragraph');

    const draftHtml = renderToStaticMarkup(
      <ReviewDraftPopover
        filePath="docs/readme.md"
        target={{ startBlock: 1, endBlock: 1, approxStartLine: 1, approxEndLine: 1, blockTextHash: 'h' }}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(stripTags(draftHtml)).toContain('Add to pending comments');
    expect(CJK_RE.test(stripTags(draftHtml))).toBe(false);

    const gutterHtml = renderToStaticMarkup(
      <ParagraphGutter
        blocks={[{ blockIndex: 1, nodeType: 'paragraph', approxStartLine: 1, approxEndLine: 2, textHash: 'h', previewText: 'Hi' }]}
        positions={[{ blockIndex: 1, top: 0, height: 24 }]}
        commentCountByBlock={new Map([[1, 2]])}
        hoveredBlock={null}
        onHoverBlock={vi.fn()}
        onRequestComment={vi.fn()}
        onFocusComment={vi.fn()}
      />,
    );
    expect(CJK_RE.test(gutterHtml)).toBe(false);

    const fmHtml = renderToStaticMarkup(
      <FrontmatterEditorCard
        frontmatter={{
          rawBlock: '---\ntitle: Demo\n---\n',
          raw: 'title: Demo',
          entries: [{ key: 'title', value: 'Demo' }],
          format: 'yaml',
          modified: false,
        }}
        onChange={vi.fn()}
      />,
    );
    expect(stripTags(fmHtml)).toContain('All properties');
    expect(CJK_RE.test(stripTags(fmHtml))).toBe(false);

    const capEval = evaluateHarnessFeature(null, 'checkpointUndo');
    expect(CJK_RE.test(capEval.label)).toBe(false);
    expect(CJK_RE.test(capEval.reason ?? '')).toBe(false);
    const matrix = buildHarnessComparisonMatrix([]);
    expect(matrix.rows.every((row) => !CJK_RE.test(row.label) && !CJK_RE.test(row.description))).toBe(true);
  });

  it('shared 通知策略、插件权限说明与主进程 tMain 同时支持默认 zh-CN 与 en-US', () => {
    const frame = {
      payload: 'approvalPending',
      approvalPending: {
        approvalId: 'appr-1',
        sessionId: 'sess-1',
        toolName: 'run_cmd',
        summary: 'Run tests',
      },
    } as unknown as NoticeFrame__Output;

    const zhNotice = buildNotificationFromNotice(frame, {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
    });
    expect(zhNotice?.title).toContain('需要你的确认');

    const enNotice = buildNotificationFromNotice(frame, {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
      locale: 'en-US',
    });
    expect(enNotice?.title).toContain('Confirmation needed');
    expect(CJK_RE.test(`${enNotice?.title} ${enNotice?.body}`)).toBe(false);

    const guard = new NotificationFloodGuard();
    const makePayload = (key: string) => ({
      notificationKey: key,
      category: 'turnCompleted' as const,
      priority: 'normal' as const,
      level: 'success' as const,
      title: 'Done',
      body: 'Body',
      groupId: 'g',
      canQuickApprove: false,
      actions: [],
      maskedForLockScreen: false,
      locale: 'en-US' as const,
    });
    for (let i = 0; i < 5; i += 1) {
      guard.evaluate(makePayload(`turn:${i}`), 1000 + i);
    }
    const burst = guard.evaluate(makePayload('turn:overflow'), 1010);
    expect(burst.action).toBe('collapse_summary');
    expect(CJK_RE.test(`${burst.payload.title} ${burst.payload.body}`)).toBe(false);

    expect(describePluginPermission('git:status').label).toBe('查看代码变更与分支状态');
    const enPerm = describePluginPermission('git:status', 'en-US');
    expect(enPerm.label).toBe('View code changes and branch status');
    expect(CJK_RE.test(describePluginPermission('network:api.github.com', 'en-US').label)).toBe(false);

    setMainLocale('en-US');
    expect(tMain('notifications:connection.transport.persistent')).toBe('Local background service');
    expect(CJK_RE.test(tMain('notifications:computer.errors.enableInSettings'))).toBe(false);
  });
});
