import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PromptInput, PromptInputTextarea } from '@/components/ui/prompt-input';
import { InlineRichEditor } from '@/features/composer/InlineRichEditor';

describe('输入框默认屏蔽内置英文拼写检查（spellcheck=false）', () => {
  it('InlineRichEditor 显式关闭 spellCheck / autoCorrect / autoCapitalize', () => {
    const html = renderToStaticMarkup(
      <InlineRichEditor
        draftMarkup=""
        syncVersion={0}
        onDraftMarkupChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(html).toContain('data-slot="composer-inline-editor"');
    expect(html).toMatch(/spellcheck="false"/i);
    expect(html).toMatch(/autocorrect="off"/i);
    expect(html).toMatch(/autocapitalize="off"/i);
  });

  it('PromptInputTextarea 默认关闭 spellCheck，且允许调用方显式覆写', () => {
    const defaultHtml = renderToStaticMarkup(
      <PromptInput>
        <PromptInputTextarea />
      </PromptInput>,
    );
    expect(defaultHtml).toMatch(/spellcheck="false"/i);

    const optedInHtml = renderToStaticMarkup(
      <PromptInput>
        <PromptInputTextarea spellCheck />
      </PromptInput>,
    );
    expect(optedInHtml).toMatch(/spellcheck="true"/i);
  });

  it('index.html 在 body 层继承关闭 spellcheck 以覆盖 Web SPA 运行时', () => {
    const htmlPath = path.resolve(process.cwd(), 'index.html');
    const content = fs.readFileSync(htmlPath, 'utf8');
    expect(content).toMatch(/<body\b[^>]*\bspellcheck="false"/i);
  });
});
