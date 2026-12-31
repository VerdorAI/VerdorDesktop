import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下直接读取最新 Zustand store 状态，避免 useSyncExternalStore 依赖浏览器调度器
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

import type { HarnessInfo__Output, SkillInfo__Output } from '@shared/types/index';
import { normalizeHarnessInfo, normalizeSessionSummary } from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import { WelcomeStage } from '@/app/layout/WelcomeStage';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import {
  ComposerAttachments,
  ComposerBar,
  ModelConfigPopover,
  PermissionModePopover,
  SessionContextStrip,
  SlashCommandPopover,
  applyPartialConfigOptionChange,
  bindPlainAtMentionsToMarkup,
  bindSessionModelToConfigOptions,
  buildBambooConfigOptionsFromSummary,
  buildMergedSlashCommands,
  buildProviderCatalog,
  clearPluginMentionProvidersForTests,
  createInlineChipElement,
  deleteAdjacentChipAtCaret,
  detectTrigger,
  extractDraftCreateOptions,
  extractMentionsFromMarkup,
  filterVisibleProviders,
  formatModelTriggerSummary,
  insertChipIntoMarkupAtOffset,
  isBareAcpHarness,
  isImeComposingKeyEvent,
  markupToPlainPrompt,
  partitionProvidersByReadiness,
  protoConfigOptionsToSessionConfigOptions,
  queryPluginMentionItems,
  registerPluginMentionProvider,
  renderMarkupIntoEditor,
  resolveInlineChipPresentation,
  resolvePermissionModeOption,
  serializeEditorToMarkup,
  stripDuplicateModelProviderPrefix,
  toHarnessIconKind,
  useComposerSubmit,
  type ComposerSubmitOutcome,
  type NamedProviderEntry,
  type SessionConfigOption,
  type UseComposerSubmitOptions,
  type UseComposerSubmitResult,
} from '@/features/composer/index';
import { BrowserSection } from '@/features/settings/sections/BrowserSection';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 轻量 Node DOM 替身（用于实测 contentEditable 原子芯片构建、序列化与 Backspace/Delete 整块删除）
// ==============================

interface FakeNode {
  nodeType: number;
  nodeName: string;
  tagName?: string;
  textContent: string;
  parentNode: FakeElement | null;
  childNodes: FakeNode[];
  ownerDocument: FakeDocument;
  previousSibling: FakeNode | null;
  nextSibling: FakeNode | null;
}

class FakeTextNode implements FakeNode {
  nodeType = 3;
  nodeName = '#text';
  parentNode: FakeElement | null = null;
  childNodes: FakeNode[] = [];
  constructor(
    public textContent: string,
    public ownerDocument: FakeDocument,
  ) {}
  get previousSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1]! : null;
  }
  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 && idx < this.parentNode.childNodes.length - 1
      ? this.parentNode.childNodes[idx + 1]!
      : null;
  }
}

class FakeElement implements FakeNode {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  parentNode: FakeElement | null = null;
  childNodes: FakeNode[] = [];
  className = '';
  contentEditable = 'inherit';
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  private _innerHTML = '';

  constructor(
    tag: string,
    public ownerDocument: FakeDocument,
  ) {
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
  }

