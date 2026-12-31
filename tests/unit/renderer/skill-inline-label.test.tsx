import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直接读取最新 Zustand store 状态，避免 getServerSnapshot 停留在初始快照
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type { SkillInfo__Output, SlashCommandInfo__Output } from '@shared/types/index';
import { LocalQueueBar } from '@/features/approval/LocalQueueBar';
import { RemoteQueueRimContent } from '@/features/chat-timeline/ComposerRimContents';
import {
  bindPlainSkillRefsToMarkup,
  buildInlineRefToken,
  buildSkillRefTargetKey,
  collectKnownSkillNames,
  extractMentionsFromMarkup,
  markupToPlainPrompt,
  parseSkillRefTargetKey,
  resolveInlineChipPresentation,
} from '@/features/composer/composerTriggers';
import {
  createInlineChipElement,
  renderMarkupIntoEditor,
  serializeEditorToMarkup,
} from '@/features/composer/InlineRichEditor';
import {
  InlineLabel,
  SkillRefHoverCard,
  enforceInlineLabelTrailingPolicy,
  resolveSkillChipInfo,
} from '@/features/link-preview';
import { preprocessMarkdown } from '@/components/markdown/preprocessor';
import { getMarkdownProfileConfig } from '@/components/markdown/profiles';
import { getVerdorAllowedTags } from '@/components/markdown/streamdownConfig';
import { VerdorMarkdown } from '@/components/markdown/VerdorMarkdown';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeSkill(overrides: Partial<SkillInfo__Output> & { name: string }): SkillInfo__Output {
  return {
    name: overrides.name,
    description: overrides.description ?? '',
    scope: overrides.scope ?? 'project',
    path: overrides.path ?? '',
    enabled: overrides.enabled ?? true,
    hasReferences: overrides.hasReferences ?? false,
    sourcePluginId: overrides.sourcePluginId ?? '',
    sourceMarketId: overrides.sourceMarketId ?? '',
    originEcosystem: overrides.originEcosystem ?? '',
    readonlyExternal: overrides.readonlyExternal ?? false,
    originKey: overrides.originKey ?? '',
    discoveryApprovalState: overrides.discoveryApprovalState ?? '',
    shadowedEcosystems: overrides.shadowedEcosystems ?? [],
    sourceSha256: overrides.sourceSha256 ?? '',
    originScope: overrides.originScope ?? '',
  };
}

function makeSlash(
  overrides: Partial<SlashCommandInfo__Output> & { name: string },
): SlashCommandInfo__Output {
  return {
    name: overrides.name,
    description: overrides.description ?? '',
    usage: overrides.usage ?? `/${overrides.name}`,
    available: overrides.available ?? true,
    unavailableReason: overrides.unavailableReason ?? '',
    source: overrides.source ?? 'skill',
  };
}

/** 轻量模拟 Document 与 DOM 节点，用于纯 Node 环境验证输入框原子芯片构建与往返序列化。 */
function createMiniDom() {
  class MiniNode {
    nodeType: number;
    parentNode: MiniElement | null = null;
    childNodes: MiniNode[] = [];
    textContent: string | null = '';
    constructor(nodeType: number, text = '') {
      this.nodeType = nodeType;
      this.textContent = text;
    }
  }
  class MiniElement extends MiniNode {
    tagName: string;
    className = '';
    contentEditable = '';
    dataset: Record<string, string> = {};
    attrs: Record<string, string> = {};
    innerHTML = '';
    ownerDocument: unknown;
    constructor(tag: string, doc: unknown) {
      super(1, '');
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
    }
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    }
    appendChild<T extends MiniNode>(child: T): T {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
  }
  const doc = {
    createElement: (tag: string) => new MiniElement(tag, doc),
    createTextNode: (text: string) => new MiniNode(3, text),
  };
  return { doc: doc as unknown as Document, createDiv: () => new MiniElement('div', doc) };
}

