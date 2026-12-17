import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer } from '@/components/common/DiffViewer';
import { buildPierreThemeUnsafeCSS } from '@/components/common/pierreDiffConfig';
import { GitChangeRow } from '@/features/right-side/git/GitChangeRow';
import { FontSettingsSection } from '@/features/harness-config/FontSettingsSection';
import {
  acquireTerminalWebgl,
  clearActiveTerminalWebglAtlas,
} from '@/features/terminal/xtermViewportActions';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';

afterEach(() => {
  useUiStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('异构渲染载体与 Right Side 代码面字体适配', () => {
  it('统一代码面（base.css / pierreDiffConfig / CodeBlock / DiffViewer）完整消费 5 条字体 CSS 变量', () => {
    const baseCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/components/code-editor/renderers/base.css'),
      'utf8',
    );
    expect(baseCss).toContain('font-family: var(--font-code)');
    expect(baseCss).toContain('font-size: var(--code-font-size');
    expect(baseCss).toContain('line-height: var(--code-line-height');
    expect(baseCss).toContain('font-feature-settings: var(--code-font-features');
    expect(baseCss).toContain('font-variant-ligatures: var(--code-font-ligatures');

    const pierreCss = buildPierreThemeUnsafeCSS({ themeType: 'dark', codeRevision: 1 });
    expect(pierreCss).toContain('--diffs-font-family: var(--font-code)');
    expect(pierreCss).toContain('--diffs-font-size: var(--code-font-size');
    expect(pierreCss).toContain('--diffs-line-height: var(--code-line-height');
    expect(pierreCss).toContain('--diffs-font-features: var(--code-font-features');
    expect(pierreCss).toContain('font-variant-ligatures: var(--code-font-ligatures');

    const codeHtml = renderToStaticMarkup(
      <CodeBlock code="const x = 1;" language="ts" filename="demo.ts" />,
    );
    expect(codeHtml).toContain('verdor-code-editor');
    expect(codeHtml).toContain('data-lang="typescript"');

    const diffHtml = renderToStaticMarkup(
      <DiffViewer filePath="demo.ts" diff={'@@ -1,1 +1,1 @@\n-const x = 1;\n+const x = 2;\n'} />,
    );
    expect(diffHtml).toContain('verdor-code-editor');
    expect(diffHtml).toContain('data-lang="typescript"');

    setVerdorClientForTests({ updatePreferences: vi.fn(async () => ({})) } as unknown as VerdorClient);
    const revBefore = useUiStore.getState().resolvedFonts.codeRevision;
    useUiStore.getState().setCodeFontScale('lg');
    expect(useUiStore.getState().resolvedFonts.codeRevision).toBe(revBefore + 1);
  });

  it('GitChangeRow 绑定代码字体且行高随 codeScale 精确在 26/28/30px 间切换', () => {
    setVerdorClientForTests({ updatePreferences: vi.fn(async () => ({})) } as unknown as VerdorClient);
    const file = { path: 'src/renderer/lib/fonts/resolver.ts', status: 'M', staged: false };

    const mdHtml = renderToStaticMarkup(
      <GitChangeRow file={file} active={false} onSelect={() => {}} />,
    );
    expect(mdHtml).toContain('height:28px');
    expect(mdHtml).toContain('data-slot="git-file-name"');
    expect(mdHtml).toContain('font-mono');
    expect(mdHtml).toContain('text-[length:var(--code-font-size)]');

    useUiStore.getState().setCodeFontScale('sm');
    const smHtml = renderToStaticMarkup(
      <GitChangeRow file={file} active={false} onSelect={() => {}} />,
    );
    expect(smHtml).toContain('height:26px');

    useUiStore.getState().setCodeFontScale('lg');
    const lgHtml = renderToStaticMarkup(
      <GitChangeRow file={file} active={false} onSelect={() => {}} />,
    );
    expect(lgHtml).toContain('height:30px');
  });

  it('clearActiveTerminalWebglAtlas 仅清理当前活跃终端槽位的 WebGL 纹理图集', () => {
    const clearA = vi.fn();
    const disposeA = vi.fn();
    const releaseA = acquireTerminalWebgl(
      'task-a',
      () => ({
        dispose: disposeA,
        onContextLoss: () => ({ dispose: vi.fn() }),
        clearTextureAtlas: clearA,
      }),
      () => {},
    );

    expect(clearActiveTerminalWebglAtlas('task-other')).toBe(false);
    expect(clearA).not.toHaveBeenCalled();

    expect(clearActiveTerminalWebglAtlas('task-a')).toBe(true);
    expect(clearA).toHaveBeenCalledOnce();

    releaseA();
    expect(clearActiveTerminalWebglAtlas('task-a')).toBe(false);
    expect(disposeA).toHaveBeenCalledOnce();
  });

  it('FontSettingsSection 渲染三域选择器、三档代码字号、代码连字开关、条件恢复默认与预览条', () => {
    setVerdorClientForTests({ updatePreferences: vi.fn(async () => ({})) } as unknown as VerdorClient);

    const defaultHtml = renderToStaticMarkup(<FontSettingsSection />);
    expect(defaultHtml).toContain('data-slot="settings-fonts-section"');
    expect(defaultHtml).toContain('data-slot="settings-font-ui"');
    expect(defaultHtml).toContain('data-slot="settings-font-prose"');
    expect(defaultHtml).toContain('data-slot="settings-font-code"');
    expect(defaultHtml).toContain('data-slot="settings-font-code-scale"');
    expect(defaultHtml).toContain('data-slot="settings-font-code-ligatures-switch"');
    expect(defaultHtml).toContain('data-slot="settings-font-preview"');
    expect(defaultHtml).toContain('内置 JetBrains Mono');
    expect(defaultHtml).toContain('跟随软件界面');
    // 全默认态不展示「恢复默认」按钮
    expect(defaultHtml).not.toContain('data-slot="settings-font-reset"');

    // 修改后展示「恢复默认」按钮
    useUiStore.getState().setCodeFontScale('lg');
    const modifiedHtml = renderToStaticMarkup(<FontSettingsSection />);
    expect(modifiedHtml).toContain('data-slot="settings-font-reset"');
    expect(modifiedHtml).toContain('恢复默认');
  });

  it('FontFamilyCombobox 仅保留唯一外层滚动容器并将本机字体虚拟列表挂于同滚动流（防双滚动条与空列表回退）', () => {
    const comboboxSource = readFileSync(
      resolve(__dirname, '../../../src/renderer/features/harness-config/FontFamilyCombobox.tsx'),
      'utf8',
    );
    const overflowMatches = comboboxSource.match(/overflow-y-auto/g) ?? [];
    expect(overflowMatches).toHaveLength(1);
    expect(comboboxSource).toContain('data-slot="font-combobox-list"');
    expect(comboboxSource).toContain('scrollMargin');
    expect(comboboxSource).toContain('initialRect');
  });
});