  get previousSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1]! : null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 && idx < this.parentNode.childNodes.length - 1
      ? this.parentNode.childNodes[idx + 1]!
      : null;
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(val: string) {
    this._innerHTML = val;
    if (val === '') {
      this.childNodes = [];
    }
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.childNodes = val ? [new FakeTextNode(val, this.ownerDocument)] : [];
    for (const c of this.childNodes) {
      c.parentNode = this;
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name.toLowerCase(), value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  appendChild<T extends FakeNode>(child: T): T {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
}

class FakeDocument {
  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }
  createTextNode(text: string): FakeTextNode {
    return new FakeTextNode(text, this);
  }
}

function walkFakeElements(root: FakeElement): FakeElement[] {
  const result: FakeElement[] = [];
  for (const child of root.childNodes) {
    if (child.nodeType === 1) {
      const el = child as FakeElement;
      result.push(el, ...walkFakeElements(el));
    }
  }
  return result;
}

afterEach(() => {
  clearPluginMentionProvidersForTests();
  useConnectionStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Composer V2 (design/0019 · Wave 1C)', () => {
  describe('三路触发器解析（@ Daemon / # 插件 / / 指令与 Skill 兼容）', () => {
    it('精准识别 @、#、/ 触发区间且排除邮箱与路径误触发', () => {
      // @ 触发：行首、空白后、中文后均命中；邮箱中间不误触发
      expect(detectTrigger('@Wel', 4)).toEqual({
        kind: 'mention',
        symbol: '@',
        start: 0,
        end: 4,
        query: 'Wel',
      });
      expect(detectTrigger('请参考@Welcome', 11)).toEqual({
        kind: 'mention',
        symbol: '@',
        start: 3,
        end: 11,
        query: 'Welcome',
      });
      expect(detectTrigger('联系 dev@verdor.dev 确认', 17)).toBeNull();

      // # 插件扩展触发：行首、空白后、中文后命中；标识符内不误触发
      expect(detectTrigger('#ENG', 4)).toEqual({
        kind: 'hash',
        symbol: '#',
        start: 0,
        end: 4,
        query: 'ENG',
      });
      expect(detectTrigger('关联工单 #pr-142 看看', 12)).toEqual({
        kind: 'hash',
        symbol: '#',
        start: 5,
        end: 12,
        query: 'pr-142',
      });
      expect(detectTrigger('color#fff', 9)).toBeNull();

      // / 内部指令与 Skill 兼容层：行首与空白后命中；文件路径不误触发
      expect(detectTrigger('/comp', 5)).toEqual({
        kind: 'slash',
        symbol: '/',
        start: 0,
        end: 5,
        query: 'comp',
      });
      expect(detectTrigger('先执行 /ui-ux', 10)).toEqual({
        kind: 'slash',
        symbol: '/',
        start: 4,
        end: 10,
        query: 'ui-ux',
      });
      expect(detectTrigger('打开 src/app.tsx', 16)).toBeNull();
    });

    it('支持插件通过 Plugin Mention API 注册 # 检索源并容错合并去重', async () => {
      const unregisterA = registerPluginMentionProvider({
        pluginId: 'github-plugin',
        displayName: 'GitHub',
        search: () => [
          {
            key: 'pr:verdor-142',
            label: 'VerdorDesktop #142',
            pluginId: 'github-plugin',
            note: 'Composer V2 PR',
            badgeText: 'Open',
          },
        ],
      });
      const unregisterBroken = registerPluginMentionProvider({
        pluginId: 'broken-plugin',
        displayName: 'Broken',
        search: () => {
          throw new Error('plugin timeout');
        },
      });

      const items = await queryPluginMentionItems('142');
      expect(items).toHaveLength(1);
      expect(items[0]?.key).toBe('pr:verdor-142');

      const empty = await queryPluginMentionItems('non-existent');
      expect(empty).toHaveLength(0);

      unregisterA();
      unregisterBroken();
    });

    it('合并内建命令（/compact、/clear-draft）与动态 Skill 兼容指令', () => {
      const skills: SkillInfo__Output[] = [
        {
          name: 'ui-ux-pro-max',
          description: '幽篁双主题与排版栅格检查',
          scope: 'project',
          path: '/repo/.skills/ui-ux-pro-max/SKILL.md',
          enabled: true,
          hasReferences: false,
          sourcePluginId: '',
          sourceMarketId: '',
        },
      ];

      const merged = buildMergedSlashCommands([], null, null, skills);
      const names = merged.map((c) => c.name);
      expect(names).toContain('compact');
      expect(names).toContain('clear-draft');
      expect(names).toContain('ui-ux-pro-max');

      const skillEntry = merged.find((c) => c.name === 'ui-ux-pro-max');
      expect(skillEntry?.sourceGroup).toBe('skill');
      expect(skillEntry?.available).toBe(true);

      const slashHtml = renderToStaticMarkup(
        React.createElement(SlashCommandPopover, {
          open: true,
          query: '',
          commands: [],
          skills,
          onSelect: vi.fn(),
          onClose: vi.fn(),
        }),
      );
      expect(slashHtml).toContain('data-slot="slash-command-popover"');
      expect(slashHtml).toContain('快捷指令与技能');
      expect(slashHtml).toContain('会话指令');
      expect(slashHtml).toContain('技能快捷调用');
      expect(slashHtml).toContain('/ui-ux-pro-max');
      expect(slashHtml).toContain('/compact');
    });
  });

  describe('光标中段插入顺序、无 × 原子芯片与 Backspace / Delete 整块删除', () => {
    it('在句子中段光标处插入行内芯片，绝不堆叠在输入框最前面', () => {
      const initial = '请参考 和草图，帮我调整布局';
      // 光标位于「请参考」之后（索引 3）
      const step1 = insertChipIntoMarkupAtOffset(initial, 3, {
        targetKey: 'file:src/WelcomeStage.tsx',
        displayName: 'WelcomeStage.tsx',
      });
      expect(step1.nextMarkup).toBe(
        '请参考 {{ref:file:src/WelcomeStage.tsx|WelcomeStage.tsx}}  和草图，帮我调整布局',
      );
      expect(step1.nextMarkup.startsWith('请参考 ')).toBe(true);

      // 替换句中 @Wel 触发片段，保持前后文顺序不变
      const withTrigger = '请先看 @Wel 再改样式';
      const trig = detectTrigger(withTrigger, 8);
      expect(trig?.kind).toBe('mention');
      const step2 = insertChipIntoMarkupAtOffset(
        withTrigger,
        8,
        {
          targetKey: 'file:WelcomeStage.tsx',
          displayName: 'WelcomeStage.tsx',
        },
        trig ? { start: trig.start, end: trig.end } : null,
      );
      expect(step2.nextMarkup).toBe('请先看 {{ref:file:WelcomeStage.tsx|WelcomeStage.tsx}}  再改样式');
      expect(markupToPlainPrompt(step2.nextMarkup)).toContain('请先看 @WelcomeStage.tsx');
      expect(extractMentionsFromMarkup(step2.nextMarkup)).toEqual(['WelcomeStage.tsx']);
    });

    it('原子芯片无内部 × 删除按钮，本地文件/图片不带尾部外跳箭头，外链/跨会话/插件保留尾标', () => {
      const doc = new FakeDocument();

      const filePres = resolveInlineChipPresentation('file:src/ComposerBar.tsx', 'ComposerBar.tsx');
      expect(filePres.trailing).toBeNull();
      expect(filePres.tone).toBe('file');

      const imgPres = resolveInlineChipPresentation('img:sketch.png', 'sketch.png');
      expect(imgPres.trailing).toBeNull();
      expect(imgPres.tone).toBe('image');

      const sessPres = resolveInlineChipPresentation('session:sess-99', '对话 · Steer 对照');
      expect(sessPres.trailing).toEqual({ kind: 'icon', icon: 'arrow-up-right' });

      const pluginPres = resolveInlineChipPresentation('pr:verdor-142', 'VerdorDesktop #142', {
        tone: 'plugin',
        leadingIcon: 'pr',
        badgeText: 'Open',
      });
      expect(pluginPres.leadingIcon).toBe('git-pull-request');
      expect(pluginPres.leadingIconTone).toBe('success');
      expect(pluginPres.trailing).toBeNull();

      const fileChip = createInlineChipElement(
        doc as unknown as Document,
        filePres,
      ) as unknown as FakeElement;
      expect(fileChip.contentEditable).toBe('false');
      expect(fileChip.className).toContain('composer-chip');
      expect(fileChip.className).toContain('label-file');

      // 严禁存在任何内部 <button> 或 × 字符
      const descendants = walkFakeElements(fileChip);
      expect(descendants.some((el) => el.tagName === 'BUTTON')).toBe(false);
      expect(fileChip.textContent).not.toContain('×');
      expect(descendants.some((el) => Boolean(el.dataset.chipTrailing))).toBe(false);

      // 插件芯片以前置彩色状态图标表达状态，严禁尾部嵌套文字 Badge 或删除按钮
      const pluginChip = createInlineChipElement(
        doc as unknown as Document,
        pluginPres,
      ) as unknown as FakeElement;
      const pluginDesc = walkFakeElements(pluginChip);
      expect(pluginDesc.some((el) => el.tagName === 'BUTTON')).toBe(false);
      expect(pluginDesc.some((el) => el.dataset.chipTrailing === 'badge')).toBe(false);
      expect(pluginDesc.some((el) => el.dataset.leadingIconTone === 'success')).toBe(true);
      expect(pluginChip.textContent).not.toContain('Open');

      // 带代码行范围的文件芯片在仅显示文件名时补充渲染行号范围微标，且仍无尾标与删除按钮
      const rangeFilePres = resolveInlineChipPresentation(
        'file:src/renderer/features/composer/BrowserUseRimContent.tsx:L304-315',
        'BrowserUseRimContent.tsx',
      );
      expect(rangeFilePres.displayName).toBe('BrowserUseRimContent.tsx');
      expect(rangeFilePres.lineRange).toBe('L304–L315');
      expect(rangeFilePres.trailing).toBeNull();

      const rangeFileChip = createInlineChipElement(
        doc as unknown as Document,
        rangeFilePres,
      ) as unknown as FakeElement;
      const rangeDesc = walkFakeElements(rangeFileChip);
      const lineRangeNode = rangeDesc.find((el) => el.dataset.slot === 'composer-chip-line-range');
      expect(lineRangeNode?.textContent).toBe(':L304–L315');
      expect(rangeDesc.some((el) => Boolean(el.dataset.chipTrailing))).toBe(false);
      expect(rangeDesc.some((el) => el.tagName === 'BUTTON')).toBe(false);

      // 无自定义别名时文件名已含 :L304-315，不重复输出 lineRange
      const rawRangePres = resolveInlineChipPresentation(
        'file:src/renderer/features/composer/BrowserUseRimContent.tsx:L304-315',
      );
      expect(rawRangePres.displayName).toBe('BrowserUseRimContent.tsx:L304-315');
      expect(rawRangePres.lineRange).toBeUndefined();

      // @path#L304-L315 与 @path:L304–L315 自动绑定为拆分「文件名 + 行号范围微标」芯片
      const boundHash = bindPlainAtMentionsToMarkup(
        '看下 @src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315 这里',
      );
      expect(boundHash).toContain(
        '{{ref:file:src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315|BrowserUseRimContent.tsx}}',
      );
      const boundChipPres = resolveInlineChipPresentation(
        'file:src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315',
        'BrowserUseRimContent.tsx',
      );
      expect(boundChipPres.displayName).toBe('BrowserUseRimContent.tsx');
      expect(boundChipPres.lineRange).toBe('L304–L315');

      // 编辑器选区引用堆叠（ComposerAttachments）：默认折叠为右侧扇形堆叠坞，渲染文件类型图标与独立行号范围微标
      const quoteTrayHtml = renderToStaticMarkup(
        React.createElement(ComposerAttachments, {
          quotes: [
            {
              id: 'q-range',
              kind: 'code',
              filePath: 'src/renderer/features/composer/BrowserUseRimContent.tsx',
              startLine: 304,
              endLine: 315,
              snippet: 'const x = 1;',
              label: 'src/renderer/features/composer/BrowserUseRimContent.tsx:L304–L315',
            },
            {
              id: 'q-single',
              kind: 'code',
              filePath: 'src/App.tsx',
              startLine: 42,
              endLine: 42,
              snippet: 'return null;',
              label: 'src/App.tsx:L42',
            },
          ],
        }),
      );
      expect(quoteTrayHtml).toContain('data-slot="composer-attachment-stack"');
      expect(quoteTrayHtml).toContain('data-stack-mode="fan"');
      expect(quoteTrayHtml).toContain('data-slot="composer-attachment-stack-count"');
      expect(quoteTrayHtml).toContain('>2<');
      expect(quoteTrayHtml).toContain('data-slot="file-type-icon"');
      expect(quoteTrayHtml).toContain('data-icon-key="react-ts"');
      expect(quoteTrayHtml).toContain('>L304–L315<');
      expect(quoteTrayHtml).toContain('>L42<');
      expect(quoteTrayHtml).not.toContain('L42–L42');
      expect(quoteTrayHtml).not.toContain('bg-foreground/[0.08]');
    });

    it('支持 render/serialize 往返，并在 Backspace 与 Delete 触及芯片时整块原子删除', () => {
      const doc = new FakeDocument();
      const editor = doc.createElement('div');
      const markup =
        '请参考 {{ref:file:WelcomeStage.tsx|WelcomeStage.tsx}} 和 {{ref:img:sketch.png|sketch.png}} 调整';

      renderMarkupIntoEditor(editor as unknown as HTMLElement, markup);
      expect(editor.childNodes).toHaveLength(5);
      expect(serializeEditorToMarkup(editor as unknown as HTMLElement)).toBe(markup);

      // 1. Backspace：光标位于第 2 个文本节点（「 和 」）索引 0，紧邻前方的 WelcomeStage 芯片
      const middleText = editor.childNodes[2]!;
      const backRes = deleteAdjacentChipAtCaret(
        editor as unknown as HTMLElement,
        { container: middleText as unknown as Node, offset: 0 },
        'backward',
      );
      expect(backRes.deleted).toBe(true);
      expect(backRes.removedKey).toBe('file:WelcomeStage.tsx');
      expect(serializeEditorToMarkup(editor as unknown as HTMLElement)).toBe(
        '请参考  和 {{ref:img:sketch.png|sketch.png}} 调整',
      );

      // 2. Delete：光标位于当前第 1 个文本节点（「 和 」）末尾，紧邻后方的 sketch.png 芯片
      const beforeImgText = editor.childNodes[1]!;
      const delRes = deleteAdjacentChipAtCaret(
        editor as unknown as HTMLElement,
        {
          container: beforeImgText as unknown as Node,
          offset: beforeImgText.textContent.length,
        },
        'forward',
      );
      expect(delRes.deleted).toBe(true);
      expect(delRes.removedKey).toBe('img:sketch.png');
      expect(serializeEditorToMarkup(editor as unknown as HTMLElement)).toBe('请参考  和  调整');
    });
  });

  describe('裸 ACP 视觉过滤、三段分组排序与局部配置补丁（incidents/0008）', () => {
    it('彻底过滤裸 ACP 条目，仅保留具名 Provider 并按可用 / 待授权 / 未就绪三段分组', () => {
      const rawHarnesses: HarnessInfo__Output[] = [
        normalizeHarnessInfo({
          id: 'bamboo',
          kind: 'HARNESS_KIND_BAMBOO',
          displayName: 'BambooHarness',
          version: '2.0.0',
          protocol: 'native',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'acp',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'ACP',
          version: '0.20',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'generic-acp',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'ACP (Generic)',
          version: '',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'antigravity',
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          displayName: 'Antigravity',
          version: '1.5.21',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'gemini-cli',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'Gemini CLI',
          version: '0.18.2',
          protocol: 'acp',
          available: false,
          unavailableReason: 'AUTH_REQUIRED: 请完成 OAuth 授权',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'cursor',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'Cursor Agent',
          version: '',
          protocol: 'acp',
          available: false,
          unavailableReason: '未检测到本地运行时',
          capabilities: null,
        }),
      ];

      expect(isBareAcpHarness(rawHarnesses[1]!)).toBe(true);
      expect(isBareAcpHarness(rawHarnesses[2]!)).toBe(true);
      expect(isBareAcpHarness(rawHarnesses[3]!)).toBe(false);
      expect(isBareAcpHarness(rawHarnesses[4]!)).toBe(false);

      const visible = filterVisibleProviders(rawHarnesses);
      expect(visible.map((h) => h.id)).toEqual(['bamboo', 'antigravity', 'gemini-cli', 'cursor']);

      const catalog = buildProviderCatalog(rawHarnesses);
      expect(catalog.some((p) => p.displayName.toLowerCase() === 'acp')).toBe(false);

      const groups = partitionProvidersByReadiness(catalog);
      expect(groups.ready.map((p) => p.providerId)).toEqual(['bamboo', 'antigravity']);
      // 待授权分组不禁用置灰，保持 available: true 且 authStatus: 'auth_required'
      expect(groups.authRequired.map((p) => p.providerId)).toEqual(['gemini-cli']);
      expect(groups.authRequired[0]?.available).toBe(true);
      expect(groups.unavailable.map((p) => p.providerId)).toEqual(['cursor']);
    });

    it('局部配置更新仅改动目标单项且准确反映未加载配置状态', () => {
      // 无缓存配置时保持 hydrated: false 且显示「默认模型」
      expect(formatModelTriggerSummary([])).toEqual({
        model: '默认模型',
        meta: '',
        fast: false,
        hydrated: false,
      });

      const bambooOptions: SessionConfigOption[] = buildBambooConfigOptionsFromSummary({
        mergeSteering: false,
        mergeFollowUp: false,
        archiveSupported: false,
        archivePreviewSupported: false,
        archiveSnapshotRetentionDays: 30,
        autoArchiveIdleDays: 0,
        archivedWorktreeMaxCount: 0,
        archivedWorktreeTtlDays: 0,
        bambooAssistanceSupported: false,
        supportedPlatformCapabilities: [],
        defaultProvider: 'anthropic',
        defaultModel: 'claude-sonnet-4-5',
        defaultThinkingLevel: 'medium',
        directListenAddr: '',
        directEnabled: false,
        directCertSha256: '',
        directAuthConfigured: false,
        hubEndpoint: '',
        hubAuthConfigured: false,
        socketPath: '',
        globalInstruction: null,
        bambooCapabilities: null,
        updateChannel: '',
        allowRemoteUpdate: false,
        maxRollbackCheckpoints: 20,
        allowBrowserInternalCookies: false,
        browserUseAllowedDomains: null,
        computerUseAllowedApps: null,
        harnesses: [],
        providers: [
          {
            providerId: 'anthropic',
            displayName: 'Anthropic',
            presetId: 'anthropic',
            authOptional: false,
            authHint: 'sk-••••1234',
            customHeaderKeys: [],
            baseUrl: '',
            api: 'anthropic',
            authConfigured: true,
            authType: 'api_key',
            authExpiresUnixMs: '0',
            models: [
              {
                id: 'claude-sonnet-4-5',
                name: 'Claude Sonnet 4.5',
                reasoning: true,
                input: ['text', 'image'],
                contextWindow: '200000',
                maxTokens: '8192',
                cost: null,
                api: '',
                baseUrl: '',
                output: [],
                attachment: false,
                toolCall: false,
                structuredOutput: false,
                reasoningEfforts: [],
                inputLimit: '0',
                status: '',
                canonicalId: '',
                catalogRef: '',
                matchSource: '',
                cachedContextWindow: '0',
              },
            ],
          },
        ],
        customAcpProviders: [],
        locale: '',
      });

      // 仅修改 speed，确认 model / thought_level / mode / bool 均不受影响
      const updated = applyPartialConfigOptionChange(bambooOptions, 'speed', 'fast');
      expect(updated.find((o) => o.id === 'speed')?.currentValue).toBe('fast');
      expect(updated.find((o) => o.id === 'thought_level')?.currentValue).toBe('medium');
      expect(updated.find((o) => o.id === 'model')?.currentValue).toBe(
        'anthropic::claude-sonnet-4-5',
      );
      expect(updated.find((o) => o.id === 'auto-read')?.currentBool).toBe(true);

      const summary = formatModelTriggerSummary(updated);
      expect(summary).toEqual({
        model: 'Claude Sonnet 4.5',
        meta: 'Medium',
        fast: true,
        hydrated: true,
      });
    });
  });

  describe('独立浮起输入卡片零 hr、认知顺序与会话上下文底座带渲染', () => {
    it('欢迎态与对话态输入卡内部零 hr、Provider 在模型前、下方底座带按模式正确显隐上下文水位', () => {
      useConnectionStore.setState({
        activeNodeId: 'node-local',
        connection: {
          status: 'connected',
          mode: 'persistent',
          transportLabel: 'Local UDS',
          endpointAddress: '/tmp/verdor.sock',
          clientId: 'client-1',
          handshake: {
            daemonId: 'node-local',
            daemonEpoch: 'e-1',
            hostname: 'MacBook Pro (M3 Pro)',
            daemonVersion: '0.1.0',
            ephemeral: false,
            capabilities: [],
            protocolVersion: 1,
            daemonOs: '',
            daemonArch: '',
            releaseChannel: '',
            installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
            updatable: false,
            updateBlockedReason: '',
            remoteUpdateAllowed: false,
            activeTurnCount: 0,
            runningTaskCount: 0,
            homeDir: '',
          },
          harnesses: [
            normalizeHarnessInfo({
              id: 'bamboo',
              kind: 'HARNESS_KIND_BAMBOO',
              displayName: 'BambooHarness',
              version: '内置核心',
              protocol: 'native',
              available: true,
              unavailableReason: '',
              capabilities: null,
            }),
            normalizeHarnessInfo({
              id: 'acp',
              kind: 'HARNESS_KIND_ACP',
              displayName: 'ACP',
              version: '',
              protocol: 'acp',
              available: true,
              unavailableReason: '',
              capabilities: null,
            }),
          ],
          error: null,
          connectedAtUnixMs: Date.now(),
        },
      });

      // 1. 欢迎态：无 <hr>，Provider 与 ModelConfig 合并为单一选项框触发器，底座带显示添加项目 + 技能（不重复显示设备主机），无上下文窗口水位
      const welcomeHtml = renderToStaticMarkup(
        React.createElement(ComposerBar, {
          mode: 'welcome',
          sessionId: null,
        }),
      );
      expect(welcomeHtml).toContain('data-slot="composer-floating-card"');
      expect(welcomeHtml).not.toContain('<hr');
      expect(welcomeHtml).toContain('data-slot="composer-plus-trigger"');
      expect(welcomeHtml).toContain('data-slot="composer-permission-trigger"');
      const plusPos = welcomeHtml.indexOf('data-slot="composer-plus-trigger"');
      const permPos = welcomeHtml.indexOf('data-slot="composer-permission-trigger"');
      expect(permPos).toBeGreaterThan(plusPos);
      expect(welcomeHtml).toContain('data-slot="session-context-strip"');
      expect(welcomeHtml).not.toContain('MacBook Pro (M3 Pro)');
      // design/0066：项目挂载与技能管理已统一收口至顶部 TitleBar，底栏不再重复渲染
      expect(welcomeHtml).not.toContain('data-slot="context-project-trigger"');
      expect(welcomeHtml).not.toContain('data-slot="session-skills-popover"');
      expect(welcomeHtml).not.toContain('data-slot="context-strip-window-trigger"');

      expect(welcomeHtml).not.toContain('data-slot="provider-selector-trigger"');
      const modelPos = welcomeHtml.indexOf('data-slot="model-config-trigger"');
      const sendPos = welcomeHtml.indexOf('data-slot="composer-send-btn"');
      expect(modelPos).toBeGreaterThan(permPos);
      expect(welcomeHtml).toContain('data-provider-id="bamboo"');
      expect(welcomeHtml).toContain('Bamboo');
      expect(sendPos).toBeGreaterThan(modelPos);

      // 2. 对话态：挂载 SessionSkillsPopover 且右侧展示上下文窗口水位（42% · 84.2k / 200k）
      useSessionStore.setState({
        activeSessionId: 'sess-chat-1',
        view: {
          ...useSessionStore.getState().view,
          session: {
            sessionId: 'sess-chat-1',
            title: '测试会话',
            workspaceRoot: '/repo/demo',
            effectiveCwd: '/repo/demo',
            worktreePath: '',
            worktreeBranch: '',
            harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
            harnessCapabilities: null,
            externalSessionId: '',
            instructionMeta: null,
            latestSeq: '1',
            activeTurnId: 'turn-1',
            turnStatus: 'TURN_STATUS_RUNNING',
            createdUnixMs: '0',
            updatedUnixMs: '0',
            modelProvider: '',
            modelId: 'gemini-3-pro',
            undoCount: 0,
            redoCount: 0,
            projectId: '',
            projectHash: '',
            mountedRepos: [],
            parentSessionId: '',
            subsessionDepth: 0,
            subsessionState: '',
            spawnPurpose: '',
            configOptions: [],
            tags: [],
            lastReadSeq: '0',
            pendingContextDeltaCount: 0,
            pinned: false,
            archivedUnixMs: '0',
            hasArchiveSnapshot: false,
            archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
            forkedFromSessionId: '',
            providerId: 'antigravity',
            controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
            spawnedBySessionId: '',
            controlUpdatedUnixMs: '0',
            activeSegmentId: '0',
            segmentCount: 0,
            pendingContinuationId: '',
            continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
            accountId: 'default',
            accountLabel: '',
            workspaceId: '',
            waitingForDecision: false,
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
            editDiff: null,
          },
          turnStatus: 'TURN_STATUS_RUNNING',
          contextWindow: {
            usedTokens: 84_200,
            maxTokens: 200_000,
            inputTokens: 70_000,
            outputTokens: 14_200,
            thoughtTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            compacted: false,
          },
          sessionUsage: {
            inputTokens: 70_000,
            outputTokens: 14_200,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: 0.18,
          },
        },
      });

      const chatHtml = renderToStaticMarkup(
        React.createElement(ComposerBar, {
          mode: 'chat',
          sessionId: 'sess-chat-1',
        }),
      );
      expect(chatHtml).not.toContain('<hr');
      expect(chatHtml).not.toContain('data-slot="session-skills-popover"');
      expect(chatHtml).toContain('data-slot="context-strip-window-trigger"');
      expect(chatHtml).toContain('42%');
      expect(chatHtml).toContain('84.2k / 200k');
      // design/0019 §5.6 / BUG 0045：输入栏严禁渲染「插入 / 排队」模式切换或自动排队徽章（统一收归设置页控制），最右侧按钮保持 size-7 对齐
      expect(chatHtml).not.toContain('data-slot="composer-running-mode-switch"');
      expect(chatHtml).not.toContain('data-slot="composer-mode-steer"');
      expect(chatHtml).not.toContain('data-slot="composer-mode-follow-up"');
      expect(chatHtml).not.toContain('data-slot="composer-local-queue-badge"');
      // BUG 0006：AI 运行且输入框为空时，停止按钮原地替换发送按钮，绝不并排出现两个按钮
      expect(chatHtml).toContain('data-slot="composer-interrupt-btn"');
      expect(chatHtml).toContain('size-7');
      expect(chatHtml).not.toContain('data-slot="composer-send-btn"');

      // BUG 0006：AI 运行期间输入可排队发送内容时，原地切回发送按钮且仍保持单槽位
      const chatRunningWithDraftHtml = renderToStaticMarkup(
        React.createElement(ComposerBar, {
          mode: 'chat',
          sessionId: 'sess-chat-1',
          draftMarkup: '请顺便检查下单测',
          onLocalQueueEnqueue: () => {},
        }),
      );
      expect(chatRunningWithDraftHtml).toContain('data-slot="composer-send-btn"');
      expect(chatRunningWithDraftHtml).not.toContain('data-slot="composer-interrupt-btn"');
    });

    it('正确对齐 common.proto 枚举值并支持 ACP ConfigOptions 水合与 thought_level 建会传参提取', () => {
      // 1. common.proto HarnessKind 枚举：2=ACP, 3=ANTIGRAVITY, 5=CLAUDE_CODE, 6=CODEX
      expect(toHarnessIconKind(2 as never)).toBe('HARNESS_KIND_ACP');
      expect(toHarnessIconKind(3 as never)).toBe('HARNESS_KIND_ANTIGRAVITY');
      expect(toHarnessIconKind(5 as never)).toBe('HARNESS_KIND_CLAUDE_CODE');
      expect(toHarnessIconKind(6 as never)).toBe('HARNESS_KIND_CODEX');
      expect(
        isBareAcpHarness({
          id: 'acp',
          kind: 2 as never,
          displayName: 'ACP',
        }),
      ).toBe(true);

      // 2. normalizeSessionSummary / normalizeSessionServerFrame 兼容 camelCase 与 snake_case config_options
      const summary = normalizeSessionSummary({
        sessionId: 'sess-gemini-1',
        harnessKind: 'HARNESS_KIND_ACP',
        config_options: [
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            kind: 'select',
            current_value: 'gemini-2.5-pro',
            choices: [{ value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: '旗舰推理' }],
          },
          {
            id: 'thought_level',
            name: 'Thinking Level',
            category: 'thought_level',
            kind: 'select',
            current_value: 'high',
            choices: [
              { value: 'low', label: 'Low' },
              { value: 'high', label: 'High' },
            ],
          },
        ],
      } as never);
      expect(summary.configOptions).toHaveLength(2);
      expect(summary.configOptions[1]?.currentValue).toBe('high');

      const normalizedFrame = normalizeSessionServerFrame({
        sessionId: 'sess-gemini-1',
        seq: '5',
        timestampUnixMs: '0',
        turnId: '',
        config_options_updated: {
          config_options: [
            {
              id: 'thought_level',
              category: 'thought_level',
              kind: 'select',
              current_value: 'medium',
            },
          ],
        },
      } as never);
      expect(normalizedFrame.event).toBe('configOptionsUpdated');
      expect(normalizedFrame.configOptionsUpdated?.configOptions[0]?.currentValue).toBe('medium');

      // 3. proto -> 前端三段式转换与 CreateSession harnessOptions 提取
      const converted = protoConfigOptionsToSessionConfigOptions(summary.configOptions);
      expect(converted.map((o) => o.category)).toEqual(['model', 'thought_level']);
      const createOpts = extractDraftCreateOptions(converted);
      expect(createOpts).toEqual({
        modelProvider: undefined,
        modelId: 'gemini-2.5-pro',
        harnessOptions: {
          effort: 'high',
        },
      });

      // 4. ComposerBar 在 chat 模式下水合 view.configOptions 并直接展示已选模型、思考深度标签与思考 Token 用量
      useSessionStore.setState({
        activeSessionId: 'sess-gemini-1',
        view: {
          ...useSessionStore.getState().view,
          session: summary,
          configOptions: summary.configOptions,
          turnStatus: 'TURN_STATUS_COMPLETED',
          contextWindow: {
            usedTokens: 1_950,
            maxTokens: 200_000,
            inputTokens: 1200,
            outputTokens: 350,
            thoughtTokens: 820,
            cacheReadTokens: 400,
            cacheWriteTokens: 0,
            compacted: false,
          },
          sessionUsage: {
            inputTokens: 1200,
            outputTokens: 350,
            cacheReadTokens: 400,
            cacheWriteTokens: 0,
            thoughtTokens: 820,
            costUsd: 0.012,
          },
        },
      });
      const hydratedHtml = renderToStaticMarkup(
        React.createElement(ComposerBar, {
          mode: 'chat',
          sessionId: 'sess-gemini-1',
        }),
      );
      expect(hydratedHtml).toContain('Gemini 2.5 Pro');
      expect(hydratedHtml).toContain('High');
      expect(hydratedHtml).toContain('思考 820');
      expect(hydratedHtml).toContain('1.9k / 200k');
    });
  });

  describe('Wave 3 对抗审查定点修复回归（H01 / H04 / H06 / H08 / M02 / M08 / M12 / M03）', () => {
    it('M02：彻底过滤 Daemon 真实探针元组 { id: acp, displayName: ACP (Agent Client Protocol) } 及保留 ID', () => {
      const realDaemonProbe: HarnessInfo__Output[] = [
        normalizeHarnessInfo({
          id: 'bamboo',
          kind: 'HARNESS_KIND_BAMBOO',
          displayName: 'Bamboo',
          version: '2.0.0',
          protocol: 'native',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'acp',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'ACP (Agent Client Protocol)',
          version: '0.20',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'generic-acp',
          kind: 'HARNESS_KIND_ACP',
          displayName: 'Custom Label But Reserved ID',
          version: '',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
        normalizeHarnessInfo({
          id: 'antigravity',
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          displayName: 'Antigravity',
          version: '1.5.21',
          protocol: 'acp',
          available: true,
          unavailableReason: '',
          capabilities: null,
        }),
      ];

      expect(isBareAcpHarness(realDaemonProbe[1]!)).toBe(true);
      expect(isBareAcpHarness(realDaemonProbe[2]!)).toBe(true);
      expect(isBareAcpHarness(realDaemonProbe[3]!)).toBe(false);

      const visible = filterVisibleProviders(realDaemonProbe);
      expect(visible.map((h) => h.id)).toEqual(['bamboo', 'antigravity']);

      const catalog = buildProviderCatalog(realDaemonProbe);
      expect(catalog.map((p) => p.providerId)).toEqual(['bamboo', 'antigravity']);
    });

    it('H01：SessionContextStrip 不再重复展示执行主机（由 Sidebar 统一承担设备显示）', () => {
      useConnectionStore.setState({
        activeNodeId: 'node-real',
        nodes: [
          {
            nodeId: 'node-real',
            label: 'MacBook Pro (Real)',
            mode: 'persistent',
            transportLabel: 'Local UDS',
            endpointAddress: '/tmp/real.sock',
            status: 'connected',
            connectedAtUnixMs: Date.now(),
          },
          {
            nodeId: 'node-other',
            label: 'Remote Devbox',
            mode: 'remote',
            transportLabel: 'Connect HTTPS',
            endpointAddress: 'https://devbox.local',
            status: 'disconnected',
            connectedAtUnixMs: null,
          },
        ],
        connection: {
          status: 'connected',
          mode: 'persistent',
          transportLabel: 'Local UDS',
          endpointAddress: '/tmp/real.sock',
          clientId: 'c-1',
          handshake: {
            daemonId: 'node-real',
            daemonEpoch: 'e-1',
            hostname: 'MacBook Pro (Real)',
            daemonVersion: '0.1.0',
            ephemeral: false,
            capabilities: [],
            protocolVersion: 1,
            daemonOs: '',
            daemonArch: '',
            releaseChannel: '',
            installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
            updatable: false,
            updateBlockedReason: '',
            remoteUpdateAllowed: false,
            activeTurnCount: 0,
            runningTaskCount: 0,
            homeDir: '',
          },
          harnesses: [],
          error: null,
          connectedAtUnixMs: Date.now(),
        },
      });

      // 对话态与欢迎态均不再重复渲染设备主机徽标或切换入口
      const chatStripHtml = renderToStaticMarkup(
        React.createElement(SessionContextStrip, {
          mode: 'chat',
          sessionId: 'sess-h01',
        }),
      );
      expect(chatStripHtml).not.toContain('data-slot="context-strip-host-readonly"');
      expect(chatStripHtml).not.toContain('data-slot="context-strip-host-trigger"');
      expect(chatStripHtml).not.toContain('MacBook Pro (Real)');
      expect(chatStripHtml).not.toContain('data-slot="context-project-trigger"');
      expect(chatStripHtml).toContain('data-slot="context-strip-left"');

      const welcomeStripHtml = renderToStaticMarkup(
        React.createElement(SessionContextStrip, {
          mode: 'welcome',
          sessionId: null,
        }),
      );
      expect(welcomeStripHtml).not.toContain('data-slot="context-strip-host-trigger"');
      expect(welcomeStripHtml).not.toContain('data-slot="context-strip-host-readonly"');
      expect(welcomeStripHtml).not.toContain('MacBook Pro (Real)');
      expect(welcomeStripHtml).not.toContain('Remote Devbox');
      expect(welcomeStripHtml).not.toContain('data-slot="context-project-trigger"');
      expect(welcomeStripHtml).toContain('data-slot="context-strip-left"');
    });

    it('H04：对话态模型选择器按 session.modelId 初始化且未显式切换时不向 submitTurn 发送模型覆盖', async () => {
      const bambooOptions = buildBambooConfigOptionsFromSummary({
        mergeSteering: false,
        mergeFollowUp: false,
        archiveSupported: false,
        archivePreviewSupported: false,
        archiveSnapshotRetentionDays: 30,
        autoArchiveIdleDays: 0,
        archivedWorktreeMaxCount: 0,
        archivedWorktreeTtlDays: 0,
        bambooAssistanceSupported: false,
        supportedPlatformCapabilities: [],
        defaultProvider: 'anthropic',
        defaultModel: 'claude-sonnet-4-5',
        defaultThinkingLevel: 'medium',
        directListenAddr: '',
        directEnabled: false,
        directCertSha256: '',
        directAuthConfigured: false,
        hubEndpoint: '',
        hubAuthConfigured: false,
        socketPath: '',
        globalInstruction: null,
        bambooCapabilities: null,
        updateChannel: '',
        allowRemoteUpdate: false,
        maxRollbackCheckpoints: 20,
        allowBrowserInternalCookies: false,
        browserUseAllowedDomains: null,
        computerUseAllowedApps: null,
        harnesses: [],
        providers: [
          {
            providerId: 'anthropic',
            displayName: 'Anthropic',
            presetId: 'anthropic',
            authOptional: false,
            authHint: 'sk-••••1234',
            customHeaderKeys: [],
            baseUrl: '',
            api: 'anthropic',
            authConfigured: true,
            authType: 'api_key',
            authExpiresUnixMs: '0',
            models: [
              {
                id: 'claude-sonnet-4-5',
                name: 'Claude Sonnet 4.5',
                reasoning: true,
                input: ['text'],
                contextWindow: '200000',
                maxTokens: '8192',
                cost: null,
                api: '',
                baseUrl: '',
                output: [],
                attachment: false,
                toolCall: false,
                structuredOutput: false,
                reasoningEfforts: [],
                inputLimit: '0',
                status: '',
                canonicalId: '',
                catalogRef: '',
                matchSource: '',
                cachedContextWindow: '0',
              },
            ],
          },
          {
            providerId: 'openai',
            displayName: 'OpenAI',
            presetId: 'openai',
            authOptional: false,
            authHint: 'sk-••••5678',
            customHeaderKeys: [],
            baseUrl: '',
            api: 'openai',
            authConfigured: true,
            authType: 'api_key',
            authExpiresUnixMs: '0',
            models: [
              {
                id: 'gpt-5-1',
                name: 'GPT-5.1',
                reasoning: true,
                input: ['text'],
                contextWindow: '400000',
                maxTokens: '16384',
                cost: null,
                api: '',
                baseUrl: '',
                output: [],
                attachment: false,
                toolCall: false,
                structuredOutput: false,
                reasoningEfforts: [],
                inputLimit: '0',
                status: '',
                canonicalId: '',
                catalogRef: '',
                matchSource: '',
                cachedContextWindow: '0',
              },
            ],
          },
        ],
        customAcpProviders: [],
        locale: '',
      });

      // 1. 绑定已有会话模型 openai/gpt-5-1，不应被节点默认 claude-sonnet-4-5 覆盖
      const bound = bindSessionModelToConfigOptions(bambooOptions, 'openai', 'gpt-5-1');
      expect(bound.find((o) => o.category === 'model')?.currentValue).toBe('openai::gpt-5-1');
      expect(formatModelTriggerSummary(bound).model).toBe('GPT-5.1');

      // 2. 会话绑定了目录外的历史模型时，补充只读绑定项而不回退为节点默认
      const boundLegacy = bindSessionModelToConfigOptions(bambooOptions, 'legacy', 'custom-v1');
      expect(boundLegacy.find((o) => o.category === 'model')?.currentValue).toBe('legacy::custom-v1');
      expect(formatModelTriggerSummary(boundLegacy).model).toBe('custom-v1');

      // 3. useComposerSubmit：未显式切换模型时 submitTurn 省略 modelProvider/modelId；显式切换时才传递
      const sendCommandMock = vi.fn(async () => ({
        status: 'COMMAND_ACK_STATUS_ACCEPTED',
        message: '',
        clientCmdId: 'cmd-1',
        turnId: 'turn-1',
      }));
      useSessionStore.setState({ sendCommand: sendCommandMock as never, sendingCommand: false });

      const runSubmitOnce = async (
        opts: Omit<UseComposerSubmitOptions, 'capabilitySummary' | 'closePopovers'>,
      ): Promise<ComposerSubmitOutcome> => {
        let captured: UseComposerSubmitResult | null = null;
        function Harness() {
          captured = useComposerSubmit({
            ...opts,
            capabilitySummary: evaluateHarnessCapabilities(null),
            closePopovers: () => {},
          });
          return null;
        }
        renderToStaticMarkup(React.createElement(Harness));
        return captured!.handleSubmit();
      };

      const setDraftWithSync = vi.fn();
      const outcomeNoOverride = await runSubmitOnce({
        draftMarkup: '继续分析',
        setDraftWithSync,
        effectiveSessionId: 'sess-bamboo-1',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        selectedModelProvider: 'anthropic',
        selectedModelId: 'claude-sonnet-4-5',
        includeModelOverrideInTurn: false,
        isTurnRunning: false,
      });
      expect(outcomeNoOverride).toBe('sent');
      expect(sendCommandMock).toHaveBeenLastCalledWith({
        sessionId: 'sess-bamboo-1',
        clientCmdId: expect.any(String),
        deliverTurn: {
          intent: 'DELIVERY_INTENT_AUTO',
          content: {
            prompt: '继续分析',
            mentions: [],
          },
        },
      });

      const outcomeWithOverride = await runSubmitOnce({
        draftMarkup: '切换模型再分析',
        setDraftWithSync,
        effectiveSessionId: 'sess-bamboo-1',
        effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        selectedModelProvider: 'openai',
        selectedModelId: 'gpt-5-1',
        includeModelOverrideInTurn: true,
        isTurnRunning: false,
      });
      expect(outcomeWithOverride).toBe('sent');
      expect(sendCommandMock).toHaveBeenLastCalledWith({
        sessionId: 'sess-bamboo-1',
        clientCmdId: expect.any(String),
        deliverTurn: {
          intent: 'DELIVERY_INTENT_AUTO',
          content: {
            prompt: '切换模型再分析',
            mentions: [],
            modelProvider: 'openai',
            modelId: 'gpt-5-1',
          },
        },
      });

      const switchDraft = {
        draftMarkup: '切换完成后发送', setDraftWithSync,
        effectiveSessionId: 'sess-bamboo-1', effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO' as const, isTurnRunning: false,
      };
      useSessionStore.setState({ sendingCommand: true });
      setDraftWithSync.mockClear();
      sendCommandMock.mockClear();
      let confirm!: (pair: { modelProvider: string; modelId: string }) => void;
      const pending = runSubmitOnce({
        ...switchDraft,
        pendingModelSwitch: new Promise((resolve) => { confirm = resolve; }),
      });
      expect(sendCommandMock).not.toHaveBeenCalled();
      expect(setDraftWithSync).not.toHaveBeenCalled();
      confirm({ modelProvider: 'foo', modelId: 'foo/bar' });
      expect(await pending).toBe('sent');
      expect(sendCommandMock).toHaveBeenCalledWith(expect.objectContaining({
        deliverTurn: expect.objectContaining({
          content: expect.objectContaining({ modelProvider: 'foo', modelId: 'foo/bar' }),
        }),
      }));
      setDraftWithSync.mockClear();
      sendCommandMock.mockClear();
      expect(await runSubmitOnce({
        ...switchDraft, pendingModelSwitch: Promise.reject(new Error('拒绝切换')),
      })).toBe('failed');
      expect(sendCommandMock).not.toHaveBeenCalled();
      expect(setDraftWithSync).not.toHaveBeenCalled();
      useSessionStore.setState({ sendingCommand: false });
    });

    it('H06 & H08 & BUG 0135：异步乐观发送失败无损回滚原草稿、并发重复提交返回 skipped 且严禁清稿', async () => {
      const sendCommandFail = vi.fn(async () => {
        throw new Error('network reset');
      });
      useSessionStore.setState({
        activeSessionId: 'sess-fail-1',
        sendCommand: sendCommandFail as never,
        getCommandResult: vi.fn().mockResolvedValue({ found: false }) as never,
        sendingCommand: false,
      });

      const syncCalls: Array<{ markup: string; sid?: string | null }> = [];
      let currentDraft = '待恢复的草稿 {{ref:file:a.ts|a.ts}}';
      let submitHandle: UseComposerSubmitResult | null = null;
      function SubmitProbe(props: {
        draftMarkup: string;
        sessionId: string | null;
        onSubmitDraft?: UseComposerSubmitOptions['onSubmitDraft'];
      }) {
        submitHandle = useComposerSubmit({
          draftMarkup: props.draftMarkup,
          setDraftWithSync: (next, sid) => {
            currentDraft = next;
            syncCalls.push({ markup: next, sid });
          },
          onRestoreSubmittedDraft: (backup) => {
            if (currentDraft.trim().length > 0) return false;
            currentDraft = backup.markup;
            syncCalls.push({ markup: backup.markup, sid: props.sessionId });
            return true;
          },
          effectiveSessionId: props.sessionId,
          effectiveWorkspaceRoot: '/repo',
          effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
          isTurnRunning: false,
          capabilitySummary: evaluateHarnessCapabilities(null),
          closePopovers: () => {},
          onSubmitDraft: props.onSubmitDraft,
        });
        return null;
      }

      renderToStaticMarkup(
        React.createElement(SubmitProbe, {
          draftMarkup: currentDraft,
          sessionId: 'sess-fail-1',
        }),
      );
      const failOutcome = await submitHandle!.handleSubmit();
      expect(failOutcome).toBe('sent');
      await vi.waitFor(() => {
        expect(syncCalls).toEqual([
          { markup: '', sid: 'sess-fail-1' },
          { markup: '待恢复的草稿 {{ref:file:a.ts|a.ts}}', sid: 'sess-fail-1' },
        ]);
      });

      // H08：并发重复按 Enter 时第二次命中提交锁返回 'skipped'，且 onSubmitDraft 返回 'skipped' 时严禁清稿
      syncCalls.length = 0;
      let resolveDraft!: (val: ComposerSubmitOutcome) => void;
      const onSubmitDraft = vi.fn(
        () =>
          new Promise<ComposerSubmitOutcome>((resolve) => {
            resolveDraft = resolve;
          }),
      );
      renderToStaticMarkup(
        React.createElement(SubmitProbe, {
          draftMarkup: '不要清空我',
          sessionId: null,
          onSubmitDraft,
        }),
      );
      const firstPromise = submitHandle!.handleSubmit();
      const secondOutcome = await submitHandle!.handleSubmit();
      expect(secondOutcome).toBe('skipped');
      expect(onSubmitDraft).toHaveBeenCalledTimes(1);
      expect(syncCalls).toHaveLength(0);

      resolveDraft('skipped');
      const firstOutcome = await firstPromise;
      expect(firstOutcome).toBe('skipped');
      expect(syncCalls).toHaveLength(0);
    });

    it('M08：中文 IME 合成态守卫（isComposing / keyCode 229 / Process）优先拦截键盘事件', () => {
      expect(
        isImeComposingKeyEvent(true, {
          key: 'Enter',
          keyCode: 13,
          nativeEvent: { isComposing: false } as KeyboardEvent,
        }),
      ).toBe(true);
      expect(
        isImeComposingKeyEvent(false, {
          key: 'Enter',
          keyCode: 13,
          nativeEvent: { isComposing: true } as KeyboardEvent,
        }),
      ).toBe(true);
      expect(
        isImeComposingKeyEvent(false, {
          key: 'Process',
          keyCode: 229,
          nativeEvent: { isComposing: false, keyCode: 229 } as KeyboardEvent,
        }),
      ).toBe(true);
      expect(
        isImeComposingKeyEvent(false, {
          key: 'Enter',
          keyCode: 13,
          nativeEvent: { isComposing: false, keyCode: 13 } as KeyboardEvent,
        }),
      ).toBe(false);
    });

    it('M03 & H08：BrowserSection 渲染并绑定公网链接自动预览持久化开关，WelcomeStage 渲染零异常', async () => {
      const router = createVerdorRouter(undefined, {
        history: createMemoryHistory({ initialEntries: ['/connect'] }),
      });
      await router.load();

      useUiStore.setState({ webPreviewEnabled: true, webLinkPreviewEnabled: true });
      const enabledHtml = renderToStaticMarkup(
        React.createElement(RouterContextProvider, {
          router,
          children: React.createElement(BrowserSection),
        }),
      );
      expect(enabledHtml).toContain('自动预览公网链接');
      expect(enabledHtml).toContain('data-slot="settings-web-preview-switch"');
      expect(enabledHtml).toContain('aria-checked="true"');

      useUiStore.setState({ webPreviewEnabled: false, webLinkPreviewEnabled: false });
      const disabledHtml = renderToStaticMarkup(
        React.createElement(RouterContextProvider, {
          router,
          children: React.createElement(BrowserSection),
        }),
      );
      expect(disabledHtml).toContain('data-slot="settings-web-preview-switch"');
      expect(disabledHtml).toContain('aria-checked="false"');

      const welcomeStageHtml = renderToStaticMarkup(
        React.createElement(RouterContextProvider, {
          router,
          children: React.createElement(WelcomeStage),
        }),
      );
      expect(welcomeStageHtml).toContain('data-slot="welcome-stage"');
      expect(welcomeStageHtml).toContain('data-slot="composer-floating-card"');
    });

    it('BUG 0009：执行权限入口已拆出至 + 按钮旁，且 ModelConfigPopover 不再承载执行权限区块', () => {
      const resolvedDefault = resolvePermissionModeOption([]);
      expect(resolvedDefault.id).toBe('mode');
      expect(resolvedDefault.choices?.map((c) => c.value)).toEqual(['default', 'yolo']);

      const yoloActive = resolvePermissionModeOption([
        {
          id: 'mode',
          name: '执行权限',
          category: 'mode',
          kind: 'select',
          currentValue: 'yolo',
          choices: [
            { value: 'default', label: '按需确认' },
            { value: 'accept-edits', label: '自动编辑' },
          ],
        },
      ]);
      expect(yoloActive.choices?.some((c) => c.value === 'yolo')).toBe(true);

      const permTriggerHtml = renderToStaticMarkup(
        React.createElement(PermissionModePopover, {
          mode: 'chat',
          sessionId: 'sess-perm-1',
          providerId: 'claude-code',
          configOptions: [yoloActive],
        }),
      );
      expect(permTriggerHtml).toContain('data-slot="composer-permission-trigger"');
      expect(permTriggerHtml).toContain('data-permission-mode="yolo"');
      expect(permTriggerHtml).toContain('data-permission-tone="yolo"');
      expect(permTriggerHtml).toContain('完全权限');
      expect(permTriggerHtml).not.toContain('(YOLO)');

      const providerEntry: NamedProviderEntry = {
        providerId: 'claude-code',
        displayName: 'Claude Code',
        transportLabel: 'stream-json',
        harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
        available: true,
        authStatus: 'ready',
        usesCoreModelCatalog: false,
        summary: 'Claude Code',
        capabilities: {
          supportsDynamicConfig: true,
          supportsPlan: true,
          supportsElicitation: false,
          supportsMultimodalImage: true,
          supportsSlashCommands: true,
          supportsSteer: false,
          supportsFollowUp: false,
          supportsCheckpointUndo: false,
          supportsSessionResume: true,
          supportsStreaming: true,
          supportsToolApproval: true,
          supportsModelCatalog: false,
          supportsSkillIsolation: false,
          supportsMcpOverride: false,
        },
        configOptions: [yoloActive],
      };

      const modelPopoverHtml = renderToStaticMarkup(
        React.createElement(ModelConfigPopover, {
          mode: 'chat',
          sessionId: 'sess-perm-1',
          provider: providerEntry,
          configOptions: [yoloActive],
          defaultOpen: true,
        }),
      );
      expect(modelPopoverHtml).not.toContain('data-slot="model-config-section-permissions"');
      expect(modelPopoverHtml).not.toContain('data-slot="permission-mode-btn"');
    });

    it('BUG 0023：stripDuplicateModelProviderPrefix 与 bindSessionModelToConfigOptions 兼容 Pi 复合模型格式', () => {
      expect(stripDuplicateModelProviderPrefix('xlf-minimax/minimax-m4', 'xlf-minimax')).toBe(
        'minimax-m4',
      );
      expect(
        stripDuplicateModelProviderPrefix('xlf-minimax/xlf-minimax/minimax-m4', 'XLF-MiniMax'),
      ).toBe('minimax-m4');
      // 保留跨供应方模型的内置路径段（如 OpenRouter 下的 anthropic/claude-3.5-sonnet）
      expect(
        stripDuplicateModelProviderPrefix('anthropic/claude-3.5-sonnet', 'openrouter'),
      ).toBe('anthropic/claude-3.5-sonnet');
      expect(
        stripDuplicateModelProviderPrefix(
          'openrouter/anthropic/claude-3.5-sonnet',
          'openrouter',
        ),
      ).toBe('anthropic/claude-3.5-sonnet');

      const piOptions: SessionConfigOption[] = [
        {
          id: 'model',
          name: '模型',
          category: 'model',
          kind: 'select',
          currentValue: 'anthropic/claude-sonnet-4-5',
          choices: [
            { value: 'anthropic/claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
            { value: 'xlf-minimax/minimax-m4', label: 'MiniMax M4' },
          ],
        },
      ];
      const bound = bindSessionModelToConfigOptions(piOptions, 'xlf-minimax', 'minimax-m4');
      expect(bound[0]?.currentValue).toBe('xlf-minimax/minimax-m4');
      expect(bound[0]?.choices).toHaveLength(2);
      expect(bound[0]?.choices?.some((c) => c.value === 'xlf-minimax::minimax-m4')).toBe(false);
    });
  });
});
