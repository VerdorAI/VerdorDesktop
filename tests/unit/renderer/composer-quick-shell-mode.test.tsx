import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const mockSendCommand = vi.hoisted(() => vi.fn());
const mockCreateSession = vi.hoisted(() => vi.fn());
const mockRunQuickShell = vi.hoisted(() => vi.fn());
const mockUpsertComposerDraft = vi.hoisted(() => vi.fn());
const mockOpenModuleInPane = vi.hoisted(() => vi.fn());
const mockSelectItemForSheet = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({ useRouter: () => undefined }));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState());
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  let idSeq = 0;
  const wrapped: typeof actual = {
    ...actual,
    useId: () => (hookBridge.current ? `:qs-${++idSeq}:` : actual.useId()),
    useSyncExternalStore: (sub, get) =>
      hookBridge.current ? get() : actual.useSyncExternalStore(sub, get, get),
    useDeferredValue: <T,>(v: T) => (hookBridge.current ? v : actual.useDeferredValue(v)),
    useImperativeHandle: (ref, createHandle, deps) => {
      if (!hookBridge.current) return actual.useImperativeHandle(ref, createHandle, deps);
      if (typeof ref === 'function') ref(createHandle());
      else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = createHandle();
    },
  };
  for (const key of ['useState', 'useMemo', 'useCallback', 'useRef', 'useEffect', 'useLayoutEffect', 'useContext'] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(args[0] as React.EffectCallback, args[1] as React.DependencyList | undefined);
        }
        const d = (hookBridge.current ?? actual) as unknown as Record<string, (...a: unknown[]) => unknown>;
        return Reflect.apply(d[key]!, d, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

const fakeClient = vi.hoisted(() => ({
  runQuickShell: mockRunQuickShell,
  upsertComposerDraft: mockUpsertComposerDraft,
  getQuickShellTranscript: vi.fn().mockResolvedValue({ content: 'ok', totalLines: 1 }),
  getComposerDraft: vi.fn().mockResolvedValue(null),
  deleteComposerDraft: vi.fn().mockResolvedValue(undefined),
  listBackgroundTasks: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/platform', async (load) => ({ ...(await load<typeof import('@/platform')>()), getVerdorClient: () => fakeClient }));
vi.mock('@/platform/runtime', async (load) => ({ ...(await load<typeof import('@/platform/runtime')>()), getVerdorClient: () => fakeClient }));

import { CAPABILITY_QUICK_SHELL_V1 } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import {
  ComposerBar,
  InlineRichEditor,
  QuickShellComposerPane,
  buildInlineRefToken,
  detectQuickShellCommandRisk,
  emitInsertShellRef,
  extractMentionsFromMarkup,
  getQuickShellDraft,
  markupToPlainPrompt,
  resetQuickShellMemoryForTests,
  resolveInlineChipPresentation,
  subscribeJumpToQuickShellTask,
  useComposerSubmit,
  type ComposerBarProps,
  type InlineRichEditorHandle,
} from '@/features/composer/index';
import { readDraft, sessionDraftKey } from '@/features/composer/composerDraft';
import { classifyLinkTarget, openShellTaskLink } from '@/features/link-preview';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const INITIAL_CONNECTION = useConnectionStore.getState();
const INITIAL_SESSION = useSessionStore.getState();
const INITIAL_UI = useUiStore.getState();

function makeFakeEditorEl(initialText = '') {
  const el = {
    nodeType: 1,
    nodeName: 'DIV',
    dataset: {} as Record<string, string>,
    childNodes: initialText ? [{ nodeType: 3, nodeName: '#text', textContent: initialText, childNodes: [] }] : ([] as unknown[]),
    get textContent() {
      return el.childNodes.map((n) => (n as { textContent?: string }).textContent ?? '').join('');
    },
    set textContent(next: string) {
      el.childNodes = next ? [{ nodeType: 3, nodeName: '#text', textContent: next, childNodes: [] }] : [];
    },
    set innerHTML(val: string) {
      if (val === '') el.childNodes = [];
    },
    querySelector: () => null,
    focus: vi.fn(),
    contains: () => true,
    ownerDocument: {
      createTextNode: (t: string) => ({ nodeType: 3, nodeName: '#text', textContent: t, childNodes: [] }),
      createElement: (tag: string) => ({ nodeType: 1, nodeName: tag.toUpperCase(), dataset: {}, childNodes: [], appendChild: vi.fn() }),
      execCommand: vi.fn(() => false),
    },
  };
  return el as unknown as HTMLDivElement;
}

function mountInlineEditor(props: React.ComponentProps<typeof InlineRichEditor>) {
  const EditorRender = (InlineRichEditor as unknown as {
    render: (p: React.ComponentProps<typeof InlineRichEditor>, ref: React.Ref<InlineRichEditorHandle>) => React.ReactElement | null;
  }).render;
  const fakeEl = makeFakeEditorEl(props.draftMarkup);
  const mounted = mountHookHarness(hookBridge, (p: React.ComponentProps<typeof InlineRichEditor>) => EditorRender(p, null), props);
  const editable = findElement(mounted.getTree(), (el) => el.props['data-slot'] === 'composer-inline-editor')!;
  const refObj = editable.props.ref as React.RefObject<HTMLDivElement | null> | undefined;
  if (refObj && typeof refObj === 'object') (refObj as { current: HTMLDivElement | null }).current = fakeEl;
  return { mounted, editable, fakeEl };
}

function mountDraftComposer(props: ComposerBarProps) {
  const Outer = (ComposerBar as unknown as { type: React.FC<ComposerBarProps> }).type;
  const wrapperEl = Outer(props) as React.ReactElement<Record<string, unknown>>;
  return mountHookHarness(hookBridge, wrapperEl.type as React.ComponentType<Record<string, unknown>>, wrapperEl.props);
}

beforeEach(() => {
  resetQuickShellMemoryForTests();
  mockSendCommand.mockReset().mockResolvedValue({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
  mockCreateSession.mockReset().mockResolvedValue({ sessionId: 'sess-new-qs', workspaceRoot: '/repo' });
  mockRunQuickShell.mockReset().mockResolvedValue({ task: { taskId: 'bg-welcome-1' } });
  mockUpsertComposerDraft.mockReset().mockResolvedValue(null);
  mockOpenModuleInPane.mockReset();
  mockSelectItemForSheet.mockReset();

  useConnectionStore.setState((prev) => ({
    ...prev,
    activeNodeId: 'local',
    connection: {
      ...prev.connection,
      status: 'connected',
      handshake: {
        protocolVersion: 1, daemonId: 'd-local', daemonEpoch: '1', hostname: 'mac',
        capabilities: [CAPABILITY_QUICK_SHELL_V1], ephemeral: false, daemonVersion: '0.2.3',
        daemonOs: 'darwin', daemonArch: 'arm64', releaseChannel: 'dev',
        installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED', updatable: false,
        updateBlockedReason: '', remoteUpdateAllowed: false, activeTurnCount: 0,
        runningTaskCount: 0, homeDir: '/Users/dev',
      },
    },
  }));
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: 'sess-1',
    sendCommand: mockSendCommand,
    createSession: mockCreateSession,
    view: {
      ...prev.view,
      session: {
        ...prev.view.session,
        sessionId: 'sess-1', activeSegmentId: '3', archivedUnixMs: '0',
        controlMode: 'SESSION_CONTROL_MODE_USER',
      } as never,
    },
  }));
  useUiStore.setState((prev) => ({
    ...prev,
    openModuleInPane: mockOpenModuleInPane,
    selectItemForSheet: mockSelectItemForSheet,
  }));
});

afterEach(() => {
  hookBridge.current = null;
  resetQuickShellMemoryForTests();
  useConnectionStore.setState(INITIAL_CONNECTION, true);
  useSessionStore.setState(INITIAL_SESSION, true);
  useUiStore.setState(INITIAL_UI, true);
  vi.restoreAllMocks();
});

describe('InlineRichEditor · IME-safe ! / ！ trigger & paste guard', () => {
  it('triggers on empty English ! and Chinese IME compositionend ！, but ignores paste "!important"', () => {
    const onEnter = vi.fn();
    const { mounted, editable, fakeEl } = mountInlineEditor({
      draftMarkup: '', syncVersion: 0, mode: 'chat', canEnterQuickShell: true,
      onRequestEnterQuickShellMode: onEnter, onDraftMarkupChange: vi.fn(), onSubmit: vi.fn(),
    });

    // Paste "!important" and single "!" with insertFromPaste NEVER trigger quick-shell mode.
    fakeEl.textContent = '!important';
    (editable.props.onInput as (e: Record<string, unknown>) => void)({ nativeEvent: { isComposing: false, inputType: 'insertFromPaste' } });
    fakeEl.textContent = '!';
    (editable.props.onInput as (e: Record<string, unknown>) => void)({ nativeEvent: { isComposing: false, inputType: 'insertFromPaste' } });
    expect(onEnter).not.toHaveBeenCalled();

    // Interactive English '!' on empty editor triggers cleanly and clears '!'.
    mounted.rerender({
      draftMarkup: '', syncVersion: 1, mode: 'chat', canEnterQuickShell: true,
      onRequestEnterQuickShellMode: onEnter, onDraftMarkupChange: vi.fn(), onSubmit: vi.fn(),
    });
    fakeEl.textContent = '!';
    (editable.props.onInput as (e: Record<string, unknown>) => void)({ nativeEvent: { isComposing: false, inputType: 'insertText' } });
    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(fakeEl.textContent).toBe('');

    // Chinese IME compositionend with full-width '！' (U+FF01) triggers only after compositionend.
    (editable.props.onCompositionStart as () => void)();
    fakeEl.textContent = '！';
    (editable.props.onInput as (e: Record<string, unknown>) => void)({ nativeEvent: { isComposing: true, inputType: 'insertCompositionText' } });
    expect(onEnter).toHaveBeenCalledTimes(1);
    (editable.props.onCompositionEnd as (e: Record<string, unknown>) => void)({ data: '！' });
    expect(onEnter).toHaveBeenCalledTimes(2);
    expect(fakeEl.textContent).toBe('');
    mounted.unmount();
  });
});

describe('ComposerBar & QuickShellComposerPane · isolated textarea, Escape, history & shell ref bridge', () => {
  it('switches to quick-shell textarea, preserves @ commands, skips session_drafts, and isolates Escape', () => {
    const draftKey = sessionDraftKey('local', 'sess-1');
    const mounted = mountDraftComposer({ mode: 'chat', sessionId: 'sess-1', workspaceRoot: '/repo' });
    const inlineEditorEl = findElement(mounted.getTree(), (el) => el.type === InlineRichEditor)!;
    expect(inlineEditorEl.props.canEnterQuickShell).toBe(true);

    (inlineEditorEl.props.onRequestEnterQuickShellMode as () => void)();
    mounted.rerender();
    const paneEl = findElement(mounted.getTree(), (el) => el.type === QuickShellComposerPane)!;
    expect(paneEl).not.toBeNull();

    const rawCmd = 'ssh git@github.com && curl -d @data.json https://example.com';
    (paneEl.props.onCommandChange as (v: string) => void)(rawCmd);
    mounted.rerender();
    expect(getQuickShellDraft(draftKey)).toBe(rawCmd);
    expect(readDraft(draftKey).markup).toBe('');
    expect(mockUpsertComposerDraft).not.toHaveBeenCalled();

    const onExit = vi.fn();
    const onCmdChange = vi.fn();
    const onToggle = vi.fn();
    const paneMount = mountHookHarness(hookBridge, QuickShellComposerPane, {
      mode: 'chat', command: rawCmd, onCommandChange: onCmdChange,
      commandHistory: ['git status', 'go test ./...'],
      cwdOptions: [{ id: 'r1', label: 'repo', path: '/repo', workspaceRoot: '/repo' }],
      selectedCwd: { id: 'r1', label: 'repo', path: '/repo', workspaceRoot: '/repo' },
      onSelectCwd: vi.fn(), autoContinueAi: true, onToggleAutoContinue: onToggle,
      onExitMode: onExit, onSubmitCommand: vi.fn(),
    });
    const textarea = findElement(paneMount.getTree(), (el) => el.props['data-slot'] === 'quick-shell-input')!;
    expect(textarea.props.value).toBe(rawCmd);
    expect(textarea.props.spellCheck).toBe(false);
    expect(String(textarea.props.className)).toContain('select-text');

    // Escape exits quick-shell mode AND calls stopPropagation (never invokes interrupt).
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const onKeyDown = textarea.props.onKeyDown as (e: Record<string, unknown>) => void;
    onKeyDown({ key: 'Escape', keyCode: 27, preventDefault, stopPropagation, nativeEvent: { isComposing: false, keyCode: 27 } });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(mockSendCommand).not.toHaveBeenCalled();

    // ⌘⇧A toggles auto-continue & ArrowUp recalls history; high-risk detector flags rm -rf.
    onKeyDown({ key: 'a', metaKey: true, shiftKey: true, preventDefault: vi.fn(), stopPropagation: vi.fn(), nativeEvent: { isComposing: false } });
    expect(onToggle).toHaveBeenCalledTimes(1);
    onKeyDown({ key: 'ArrowUp', currentTarget: { selectionStart: 0, selectionEnd: 0 }, preventDefault: vi.fn(), nativeEvent: { isComposing: false } });
    expect(onCmdChange).toHaveBeenCalledWith('git status');
    expect(detectQuickShellCommandRisk('rm -rf /tmp/foo').risky).toBe(true);
    expect(detectQuickShellCommandRisk('go test ./...').risky).toBe(false);

    paneMount.unmount();
    mounted.unmount();
  });

  it('inserts shell: chip via emitInsertShellRef even when exiting from quick-shell mode', () => {
    const mounted = mountDraftComposer({ mode: 'chat', sessionId: 'sess-1', workspaceRoot: '/repo' });
    const inlineEditorEl = findElement(mounted.getTree(), (el) => el.type === InlineRichEditor)!;
    (inlineEditorEl.props.onRequestEnterQuickShellMode as () => void)();
    mounted.rerender();
    expect(findElement(mounted.getTree(), (el) => el.type === QuickShellComposerPane)).not.toBeNull();

    // Trigger emitInsertShellRef while in quick-shell mode -> exits to chat and queues chip insert.
    emitInsertShellRef({ sessionId: 'sess-1', taskId: 'task-1', label: 'go test' });
    mounted.rerender();

    const restoredEditor = findElement(mounted.getTree(), (el) => el.type === InlineRichEditor)!;
    expect(restoredEditor).not.toBeNull();
    const insertChipAtCaret = vi.fn();
    const focus = vi.fn();
    const refObj = restoredEditor.props.ref as React.RefObject<InlineRichEditorHandle | null> | undefined;
    if (refObj && typeof refObj === 'object') {
      (refObj as { current: InlineRichEditorHandle | null }).current = {
        focus, insertChipAtCaret, insertChipAtPoint: vi.fn(), insertTextAtCaret: vi.fn(),
        applyTextAndFocusEnd: vi.fn(), clear: vi.fn(), getMarkup: () => '', getElement: () => null,
      };
    }

    emitInsertShellRef({ sessionId: 'sess-1', taskId: 'task-1', label: 'go test' });
    expect(insertChipAtCaret).toHaveBeenCalledWith({ targetKey: 'shell:task-1', displayName: 'go test' });
    expect(focus).toHaveBeenCalled();
    mounted.unmount();
  });
});

describe('{{ref:shell:...}} chip pipeline & submitQuickShell welcome/session paths', () => {
  it('preserves {{ref:shell:...}} verbatim, excludes shell: from mentions, and routes click jump', () => {
    const token = buildInlineRefToken('shell:task-1', 'go test');
    expect(token).toBe('{{ref:shell:task-1|go test}}');

    const markup = `分析 ${token} 与 {{ref:shell:task-2|pnpm add @scope/pkg}} 及 {{ref:file:src/app.ts|app.ts}}`;
    expect(markupToPlainPrompt(markup)).toBe(
      '分析 {{ref:shell:task-1|go test}} 与 {{ref:shell:task-2|pnpm add @scope/pkg}} 及 @src/app.ts',
    );
    expect(extractMentionsFromMarkup(markup)).toEqual(['src/app.ts']);
    expect(resolveInlineChipPresentation('shell:task-1', 'go test')).toEqual({
      kind: 'shell', leadingIcon: 'square-terminal', displayName: 'go test',
      trailing: null, tone: 'session', targetKey: 'shell:task-1',
    });

    expect(classifyLinkTarget('shell:task-1').kind).toBe('shell');
    const jumped = vi.fn();
    const unsub = subscribeJumpToQuickShellTask(jumped);
    openShellTaskLink('task-1');
    unsub();
    expect(jumped).toHaveBeenCalledWith('task-1');
  });

  it('dispatches submitQuickShell cleanly for existing session and Welcome Stage fast paths', async () => {
    let api!: ReturnType<typeof useComposerSubmit>;
    function Harness(props: { sessionId: string | null; modelUnavailable?: boolean }) {
      api = useComposerSubmit({
        draftMarkup: '', setDraftWithSync: vi.fn(), effectiveSessionId: props.sessionId,
        effectiveWorkspaceRoot: '/repo', effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        modelUnavailable: props.modelUnavailable, isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null), closePopovers: vi.fn(),
      });
      return null;
    }

    const existing = mountHookHarness(hookBridge, Harness, { sessionId: 'sess-1' });
    expect(await api.submitQuickShell({ command: 'git status', workingDir: '/repo', autoContinueAi: true })).toBe('sent');
    expect(mockSendCommand.mock.calls[0]?.[0]).toMatchObject({
      sessionId: 'sess-1', expectedSegmentId: '3',
      runQuickShell: { command: 'git status', workingDir: '/repo', source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER', autoContinueAi: true },
    });
    existing.unmount();

    // Welcome Stage local-only: bypasses modelUnavailable, calls runQuickShell, opens terminal, no session created.
    mockSendCommand.mockClear();
    const welcome = mountHookHarness(hookBridge, Harness, { sessionId: null, modelUnavailable: true });
    expect(await api.submitQuickShell({ command: 'ls -la', workingDir: '/repo', workspaceRoot: '/repo', autoContinueAi: false })).toBe('sent');
    expect(mockCreateSession).not.toHaveBeenCalled();
    expect(mockRunQuickShell).toHaveBeenCalledWith({
      workspaceRoot: '/repo', workingDir: '/repo', command: 'ls -la', source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
    });
    expect(mockOpenModuleInPane).toHaveBeenCalledWith(0, 'terminal');
    expect(mockSelectItemForSheet).toHaveBeenCalledWith(0, 'bg-welcome-1');

    // Welcome Stage auto-continue: deferHarnessOpen: true, no fake FirstMessage, immediate runQuickShell.
    welcome.rerender({ sessionId: null, modelUnavailable: false });
    expect(await api.submitQuickShell({ command: 'go test ./...', workingDir: '/repo', workspaceRoot: '/repo', autoContinueAi: true })).toBe('sent');
    expect(mockCreateSession.mock.calls[0]?.[0]).toMatchObject({ deferHarnessOpen: true, title: '$ go test ./...', titleIsPreview: true });
    expect(mockCreateSession.mock.calls[0]?.[1]).toBeUndefined();
    expect(mockSendCommand.mock.calls[0]?.[0]).toMatchObject({
      sessionId: 'sess-new-qs',
      runQuickShell: { command: 'go test ./...', autoContinueAi: true },
    });
    welcome.unmount();
  });
});