describe('Skill 输入框芯片与对话 Inline Label 渲染闭环', () => {
  const sampleSkills: SkillInfo__Output[] = [
    makeSkill({
      name: 'git-commit',
      description: '自动审查 diff 并生成规范提交说明',
      scope: 'project',
      path: '/repo/.agents/skills/git-commit/SKILL.md',
    }),
    makeSkill({
      name: 'how2review',
      description: '执行工程级代码审查与对抗评审',
      scope: 'global',
      path: '/home/.agents/skills/how2review/SKILL.md',
    }),
  ];
  const sampleSlash: SlashCommandInfo__Output[] = [
    makeSlash({
      name: 'skill:rust-doc',
      description: '核验 Rustdoc 注释规范',
      source: 'skill',
    }),
    makeSlash({
      name: 'compact',
      description: '压缩上下文',
      source: 'verdor',
    }),
  ];

  beforeEach(() => {
    useWorkspaceStore.setState({
      skills: sampleSkills,
      slashCommands: sampleSlash,
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      view: {
        ...prev.view,
        availableCommands: sampleSlash,
      },
    }));
  });

  afterEach(() => {
    useWorkspaceStore.setState({ skills: [], slashCommands: [] });
    useSessionStore.setState((prev) => ({
      ...prev,
      view: {
        ...prev.view,
        availableCommands: [],
      },
    }));
  });

  it('普通技能与 Pi 原生 skill: 命名空间技能均纯净展示为技能名，且提交时无损还原精确斜杠指令、不污染 mentions', () => {
    const standardKey = buildSkillRefTargetKey('git-commit');
    expect(standardKey).toBe('skill:git-commit');
    expect(parseSkillRefTargetKey(standardKey)).toEqual({
      invokeCommand: 'git-commit',
      skillName: 'git-commit',
    });

    const piKey = buildSkillRefTargetKey('skill:rust-doc');
    expect(piKey).toBe('skill:skill:rust-doc');
    expect(parseSkillRefTargetKey(piKey)).toEqual({
      invokeCommand: 'skill:rust-doc',
      skillName: 'rust-doc',
    });

    const standardPres = resolveInlineChipPresentation(standardKey);
    expect(standardPres).toEqual({
      kind: 'skill',
      leadingIcon: 'sparkles',
      displayName: 'git-commit',
      trailing: null,
      tone: 'skill',
      targetKey: 'skill:git-commit',
    });
    expect(resolveInlineChipPresentation(piKey).displayName).toBe('rust-doc');
    expect(
      enforceInlineLabelTrailingPolicy('skill', { kind: 'icon', icon: 'external-link' }),
    ).toBeNull();

    const standardMarkup = `${buildInlineRefToken(standardKey, 'git-commit')} 帮我拆分提交`;
    expect(markupToPlainPrompt(standardMarkup)).toBe('/git-commit 帮我拆分提交');
    expect(extractMentionsFromMarkup(standardMarkup)).toEqual([]);

    const piMarkup = `${buildInlineRefToken(piKey, 'rust-doc')} 检查注释`;
    expect(markupToPlainPrompt(piMarkup)).toBe('/skill:rust-doc 检查注释');
    expect(extractMentionsFromMarkup(piMarkup)).toEqual([]);
  });

  it('bindPlainSkillRefsToMarkup 仅绑定独立已知技能与显式 /skill: 命名空间，严禁误伤系统指令、路径、URL 与代码块', () => {
    const known = collectKnownSkillNames(sampleSkills, sampleSlash);
    expect(known.has('git-commit')).toBe(true);
    expect(known.has('rust-doc')).toBe(true);
    expect(known.has('compact')).toBe(false);

    expect(bindPlainSkillRefsToMarkup('/git-commit 帮我提交', { knownSkillNames: known })).toBe(
      '{{ref:skill:git-commit|git-commit}} 帮我提交',
    );
    expect(
      bindPlainSkillRefsToMarkup('请运行「/how2review」并参考 /skill:rust-doc。', {
        knownSkillNames: known,
      }),
    ).toBe(
      '请运行「{{ref:skill:how2review|how2review}}」并参考 {{ref:skill:skill:rust-doc|rust-doc}}。',
    );

    // 严禁误伤系统斜杠命令、路径、双斜杠、URL、行内代码与围栏代码块
    const protectedSamples = [
      '/compact',
      '/git-commit/SKILL.md',
      'src/git-commit',
      '//git-commit',
      'https://verdor.dev/git-commit',
      '`/git-commit`',
      '```\n/git-commit\n```',
    ];
    for (const sample of protectedSamples) {
      expect(bindPlainSkillRefsToMarkup(sample, { knownSkillNames: known })).toBe(sample);
    }
  });

  it('InlineRichEditor 原子芯片将 Skill 渲染为 label-skill 胶囊并无损往返序列化草稿', () => {
    const { doc, createDiv } = createMiniDom();
    const editorEl = createDiv() as unknown as HTMLElement;
    const known = collectKnownSkillNames(sampleSkills, sampleSlash);

    const singleChip = createInlineChipElement(doc, resolveInlineChipPresentation('skill:git-commit'));
    expect(singleChip.className).toContain('label-skill');
    expect(singleChip.dataset.refKind).toBe('skill');
    expect(singleChip.dataset.refLabel).toBe('git-commit');

    renderMarkupIntoEditor(editorEl, '/git-commit 整理本次改动', resolveInlineChipPresentation, known);
    const firstChild = (editorEl as unknown as { childNodes: Array<{ className?: string; dataset?: Record<string, string> }> }).childNodes[0];
    expect(firstChild?.className).toContain('label-skill');
    expect(firstChild?.dataset?.refKey).toBe('skill:git-commit');
    expect(serializeEditorToMarkup(editorEl)).toBe('{{ref:skill:git-commit|git-commit}} 整理本次改动');
  });

  it('Markdown 预处理与 chat-user / chat-prose 对话 Inline 将纯文本与反引号 Skill 均渲染为 Label，且隔离非对话场景', () => {
    const known = collectKnownSkillNames(sampleSkills, sampleSlash);
    const userProfile = getMarkdownProfileConfig('chat-user');
    const proseProfile = getMarkdownProfileConfig('chat-prose');
    const sduiProfile = getMarkdownProfileConfig('plugin-sdui');
    const readerProfile = getMarkdownProfileConfig('file-reader');

    expect(getVerdorAllowedTags(userProfile)).toHaveProperty('verdor-skill');
    expect(getVerdorAllowedTags(proseProfile)).toHaveProperty('verdor-skill');
    expect(getVerdorAllowedTags(sduiProfile)).not.toHaveProperty('verdor-skill');
    expect(getVerdorAllowedTags(readerProfile)).not.toHaveProperty('verdor-skill');

    const preUser = preprocessMarkdown('/git-commit 帮我提交', userProfile, {
      knownSkillNames: known,
    });
    expect(preUser.markdown).toContain('<verdor-skill data-key="skill:git-commit" data-label="git-commit"></verdor-skill>');

    const preSdui = preprocessMarkdown('/git-commit 帮我提交', sduiProfile, {
      knownSkillNames: known,
    });
    expect(preSdui.markdown).not.toContain('<verdor-skill');

    // 用户气泡（chat-user）：渲染为竹青 Skill Label 而非纯指令文本
    const userHtml = renderToStaticMarkup(
      <VerdorMarkdown profile="chat-user" content="/git-commit 帮我提交" />,
    );
    expect(userHtml).toContain('data-slot="inline-skill-ref-chip"');
    expect(userHtml).toContain('verdor-inline-label--skill');
    expect(userHtml).toContain('git-commit');
    expect(userHtml).not.toContain('>/git-commit<');

    // AI 正文（chat-prose）：纯文本 /how2review 与反引号 `/git-commit` 均升级为 Skill Label，系统指令 `/compact` 保持原样 code
    const proseHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content="建议先用 /how2review 评审，再运行 `/git-commit` 提交，或用 `/compact` 压缩。"
      />,
    );
    expect(proseHtml).toContain('data-skill-key="skill:how2review"');
    expect(proseHtml).toContain('data-skill-key="skill:git-commit"');
    expect(proseHtml).toContain('verdor-inline-label--skill');
    expect(proseHtml).toContain('<code data-streamdown="inline-code" class="font-mono">/compact</code>');

    // InlineLabel 直接渲染 skill 变体带专属竹青样式类
    const labelHtml = renderToStaticMarkup(
      <InlineLabel presentation={resolveInlineChipPresentation('skill:git-commit')} compact />,
    );
    expect(labelHtml).toContain('verdor-inline-label--skill');
    expect(labelHtml).toContain('git-commit');
  });

  it('resolveSkillChipInfo 与 SkillRefHoverCard 正确呈现工作区技能说明与查看文档入口', () => {
    const info = resolveSkillChipInfo('skill:git-commit', sampleSkills, sampleSlash);
    expect(info).toEqual({
      skillName: 'git-commit',
      invokeCommand: 'git-commit',
      description: '自动审查 diff 并生成规范提交说明',
      scope: 'project',
      path: '/repo/.agents/skills/git-commit/SKILL.md',
      enabled: true,
    });

    const engineInfo = resolveSkillChipInfo('skill:skill:rust-doc', sampleSkills, sampleSlash);
    expect(engineInfo.skillName).toBe('rust-doc');
    expect(engineInfo.scope).toBe('engine');
    expect(engineInfo.path).toBe('');

    const cardWithDocHtml = renderToStaticMarkup(<SkillRefHoverCard targetKey="skill:git-commit" />);
    expect(cardWithDocHtml).toContain('data-slot="skill-ref-hover-card"');
    expect(cardWithDocHtml).toContain('自动审查 diff 并生成规范提交说明');
    expect(cardWithDocHtml).toContain('data-slot="skill-ref-open-doc"');

    const cardWithoutDocHtml = renderToStaticMarkup(
      <SkillRefHoverCard targetKey="skill:skill:rust-doc" />,
    );
    expect(cardWithoutDocHtml).toContain('核验 Rustdoc 注释规范');
    expect(cardWithoutDocHtml).not.toContain('data-slot="skill-ref-open-doc"');

    // 本机待发队列同样将排队中的 Skill 标记与纯文本 /skill 渲染为紧凑竹青 Label 胶囊
    const queueHtml = renderToStaticMarkup(
      <LocalQueueBar
        items={[
          {
            id: 'q-1',
            sessionId: 'sess-1',
            markup: '{{ref:skill:git-commit|git-commit}} 提交本次改动',
            plainText: '/git-commit 提交本次改动',
            createdUnixMs: 1_700_000_000_000,
          },
        ]}
        onEditItem={vi.fn()}
        onMoveUpItem={vi.fn()}
        onRemoveItem={vi.fn()}
      />,
    );
    expect(queueHtml).toContain('verdor-inline-label--skill');
    expect(queueHtml).toContain('git-commit');
    expect(queueHtml).toContain('提交本次改动');

    const remoteQueueHtml = renderToStaticMarkup(
      <RemoteQueueRimContent
        paused={false}
        statusLabel="已受理，等待发送"
        hasPendingRemote
        issuesComplete
        canRetrieve
        busy={false}
        hasBlockingGate={false}
        recoverable={[]}
        steering={[]}
        followUp={['/how2review 检查变更']}
        followUpIds={['d-1']}
        onQueueAction={vi.fn()}
        onRecoverDraft={vi.fn()}
        renderItemActions={() => null}
      />,
    );
    expect(remoteQueueHtml).toContain('verdor-inline-label--skill');
    expect(remoteQueueHtml).toContain('how2review');
  });
});
