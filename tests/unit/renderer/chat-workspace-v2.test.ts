import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadPersistedLocalQueue,
  savePersistedLocalQueue,
  type LocalQueueStorageAdapter,
  type PersistedLocalQueueItem,
} from '@shared/types/index';
import {
  ACTIVITY_VERB_LABELS,
  classifyActivityStep,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  AuthGuideCard,
  ElicitationDock,
  LocalQueueBar,
  extractElicitationDisplayHost,
  openExternalBrowserUrl,
  removePersistedLocalQueueItem,
  tryOpenElicitationExternalUrl,
  type ElicitationRequest,
} from '@/features/approval/index';
import {
  AssistantProse,
  FloatingPlanListContent,
  FloatingPlanPill,
  MessageTurn,
  TimelineStep,
  buildPendingAuthSnapshot,
  extractPatchFromToolCall,
  extractSessionPlanEntries,
  isCompactToolCall,
  resolveLastTurnTerminalStatus,
  type FloatingPlanEntry,
} from '@/features/chat-timeline/index';
import { useUiStore } from '@/stores/ui.store';

function createMemoryStorage(): LocalQueueStorageAdapter {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function makeToolItem(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
  return {
    id: 'tool-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: 'call-1',
    toolName: 'read_file',
    inputJson: JSON.stringify({ file_path: 'src/renderer/app/WelcomeStage.tsx' }),
    output: 'export function WelcomeStage() {}',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1_700_000_000_000,
    activity: {
      verb: 'read',
      verbLabel: ACTIVITY_VERB_LABELS.read,
      target: 'src/renderer/app/WelcomeStage.tsx',
      filePath: 'src/renderer/app/WelcomeStage.tsx',
    },
    ...overrides,
  };
}

describe('Wave 2 · ChatWorkspace v2 (design/0019)', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  describe('1. FloatingPlanPill 进度计数、提取器与 Popover 展开', () => {
    const sampleEntries: FloatingPlanEntry[] = [
      { id: 'p1', content: '核对 HoverCard 与三段式 Label 契约', status: 'completed' },
      { id: 'p2', content: '落地顶部悬浮计划胶囊与右侧 HoverCard', status: 'in_progress' },
      { id: 'p3', content: '跑通全量单测与双栖构建门禁', status: 'pending' },
    ];

    it('渲染单行悬浮胶囊进度计数与当前步骤摘要，全部完成切换对勾图标', () => {
      const runningHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: sampleEntries }),
      );
      expect(runningHtml).toContain('data-slot="floating-plan-pill-container"');
      expect(runningHtml).toContain('data-slot="floating-plan-pill"');
      expect(runningHtml).toContain('data-slot="plan-running-dot"');
      expect(runningHtml).toContain('计划');
      expect(runningHtml).toContain('落地顶部悬浮计划胶囊与右侧 HoverCard');
      expect(runningHtml).toContain('1/3');

      const allDoneEntries = sampleEntries.map((e) => ({ ...e, status: 'completed' as const }));
      const doneHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: allDoneEntries }),
      );
      expect(doneHtml).toContain('data-plan-completed="true"');
      expect(doneHtml).toContain('data-slot="plan-all-done-icon"');
      expect(doneHtml).toContain('3/3');

      // 空计划条目不渲染任何占位节点
      const emptyHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: [] }),
      );
      expect(emptyHtml).toBe('');
    });

    it('受控展开态渲染完整步骤清单（完成划除 / 进行中高亮 / 待办），并可从会话工具载荷提取计划', () => {
      const openHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: sampleEntries, open: true }),
      );
      expect(openHtml).toContain('data-slot="floating-plan-pill"');
      expect(openHtml).toContain('data-plan-open="true"');
      expect(openHtml).toContain('rotate-180');

      const listHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanListContent, {
          entries: sampleEntries,
          doneCount: 1,
          totalCount: 3,
          allDone: false,
        }),
      );
      expect(listHtml).toContain('data-slot="floating-plan-list-content"');
      expect(listHtml).toContain('data-step-status="completed"');
      expect(listHtml).toContain('line-through');
      expect(listHtml).toContain('data-step-status="in_progress"');
      expect(listHtml).toContain('data-step-status="pending"');
      expect(listHtml).toContain('执行计划');

      // 从真实会话时间轴 update_plan 工具中提取最新一次全量覆盖快照
      const planTool = makeToolItem({
        id: 'tool-plan-2',
        toolName: 'update_plan',
        inputJson: JSON.stringify({
          entries: [
            { content: '步骤一', status: 'completed' },
            { content: '步骤二', status: 'in_progress' },
          ],
        }),
        output: '',
        activity: {
          verb: 'tool',
          verbLabel: ACTIVITY_VERB_LABELS.tool,
          target: 'update_plan',
        },
      });
      const extracted = extractSessionPlanEntries([makeToolItem(), planTool]);
      expect(extracted).toHaveLength(2);
      expect(extracted[0]).toMatchObject({ content: '步骤一', status: 'completed' });
      expect(extracted[1]).toMatchObject({ content: '步骤二', status: 'in_progress' });

      // M06：当最新计划事件显式给出空列表 [] 时立即停止向前扫描并返回 []，绝不回显旧计划
      const clearedPlanTool = makeToolItem({
        id: 'tool-plan-3',
        toolName: 'update_plan',
        inputJson: JSON.stringify({ entries: [] }),
        output: '',
        activity: {
          verb: 'tool',
          verbLabel: ACTIVITY_VERB_LABELS.tool,
          target: 'update_plan',
        },
      });
      expect(extractSessionPlanEntries([planTool, clearedPlanTool])).toEqual([]);

      // M06：兼容解析 plan_update 纯文本任务行
      const textPlanTool = makeToolItem({
        id: 'tool-plan-4',
        toolName: 'plan_update',
        inputJson: '',
        output: '- [x] 完成调研\n- [-] 修复缺陷\n- [ ] 跑通门禁',
        activity: {
          verb: 'tool',
          verbLabel: ACTIVITY_VERB_LABELS.tool,
          target: 'plan_update',
        },
      });
      const fromText = extractSessionPlanEntries([textPlanTool]);
      expect(fromText).toHaveLength(3);
      expect(fromText.map((e) => e.status)).toEqual(['completed', 'in_progress', 'pending']);

      // Antigravity update_steps（含 default_api:update_steps 与 ACP Title "Run update_steps"）五态提取与展示
      const agyStepTool = makeToolItem({
        id: 'tool-agy-steps-1',
        toolName: 'update_steps',
        inputJson: JSON.stringify({
          steps: [
            { title: '排查 agy 协议帧', status: 'done' },
            { title: '接入步骤识别', status: 'in_progress' },
            { title: '补充单测', status: 'in_progress' },
            { title: '忽略无关分支', status: 'skipped' },
            { title: '检查失败态', status: 'failed' },
          ],
        }),
        output: '',
        activity: classifyActivityStep(
          'update_steps',
          JSON.stringify({
            steps: [
              { title: '排查 agy 协议帧', status: 'done' },
              { title: '接入步骤识别', status: 'in_progress' },
              { title: '补充单测', status: 'in_progress' },
              { title: '忽略无关分支', status: 'skipped' },
              { title: '检查失败态', status: 'failed' },
            ],
          }),
        ),
      });
      expect(agyStepTool.activity.target).toBe('更新执行计划 · 1/4');
      const agyEntries = extractSessionPlanEntries([agyStepTool]);
      expect(agyEntries.map((e) => ({ content: e.content, status: e.status }))).toEqual([
        { content: '排查 agy 协议帧', status: 'completed' },
        { content: '接入步骤识别', status: 'in_progress' },
        { content: '补充单测', status: 'in_progress' },
        { content: '忽略无关分支', status: 'skipped' },
        { content: '检查失败态', status: 'failed' },
      ]);
      const agyPillHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: agyEntries }),
      );
      expect(agyPillHtml).toContain('接入步骤识别 · 等 2 项进行中');
      expect(agyPillHtml).toContain('1/4');

      // ACP Title 回退形式 "Run update_steps" 与系统通知 plan_update 同样可提取
      const agyTitleStepTool = makeToolItem({
        id: 'tool-agy-steps-2',
        toolName: 'Run update_steps',
        inputJson: JSON.stringify({
          steps: [
            { title: '步骤 A', status: 'done' },
            { title: '步骤 B', status: 'skipped' },
          ],
        }),
        output: '',
      });
      const agyDoneEntries = extractSessionPlanEntries([agyTitleStepTool]);
      expect(agyDoneEntries.map((e) => e.status)).toEqual(['completed', 'skipped']);
      const agyDonePillHtml = renderToStaticMarkup(
        React.createElement(FloatingPlanPill, { entries: agyDoneEntries }),
      );
      expect(agyDonePillHtml).toContain('data-plan-completed="true"');
      expect(agyDonePillHtml).toContain('1/1');

      const acpNoticeEntries = extractSessionPlanEntries([
        {
          id: 'notice-plan-1',
          kind: 'system',
          turnId: 'turn-1',
          text: '[info] [completed] 第一步\n[in_progress] 第二步',
          noticeCode: 'plan_update',
          noticeFallbackMessage: '[completed] 第一步\n[in_progress] 第二步',
          timestampUnixMs: 1_765_000_005_000,
        },
      ]);
      expect(acpNoticeEntries.map((e) => ({ content: e.content, status: e.status }))).toEqual([
        { content: '第一步', status: 'completed' },
        { content: '第二步', status: 'in_progress' },
      ]);
    });
  });

  describe('2. TimelineStep 去展开化、右侧优先 HoverCard 与静态 compact', () => {
    it('read 与 edit 节点无行内折叠展开按钮，接入 defaultSide="right" LinkHoverCard 与 DiffFlipCounter', () => {
      const readStep = makeToolItem();
      const readHtml = renderToStaticMarkup(
        React.createElement(TimelineStep, {
          step: { kind: 'tool_call', item: readStep },
          showConnector: true,
          enterDelayMs: null,
        }),
      );
      expect(readHtml).toContain('data-step-verb="read"');
      expect(readHtml).toContain('data-step-expandable="false"');
      expect(readHtml).not.toContain('aria-expanded=');
      expect(readHtml).toContain('data-default-side="right"');
      expect(readHtml).toContain('data-default-align="start"');

      const patchText = [
        '--- a/src/renderer/features/composer/ComposerBar.tsx',
        '+++ b/src/renderer/features/composer/ComposerBar.tsx',
        '@@ -10,2 +10,2 @@',
        '-const oldVal = 1;',
        '+const newVal = 2;',
      ].join('\n');

      const editStep = makeToolItem({
        id: 'tool-edit-1',
        toolName: 'edit_file',
        output: patchText,
        diffStats: { added: 18, removed: 5 },
        activity: {
          verb: 'edit',
          verbLabel: ACTIVITY_VERB_LABELS.edit,
          target: 'src/renderer/features/composer/ComposerBar.tsx',
          filePath: 'src/renderer/features/composer/ComposerBar.tsx',
          diffStats: { added: 18, removed: 5 },
        },
      });
      expect(extractPatchFromToolCall(editStep)).toContain('@@ -10,2 +10,2 @@');

      const editHtml = renderToStaticMarkup(
        React.createElement(TimelineStep, {
          step: { kind: 'tool_call', item: editStep },
          showConnector: false,
          enterDelayMs: null,
        }),
      );
      expect(editHtml).toContain('data-step-verb="edit"');
      expect(editHtml).toContain('data-step-expandable="false"');
      expect(editHtml).not.toContain('aria-expanded=');
      expect(editHtml).toContain('data-default-side="right"');
      expect(editHtml).toContain('data-slot="diff-flip-counter"');
      expect(editHtml).toContain('+18');
      expect(editHtml).toContain('-5');
      // 静止态 DiffFlipCounter 仅渲染纯 flip-num，无 anim-up/down 残留
      expect(editHtml).toContain('class="flip-num"');
      expect(editHtml).not.toContain('anim-up-in');
    });

    it('compact 上下文压缩节点固化为静态单行，无折叠按钮与展开箭头', () => {
      const compactTool = makeToolItem({
        id: 'tool-compact-1',
        toolName: 'compact_context',
        output: '释出 41k tokens',
        activity: {
          verb: 'tool',
          verbLabel: { active: '压缩上下文中', done: '已压缩上下文' },
          target: '释出 41k tokens',
        },
      });
      expect(isCompactToolCall(compactTool)).toBe(true);

      const compactHtml = renderToStaticMarkup(
        React.createElement(TimelineStep, {
          step: { kind: 'tool_call', item: compactTool },
          showConnector: true,
          enterDelayMs: null,
        }),
      );
      expect(compactHtml).toContain('data-step-verb="compact"');
      expect(compactHtml).toContain('data-step-expandable="false"');
      expect(compactHtml).toContain('已压缩上下文');
      expect(compactHtml).toContain('释出 41k tokens');
      expect(compactHtml).not.toContain('<button');
      expect(compactHtml).not.toContain('aria-expanded=');
    });
  });

  describe('3. AssistantProse 单一完整流式渲染（M14）与 MessageTurn {{ref:...}} 行内 Label', () => {
    it('流式模式保持单一连续 Streamdown（保留四空格缩进代码块语义）并启用逐词流式动画，历史态零流式动画', () => {
      const indentedCodeMarkdown = [
        '前置说明段落：',
        '',
        '    const preservedIndent = 42;',
        '    export default preservedIndent;',
        '',
        '尾部链接 [幽篁文档](https://verdor.dev/docs)',
      ].join('\n');

      const streamingHtml = renderToStaticMarkup(
        React.createElement(AssistantProse, { text: indentedCodeMarkdown, isStreaming: true }),
      );
      expect(streamingHtml).toContain('data-slot="assistant-prose"');
      expect(streamingHtml).toContain('data-streaming="true"');
      expect(streamingHtml).toContain('data-md-streaming="true"');
      expect(streamingHtml).toContain('data-sd-animate');
      // 关键断言（M14）：四空格缩进代码块完整保留（路由为代码块或 <pre>），不被 .trim() 剥离破坏
      expect(streamingHtml).toMatch(/data-slot="code-block"|<pre/);
      expect(streamingHtml).toContain('const preservedIndent = 42;');

      const staticHtml = renderToStaticMarkup(
        React.createElement(AssistantProse, { text: indentedCodeMarkdown, isStreaming: false }),
      );
      expect(staticHtml).toContain('data-md-streaming="false"');
      expect(staticHtml).not.toContain('data-sd-animate');
      expect(staticHtml).not.toContain('data-streaming="true"');
      expect(staticHtml).toContain('const preservedIndent = 42;');
    });

    it('0063 · 仅当前回合末段的最后一次思考处于进行态', () => {
      const thought = { id: 'thinking-default', turnId: 't', kind: 'thinking' as const, timestampUnixMs: 1, text: '分析' };
      const reply = { ...thought, kind: 'assistant' as const, id: 'reply', text: '已收到' };
      const turn: TimelineTurn = {
        turnId: 't', status: 'running', startedUnixMs: 1,
        items: [{ ...thought, id: 'first' }, reply, thought, { ...thought, text: '继续' }],
      };
      const render = (current: TimelineTurn, isActiveTurn: boolean) =>
        renderToStaticMarkup(React.createElement(MessageTurn, { turn: current, isActiveTurn }));
      const html = render(turn, true);
      expect(html.match(/>思考中</g)).toHaveLength(1);
      expect(html.match(/>已思考</g)).toHaveLength(2);
      expect(render({ ...turn, items: [...turn.items, { ...reply, id: 'last' }] }, true)).not.toContain('>思考中<');
      expect(render({ ...turn, status: 'aborted' }, false)).not.toContain('>思考中<');
    });

    it('MessageTurn 将用户消息中的 {{ref:...}} 渲染为三段式 InlineLabel（文件/图片无尾标，外链保留尾标）', () => {
      const turn: TimelineTurn = {
        turnId: 'turn-ref-1',
        status: 'completed',
        startedUnixMs: 1,
        items: [
          {
            id: 'u-1',
            kind: 'user',
            turnId: 'turn-ref-1',
            text: '请对比 {{ref:file:src/app/WelcomeStage.tsx|WelcomeStage.tsx}}、{{ref:img:assets/sketch.png}} 与 {{ref:https://verdor.dev/docs|幽篁文档}}',
            timestampUnixMs: 1,
          },
        ],
      };

      const html = renderToStaticMarkup(React.createElement(MessageTurn, { turn }));
      expect(html).toContain('data-slot="user-message"');
      expect(html).toContain('WelcomeStage.tsx');
      expect(html).toContain('sketch.png');
      expect(html).toContain('幽篁文档');
      // 校验文件与图片标签不存在 trailing 槽位，仅外链存在 1 个 trailing 槽位
      const trailingMatches = html.match(/data-slot="inline-label-trailing"/g) ?? [];
      expect(trailingMatches).toHaveLength(1);
      expect(html).toContain('verdor-inline-label--file');
      expect(html).toContain('verdor-inline-label--image');
      expect(html).toContain('verdor-inline-label--link');
    });
  });

  describe('4. AuthGuideCard、ElicitationDock 与落盘暂停态 LocalQueueBar', () => {
    it('AuthGuideCard 保留草稿零丢失，默认优先系统默认浏览器打开 OAuth 链接并拦截危险协议', () => {
      const openExternalSpy = vi.fn();
      const prevWindow = globalThis.window;
      Object.defineProperty(globalThis, 'window', {
        value: {
          verdor: { openExternal: openExternalSpy },
          open: vi.fn(),
        },
        configurable: true,
        writable: true,
      });

      try {
        expect(openExternalBrowserUrl('https://auth.antigravity.dev/oauth/start')).toBe(true);
        expect(openExternalSpy).toHaveBeenCalledWith('https://auth.antigravity.dev/oauth/start');
        // 拒绝危险协议
        expect(openExternalBrowserUrl('javascript:alert(1)')).toBe(false);
        expect(openExternalSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (prevWindow === undefined) {
          Reflect.deleteProperty(globalThis, 'window');
        } else {
          Object.defineProperty(globalThis, 'window', {
            value: prevWindow,
            configurable: true,
            writable: true,
          });
        }
      }

      const html = renderToStaticMarkup(
        React.createElement(AuthGuideCard, {
          providerName: 'Antigravity',
          reason: '会话登录凭证已过期',
          authUrl: 'https://auth.antigravity.dev/oauth/start',
          onResumeSubmit: vi.fn(),
          onDismiss: vi.fn(),
        }),
      );
      expect(html).toContain('data-slot="auth-guide-card"');
      expect(html).toContain('data-draft-preserved="true"');
      expect(html).toContain('输入草稿与行内引用已保留');
      expect(html).toContain('auth.antigravity.dev');
      expect(html).toContain('data-slot="auth-guide-open-browser"');
      expect(html).toContain('data-slot="auth-guide-resume"');
      expect(html).toContain('data-slot="auth-guide-dismiss"');
    });

    it('ElicitationDock 精准高亮 URL 主机名防钓鱼，并支持 Form Schema 与未知模式降级', () => {
      const parsed = extractElicitationDisplayHost('https://auth.example.com:8443/callback?code=1');
      expect(parsed.isValidHttp).toBe(true);
      expect(parsed.isHttps).toBe(true);
      expect(parsed.host).toBe('auth.example.com:8443');

      const bad = extractElicitationDisplayHost('javascript:void(0)');
      expect(bad.isValidHttp).toBe(false);
      expect(bad.host).toBe('');

      const urlReq: ElicitationRequest = {
        kind: 'url',
        elicitationId: 'el-url-1',
        title: '完成第三方 OAuth 授权',
        url: 'https://auth.antigravity.dev/authorize',
      };
      const formReq: ElicitationRequest = {
        kind: 'form',
        elicitationId: 'el-form-1',
        title: '补充构建参数',
        fields: [
          { name: 'target', title: '目标平台', type: 'enum', options: ['macOS', 'Linux'], required: true },
          { name: 'notes', title: '备注', type: 'string', placeholder: '可选备注' },
          { name: 'sign', title: '启用签名', type: 'boolean', defaultValue: true },
        ],
      };

      const urlHtml = renderToStaticMarkup(
        React.createElement(ElicitationDock, {
          requests: [urlReq, formReq],
          onRespond: vi.fn(),
        }),
      );
      expect(urlHtml).toContain('data-slot="elicitation-dock"');
      expect(urlHtml).toContain('data-elicitation-kind="url"');
      expect(urlHtml).toContain('data-slot="elicitation-url-host"');
      expect(urlHtml).toContain('auth.antigravity.dev');
      expect(urlHtml).toContain('1/2');
      expect(urlHtml).toContain('data-slot="elicitation-open-url"');

      const formHtml = renderToStaticMarkup(
        React.createElement(ElicitationDock, {
          requests: [formReq],
          onRespond: vi.fn(),
        }),
      );
      expect(formHtml).toContain('data-elicitation-kind="form"');
      expect(formHtml).toContain('role="switch"');
      expect(formHtml).toContain('aria-checked="true"');
      expect(formHtml).toContain('<select');
      expect(formHtml).toContain('data-slot="elicitation-submit"');
      expect(formHtml).toContain('data-slot="elicitation-decline"');
      expect(formHtml).toContain('data-slot="elicitation-cancel"');

      const unknownHtml = renderToStaticMarkup(
        React.createElement(ElicitationDock, {
          requests: [{ kind: 'unknown', elicitationId: 'el-u-1', rawKind: 'biometric_v9' }],
          onRespond: vi.fn(),
        }),
      );
      expect(unknownHtml).toContain('data-elicitation-kind="unknown"');
      expect(unknownHtml).toContain('暂不支持的确认请求');
      expect(unknownHtml).toContain('data-slot="elicitation-cancel"');
      expect(unknownHtml).not.toContain('data-slot="elicitation-submit"');
    });

    it('LocalQueueBar 落盘刷新水合后强制为 restored_after_reload 暂停态，支持恢复/编辑/上移/移除', () => {
      const storage = createMemoryStorage();
      const rawItems: PersistedLocalQueueItem[] = [
        {
          id: 'q1',
          sessionId: 'sess-queue-1',
          markup: '请补充 {{ref:file:src/a.ts|a.ts}} 的单测',
          plainText: '请补充 a.ts 的单测',
          createdUnixMs: 1_700_000_001,
          pausedReason: null,
        },
        {
          id: 'q2',
          sessionId: 'sess-queue-1',
          markup: '顺便运行 typecheck',
          plainText: '顺便运行 typecheck',
          createdUnixMs: 1_700_000_002,
          pausedReason: null,
        },
      ];

      // 落盘后模拟页面刷新水合：必须全部强制进入 restored_after_reload 安全暂停态
      expect(savePersistedLocalQueue('sess-queue-1', rawItems, storage)).toBe(true);
      const restored = loadPersistedLocalQueue('sess-queue-1', storage);
      expect(restored).toHaveLength(2);
      expect(restored.every((i) => i.pausedReason === 'restored_after_reload')).toBe(true);

      // 默认多条待发时以向上叠层堆叠卡片呈现，点击可展开完整列表
      const stackedPausedHtml = renderToStaticMarkup(
        React.createElement(LocalQueueBar, {
          items: restored,
          onResume: vi.fn(),
          onSendNowItem: vi.fn(),
          onEditItem: vi.fn(),
          onMoveUpItem: vi.fn(),
          onRemoveItem: vi.fn(),
          onClearAll: vi.fn(),
        }),
      );
      expect(stackedPausedHtml).toContain('data-slot="local-queue-stack-inner"');
      expect(stackedPausedHtml).toContain('data-slot="local-queue-stack-layer"');
      expect(stackedPausedHtml).toContain('data-slot="local-queue-stack-toggle"');
      expect(stackedPausedHtml).toContain('data-slot="local-queue-expand"');
      expect(stackedPausedHtml).not.toContain('data-slot="local-queue-stack-shell"');
      expect(stackedPausedHtml).toContain('data-stacked="true"');
      expect(stackedPausedHtml).toContain('data-paused="true"');
      expect(stackedPausedHtml).toContain('data-slot="local-queue-resume"');
      expect(stackedPausedHtml).toContain('data-slot="local-queue-send-now"');

      // 展开后展示完整队列条（含收起、清空、上移、编辑、撤回等纯图标按钮）
      const pausedHtml = renderToStaticMarkup(
        React.createElement(LocalQueueBar, {
          items: restored,
          defaultExpanded: true,
          onResume: vi.fn(),
          onSendNowItem: vi.fn(),
          onEditItem: vi.fn(),
          onMoveUpItem: vi.fn(),
          onRemoveItem: vi.fn(),
          onClearAll: vi.fn(),
        }),
      );
      expect(pausedHtml).toContain('data-slot="local-queue-bar"');
      expect(pausedHtml).toContain('data-stacked="false"');
      expect(pausedHtml).toContain('data-paused="true"');
      expect(pausedHtml).toContain('data-paused-reason="restored_after_reload"');
      expect(pausedHtml).toContain('已暂停 · 点击恢复发送');
      expect(pausedHtml).toContain('data-slot="local-queue-resume"');
      expect(pausedHtml).toContain('data-slot="local-queue-collapse"');
      expect(pausedHtml).toContain('data-slot="local-queue-send-now"');
      expect(pausedHtml).toContain('data-slot="local-queue-edit"');
      expect(pausedHtml).toContain('data-slot="local-queue-move-up"');
      expect(pausedHtml).toContain('data-slot="local-queue-remove"');
      expect(pausedHtml).not.toContain('>上移<');
      expect(pausedHtml).not.toContain('>编辑<');
      expect(pausedHtml).not.toContain('>撤回<');

      // 恢复为非暂停态后隐藏恢复按钮并展示本机队列条数
      const activeItems = restored.map((item) => ({ ...item, pausedReason: null }));
      const activeHtml = renderToStaticMarkup(
        React.createElement(LocalQueueBar, {
          items: activeItems,
          defaultExpanded: true,
          onResume: vi.fn(),
          onEditItem: vi.fn(),
          onMoveUpItem: vi.fn(),
          onRemoveItem: vi.fn(),
        }),
      );
      expect(activeHtml).toContain('data-paused="false"');
      expect(activeHtml).toContain('本机待发暂存队列 · 2 条');
      expect(activeHtml).not.toContain('data-slot="local-queue-resume"');
    });

    it('覆盖 H02 终态判定、H03 跨会话在途对账清理、H12 授权冻结快照与 M07 外部打开失败守卫', async () => {
      // H02：区分 completed / aborted / failed 终态，aborted/failed 严禁视作 completed 自动续发
      expect(resolveLastTurnTerminalStatus('TURN_STATUS_COMPLETED', 'completed')).toBe('completed');
      expect(resolveLastTurnTerminalStatus('TURN_STATUS_ABORTED', 'aborted')).toBe('aborted');
      expect(resolveLastTurnTerminalStatus('TURN_STATUS_FAILED', 'failed')).toBe('failed');
      expect(resolveLastTurnTerminalStatus('TURN_STATUS_IDLE', 'aborted')).toBe('aborted');

      // H03：会话 A 的队首 q1 在途成功时，即便已切至会话 B 仍对账移除 A 落盘中的 q1，保留 q2 与 B 的队列
      const storage = createMemoryStorage();
      savePersistedLocalQueue(
        'sess-A',
        [
          {
            id: 'q1',
            sessionId: 'sess-A',
            markup: 'A-first',
            plainText: 'A-first',
            createdUnixMs: 1,
            pausedReason: null,
          },
          {
            id: 'q2',
            sessionId: 'sess-A',
            markup: 'A-second',
            plainText: 'A-second',
            createdUnixMs: 2,
            pausedReason: null,
          },
        ],
        storage,
      );
      savePersistedLocalQueue(
        'sess-B',
        [
          {
            id: 'b1',
            sessionId: 'sess-B',
            markup: 'B-only',
            plainText: 'B-only',
            createdUnixMs: 3,
            pausedReason: null,
          },
        ],
        storage,
      );
      expect(removePersistedLocalQueueItem('sess-A', 'q1', storage)).toBe(true);
      const afterReconcileA = loadPersistedLocalQueue('sess-A', storage);
      expect(afterReconcileA.map((i) => i.id)).toEqual(['q2']);
      const afterReconcileB = loadPersistedLocalQueue('sess-B', storage);
      expect(afterReconcileB.map((i) => i.id)).toEqual(['b1']);

      // H12：冻结授权待发快照保留完整 prompt / markup / mentions
      const snap = buildPendingAuthSnapshot(
        'sess-A',
        '请检查 {{ref:file:src/app.ts|app.ts}} 并修复',
      );
      expect(snap).toBeDefined();
      expect(snap?.sessionId).toBe('sess-A');
      expect(snap?.markup).toContain('{{ref:file:src/app.ts|app.ts}}');
      expect(snap?.mentions).toContain('src/app.ts');

      // M07：外部浏览器打开返回 false 或抛错时返回 false，严禁无条件提交 accept
      await expect(
        tryOpenElicitationExternalUrl('https://auth.example.com', () => false),
      ).resolves.toBe(false);
      await expect(
        tryOpenElicitationExternalUrl('https://auth.example.com', () => {
          throw new Error('spawn failed');
        }),
      ).resolves.toBe(false);
      await expect(
        tryOpenElicitationExternalUrl('https://auth.example.com', () => true),
      ).resolves.toBe(true);
    });
  });
});
