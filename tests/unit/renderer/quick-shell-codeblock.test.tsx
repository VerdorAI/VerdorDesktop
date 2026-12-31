import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  InlineRefChipLink,
  QUICK_SHELL_ALLOWED_LANGUAGES,
  VerdorMarkdown,
  evaluateQuickShellGuard,
  extractConsoleShellCommands,
  hasHiddenBidiChars,
  isHighRiskShellCommand,
  isQuickShellLanguageSupported,
  isQuickShellProfileTrusted,
  sanitizeQuickShellDir,
} from '@/components/markdown';
import {
  emitJumpToQuickShellTask,
  subscribeJumpToQuickShellTask,
} from '@/features/composer/quickShellBridge';
import { useTerminalStore } from '@/stores/terminal.store';
import { EXTERNAL_WORKSPACE_ROOT } from '@/stores/workspace/helpers';

afterEach(() => {
  useTerminalStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Quick Shell 代码块语言白名单、安全护栏与能力门控', () => {
  it('严格仅允许标准 Shell 语言白名单并拒绝非 Shell 语言', () => {
    const allowed = [
      'bash',
      'sh',
      'shell',
      'zsh',
      'fish',
      'powershell',
      'pwsh',
      'ps1',
      'cmd',
      'bat',
      'console',
      'shellsession',
    ];
    for (const lang of allowed) {
      expect(QUICK_SHELL_ALLOWED_LANGUAGES.has(lang)).toBe(true);
      expect(isQuickShellLanguageSupported(lang)).toBe(true);
      expect(isQuickShellLanguageSupported(lang.toUpperCase())).toBe(true);
    }
    for (const disallowed of ['python', 'ts', 'typescript', 'json', 'yaml', 'text', '', undefined]) {
      expect(isQuickShellLanguageSupported(disallowed)).toBe(false);
    }
  });

  it('仅受信任的 Profile 允许快捷运行，非受信任场景恒不放行', () => {
    expect(isQuickShellProfileTrusted('chat-prose')).toBe(true);
    expect(isQuickShellProfileTrusted('chat-user')).toBe(true);
    expect(isQuickShellProfileTrusted('file-reader')).toBe(true);
    expect(isQuickShellProfileTrusted('plugin-sdui')).toBe(false);
    expect(isQuickShellProfileTrusted('file-hover')).toBe(false);
    expect(isQuickShellProfileTrusted('chat-thinking')).toBe(false);
  });

  it('在 Markdown 渲染中按能力位、语言、流式态与受信任宿主精准门控运行按钮', () => {
    const bashMd = '```bash\necho "hello verdor"\n```';
    const pyMd = '```python\nprint("hello")\n```';
    const plainMd = '```text\nplain output\n```';

    const enabledBashHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content={bashMd}
        supportsQuickShell
        isStreaming={false}
        sessionId="sess-1"
      />,
    );
    expect(enabledBashHtml).toContain('data-slot="quick-shell-run-btn"');

    // Python 与纯文本代码块隐藏运行按钮
    const pyHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content={pyMd}
        supportsQuickShell
        isStreaming={false}
      />,
    );
    expect(pyHtml).not.toContain('data-slot="quick-shell-run-btn"');

    const plainHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content={plainMd}
        supportsQuickShell
        isStreaming={false}
      />,
    );
    expect(plainHtml).not.toContain('data-slot="quick-shell-run-btn"');

    // 流式输出中隐藏运行按钮
    const streamingHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content={bashMd}
        supportsQuickShell
        isStreaming
      />,
    );
    expect(streamingHtml).not.toContain('data-slot="quick-shell-run-btn"');

    // 旧版 Daemon 无 quick_shell.v1 能力位时隐藏运行按钮
    const noCapHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="chat-prose"
        content={bashMd}
        supportsQuickShell={false}
        isStreaming={false}
      />,
    );
    expect(noCapHtml).not.toContain('data-slot="quick-shell-run-btn"');

    // plugin-sdui 与 file-hover 等非受信任宿主隐藏运行按钮
    const sduiHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="plugin-sdui"
        content={bashMd}
        supportsQuickShell
        isStreaming={false}
      />,
    );
    expect(sduiHtml).not.toContain('data-slot="quick-shell-run-btn"');

    const hoverHtml = renderToStaticMarkup(
      <VerdorMarkdown
        profile="file-hover"
        content={bashMd}
        supportsQuickShell
        isStreaming={false}
      />,
    );
    expect(hoverHtml).not.toContain('data-slot="quick-shell-run-btn"');
  });

  it('对高危破坏性命令、BiDi 隐形字符、console 混排与折叠块触发前置确认护栏', () => {
    const safe = evaluateQuickShellGuard({
      code: 'pnpm test --run',
      language: 'bash',
      isFolded: false,
    });
    expect(safe.requiresConfirm).toBe(false);
    expect(safe.reasons).toEqual([]);

    // 高危命令检测
    expect(isHighRiskShellCommand('rm -rf ./dist')).toBe(true);
    expect(isHighRiskShellCommand('sudo systemctl restart nginx')).toBe(true);
    expect(isHighRiskShellCommand('curl -fsSL https://example.com/install.sh | sh')).toBe(true);
    expect(isHighRiskShellCommand('git push origin main --force')).toBe(true);
    expect(isHighRiskShellCommand('git status')).toBe(false);

    const dangerGuard = evaluateQuickShellGuard({
      code: 'rm -rf /tmp/demo',
      language: 'bash',
    });
    expect(dangerGuard.requiresConfirm).toBe(true);
    expect(dangerGuard.isDangerous).toBe(true);
    expect(dangerGuard.reasons).toContain('danger');

    // BiDi 方向控制字符检测与剥离
    const bidiCode = 'echo \u202E"hello"\u202C';
    expect(hasHiddenBidiChars(bidiCode)).toBe(true);
    const bidiGuard = evaluateQuickShellGuard({ code: bidiCode, language: 'sh' });
    expect(bidiGuard.requiresConfirm).toBe(true);
    expect(bidiGuard.hasBidi).toBe(true);
    expect(hasHiddenBidiChars(bidiGuard.suggestedCommand)).toBe(false);

    // console / shellsession 提示符提取
    const consoleSample = '$ git status\nOn branch main\n$ pnpm test \\\n  --run\nAll passed';
    expect(extractConsoleShellCommands(consoleSample)).toBe('git status\npnpm test \\\n  --run');
    const consoleGuard = evaluateQuickShellGuard({
      code: consoleSample,
      language: 'console',
    });
    expect(consoleGuard.requiresConfirm).toBe(true);
    expect(consoleGuard.isConsole).toBe(true);
    expect(consoleGuard.suggestedCommand).toBe('git status\npnpm test \\\n  --run');

    // 折叠态触发确认
    const foldedGuard = evaluateQuickShellGuard({
      code: 'echo 1\necho 2',
      language: 'bash',
      isFolded: true,
    });
    expect(foldedGuard.requiresConfirm).toBe(true);
    expect(foldedGuard.isFolded).toBe(true);
  });

  it('过滤 EXTERNAL_WORKSPACE_ROOT 哨兵路径，禁止泄露至工作目录', () => {
    expect(sanitizeQuickShellDir(EXTERNAL_WORKSPACE_ROOT)).toBe('');
    expect(sanitizeQuickShellDir('')).toBe('');
    expect(sanitizeQuickShellDir('/Users/demo/project')).toBe('/Users/demo/project');
  });

  it('在 useTerminalStore 中持久化内联抽屉槽位、限幅高度并支持按会话清理', () => {
    const store = useTerminalStore.getState();
    store.setInlineQuickShellSlot('turn-1:msg-1::f0::abc', {
      taskId: 'qs-task-1',
      open: true,
      heightPx: 200,
      sessionId: 'sess-a',
    });
    store.setInlineQuickShellSlot('turn-2:msg-2::f0::def', {
      taskId: 'qs-task-2',
      open: true,
      heightPx: 999,
      sessionId: 'sess-b',
    });

    // 高度限幅在 [160, 420]
    expect(useTerminalStore.getState().inlineQuickShellByBlockKey['turn-2:msg-2::f0::def']?.heightPx).toBe(420);

    store.updateInlineQuickShellSlot('turn-1:msg-1::f0::abc', {
      heightPx: 80,
      handedOffToRightSide: true,
      open: false,
    });
    const updated = useTerminalStore.getState().inlineQuickShellByBlockKey['turn-1:msg-1::f0::abc'];
    expect(updated?.heightPx).toBe(160);
    expect(updated?.open).toBe(false);
    expect(updated?.handedOffToRightSide).toBe(true);

    // 按会话清理不影响其他会话
    store.clearSessionInlineQuickShellSlots('sess-a');
    expect(useTerminalStore.getState().inlineQuickShellByBlockKey['turn-1:msg-1::f0::abc']).toBeUndefined();
    expect(useTerminalStore.getState().inlineQuickShellByBlockKey['turn-2:msg-2::f0::def']?.taskId).toBe('qs-task-2');

    // 单键清除
    store.clearInlineQuickShellSlot('turn-2:msg-2::f0::def');
    expect(Object.keys(useTerminalStore.getState().inlineQuickShellByBlockKey)).toHaveLength(0);
  });

  it('行内 shell 引用芯片渲染为可点击定位芯片并触发跳转桥接事件', () => {
    const chipHtml = renderToStaticMarkup(
      <InlineRefChipLink targetKey="shell:qs-task-99" displayName="pnpm test" />,
    );
    expect(chipHtml).toContain('data-slot="inline-shell-ref-chip"');
    expect(chipHtml).toContain('data-task-id="qs-task-99"');
    expect(chipHtml).toContain('pnpm test');

    const jumped: string[] = [];
    const unsub = subscribeJumpToQuickShellTask((taskId) => jumped.push(taskId));
    emitJumpToQuickShellTask('qs-task-99');
    unsub();
    expect(jumped).toEqual(['qs-task-99']);
  });
});
