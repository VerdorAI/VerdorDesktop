import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AiBrandIcon,
  HarnessBrandIcon,
  ModelBrandIcon,
  getSyncBrandRenderAsset,
  loadBrandRenderAsset,
  resolveAiBrandId,
  resolveModelBrandId,
} from '@/components/icons';
import { ProviderBrandBadge } from '@/features/composer/ProviderSelectorPopover';

describe('AI 品牌图标解析器（design/0026）', () => {
  it('覆盖全部 13 个预置具名智能体并精确区分 claudecode / claude 与 geminicli / gemini', () => {
    expect(resolveAiBrandId({ providerId: 'bamboo', harnessKind: 'HARNESS_KIND_BAMBOO' })).toBe(
      'bamboo',
    );
    expect(resolveAiBrandId({ providerId: 'pi', harnessKind: 'HARNESS_KIND_PI' })).toBe('pi');
    expect(
      resolveAiBrandId({ providerId: 'claude-code', harnessKind: 'HARNESS_KIND_CLAUDE_CODE' }),
    ).toBe('claudecode');
    expect(resolveAiBrandId({ providerId: 'codex', harnessKind: 'HARNESS_KIND_CODEX' })).toBe(
      'codex',
    );
    expect(
      resolveAiBrandId({ providerId: 'antigravity', harnessKind: 'HARNESS_KIND_ANTIGRAVITY' }),
    ).toBe('antigravity');
    expect(
      resolveAiBrandId({ providerId: 'gemini-cli', harnessKind: 'HARNESS_KIND_ACP' }),
    ).toBe('geminicli');
    expect(resolveAiBrandId({ providerId: 'opencode', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'opencode',
    );
    expect(resolveAiBrandId({ providerId: 'cursor', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'cursor',
    );
    expect(resolveAiBrandId({ providerId: 'kiro', harnessKind: 'HARNESS_KIND_ACP' })).toBe('kiro');
    expect(resolveAiBrandId({ providerId: 'kimi-code', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'kimi',
    );
    expect(resolveAiBrandId({ providerId: 'qwen-code', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'qwen',
    );
    expect(resolveAiBrandId({ providerId: 'cline', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'cline',
    );
    expect(
      resolveAiBrandId({ providerId: 'github-copilot', harnessKind: 'HARNESS_KIND_ACP' }),
    ).toBe('githubcopilot');
    expect(
      resolveAiBrandId({ providerId: 'deepseek-harness', harnessKind: 'HARNESS_KIND_ACP' }),
    ).toBe('deepseek');
    expect(resolveAiBrandId({ providerId: 'dsh', harnessKind: 'HARNESS_KIND_ACP' })).toBe(
      'deepseek',
    );
  });

  it('自定义未知网关诚实返回 null，不强行冒充官方品牌', () => {
    expect(resolveAiBrandId({ providerId: 'xlf-gateway', apiStyle: 'openai-responses' })).toBeNull();
    expect(resolveAiBrandId({ providerId: 'corp-internal-proxy' })).toBeNull();
    expect(resolveAiBrandId({ harnessKind: 'HARNESS_KIND_ACP' })).toBeNull();
    expect(
      resolveAiBrandId({
        providerId: 'xlf-gateway',
        apiStyle: 'anthropic-messages',
        fallbackToApiStyle: true,
      }),
    ).toBe('anthropic');
  });

  it('模型家族解析优先提取真实模型名并兼容复合 provider/model 路径', () => {
    expect(resolveModelBrandId('openrouter/anthropic/claude-sonnet-4-5', 'openrouter')).toBe(
      'claude',
    );
    expect(resolveModelBrandId('google/gemini-2.5-pro:free', 'openrouter')).toBe('gemini');
    expect(resolveModelBrandId('gpt-5.2-codex', 'openai')).toBe('codex');
    expect(resolveModelBrandId('o3-mini', 'openai')).toBe('openai');
    expect(resolveModelBrandId('deepseek-r1', 'deepseek')).toBe('deepseek');
    expect(resolveModelBrandId('qwen3-coder-plus', 'dashscope')).toBe('qwen');
    expect(resolveModelBrandId('MiniMax-M2.5', 'minimax')).toBe('minimax');
    expect(resolveModelBrandId('kimi-k2-0905', 'moonshot')).toBe('kimi');
    expect(resolveModelBrandId('glm-4.7', 'zhipu')).toBe('zhipu');
    expect(resolveModelBrandId('corp-custom-v1')).toBeNull();
  });
});

describe('AiBrandIcon 双通道渲染与业务消费点', () => {
  it('Tier 0 原生图标保留本地 SVG 渲染（Bamboo），Pi 统一接入 lobe 单色 mask 资产', () => {
    const bambooHtml = renderToStaticMarkup(<AiBrandIcon providerId="bamboo" size={18} />);
    expect(bambooHtml).toContain('data-brand-id="bamboo"');
    expect(bambooHtml).toContain('data-render-mode="native"');
    expect(bambooHtml).toContain('<svg');

    const piHtml = renderToStaticMarkup(<AiBrandIcon providerId="pi" size={18} />);
    expect(piHtml).toContain('data-brand-id="pi"');
    expect(piHtml).toContain('data-render-mode="mask"');
    expect(decodeURIComponent(piHtml)).toMatch(/pi\.svg|<title>Pi<\/title>/);

    const sidebarPiHtml = renderToStaticMarkup(
      <HarnessBrandIcon kind="HARNESS_KIND_PI" providerId="pi" size={14} variant="color" />,
    );
    expect(sidebarPiHtml).toContain('data-brand-id="pi"');
    expect(sidebarPiHtml).toContain('data-render-mode="mask"');
    expect(decodeURIComponent(sidebarPiHtml)).toMatch(/pi\.svg|<title>Pi<\/title>/);
  });

  it('多色标走 <img> 通道免疫 ID 碰撞，且 Codex 白底多色标附带浅色光学保护环', () => {
    const claudeCodeHtml = renderToStaticMarkup(
      <AiBrandIcon providerId="claude-code" size={16} />,
    );
    expect(claudeCodeHtml).toContain('<img');
    expect(claudeCodeHtml).toContain('data-brand-id="claudecode"');
    expect(claudeCodeHtml).toContain('data-render-mode="img"');

    const codexHtml = renderToStaticMarkup(<AiBrandIcon providerId="codex" size={16} />);
    expect(codexHtml).toContain('<img');
    expect(codexHtml).toContain('data-brand-id="codex"');
    expect(codexHtml).toContain('ring-border/70');

    // kimi-color.svg 混用 currentColor，暗色主题自动纯 CSS 切换为单色 mask 通道以保障对比度
    const kimiHtml = renderToStaticMarkup(<AiBrandIcon providerId="kimi-code" size={16} />);
    expect(kimiHtml).toContain('data-brand-id="kimi"');
    expect(kimiHtml).toContain('dark:hidden');
    expect(kimiHtml).toContain('hidden dark:inline-block');
  });

  it('单色标与强制 mono 模式走 CSS mask-image + currentColor 通道以适配双主题', () => {
    const mcpHtml = renderToStaticMarkup(
      <AiBrandIcon brand="mcp" variant="mono" size={16} className="text-primary" />,
    );
    expect(mcpHtml).toContain('data-brand-id="mcp"');
    expect(mcpHtml).toContain('data-render-mode="mask"');
    expect(mcpHtml).toContain('mask-image:url(');
    expect(mcpHtml).toContain('background-color:currentColor');
    expect(mcpHtml).not.toContain('<img');

    const openCodeHtml = renderToStaticMarkup(<AiBrandIcon providerId="opencode" size={16} />);
    expect(openCodeHtml).toContain('data-brand-id="opencode"');
    expect(openCodeHtml).toContain('data-render-mode="mask"');

    const monoClaudeHtml = renderToStaticMarkup(
      <HarnessBrandIcon kind="HARNESS_KIND_CLAUDE_CODE" variant="mono" size={14} />,
    );
    expect(monoClaudeHtml).toContain('data-brand-id="claudecode"');
    expect(monoClaudeHtml).toContain('data-render-mode="mask"');
  });

  it('ModelBrandIcon 命中已知家族时渲染品牌标，未知私有自定义模型静默不渲染首字母方块', () => {
    const claudeModelHtml = renderToStaticMarkup(
      <ModelBrandIcon modelId="anthropic/claude-sonnet-4-5" size={14} />,
    );
    expect(claudeModelHtml).toContain('data-brand-id="claude"');
    expect(claudeModelHtml).toContain('data-render-mode="img"');

    const customModelHtml = renderToStaticMarkup(
      <ModelBrandIcon modelId="corp-custom-v1" size={14} />,
    );
    expect(customModelHtml).toBe('');
  });

  it('ProviderBrandBadge 覆盖 OpenCode / Cursor / Kiro / Kimi / Antigravity 并在未知网关回退首字母徽章', () => {
    const kiroHtml = renderToStaticMarkup(
      <ProviderBrandBadge providerId="kiro" displayName="Kiro CLI" harnessKind="HARNESS_KIND_ACP" />,
    );
    expect(kiroHtml).toContain('data-brand-id="kiro"');
    expect(kiroHtml).toContain('data-render-mode="img"');

    const cursorHtml = renderToStaticMarkup(
      <ProviderBrandBadge
        providerId="cursor"
        displayName="Cursor Agent"
        harnessKind="HARNESS_KIND_ACP"
      />,
    );
    expect(cursorHtml).toContain('data-brand-id="cursor"');
    expect(cursorHtml).toContain('data-render-mode="mask"');

    const unknownHtml = renderToStaticMarkup(
      <ProviderBrandBadge providerId="my-gateway" displayName="My Gateway" />,
    );
    expect(unknownHtml).toContain('data-brand-id="fallback"');
    expect(unknownHtml).toContain('>M<');
  });

  it('Tier 2 长尾品牌支持按需异步加载并命中模块级缓存', async () => {
    const together = await loadBrandRenderAsset('together', 'color');
    expect(together).not.toBeNull();
    expect(together?.mode).toBe('img');
    expect(getSyncBrandRenderAsset('together', 'color')).toEqual(together);

    const groq = await loadBrandRenderAsset('groq', 'color');
    expect(groq).not.toBeNull();
    expect(groq?.mode).toBe('mask');
    expect(getSyncBrandRenderAsset('groq', 'color')).toEqual(groq);
  });
});
