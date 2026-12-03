import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { CodeBlock } from '@/components/common/CodeBlock';
import { MermaidDiagram, renderMermaidWithPele } from '@/components/common/MermaidDiagram';
import { STREAMDOWN_COMPONENTS } from '@/features/chat-timeline/markdownConfig';

describe('MermaidDiagram & Pele offline renderer', () => {
  it.each([
    {
      name: 'flowchart',
      source: 'flowchart LR\n  A[幽篁桌面] --> B[Pele 引擎]',
      expectedType: 'flowchart',
      expectedLabel: 'Pele 引擎',
    },
    {
      name: 'sequenceDiagram',
      source: 'sequenceDiagram\n  Desktop->>Daemon: ReadWorkspaceFile\n  Daemon-->>Desktop: Markdown',
      expectedType: 'sequence',
      expectedLabel: 'ReadWorkspaceFile',
    },
  ])(
    'renders $name diagram offline into sanitized responsive SVG via pele/lazy',
    async ({ source, expectedType, expectedLabel }) => {
      const result = await renderMermaidWithPele(source, { idPrefix: 'unit-pele-' });
      expect(result.type).toBe(expectedType);
      expect(result.svg.startsWith('<svg')).toBe(true);
      expect(result.svg).toContain(expectedLabel);
      expect(result.svg).not.toMatch(/<script\b|<foreignObject\b|\sonclick=/i);
    },
  );

  it('rejects empty and unsupported syntax cleanly without silent zero-value SVG', async () => {
    await expect(renderMermaidWithPele('   ')).rejects.toThrow();
    await expect(renderMermaidWithPele('notARealDiagramType ??? !!!')).rejects.toThrow();
  });

  it('routes fenced mermaid blocks in STREAMDOWN_COMPONENTS.pre to MermaidDiagram while keeping CodeBlock for code', () => {
    const preRenderer = STREAMDOWN_COMPONENTS.pre;
    expect(typeof preRenderer).toBe('function');

    const mermaidEl = (preRenderer as (props: { children?: React.ReactNode }) => React.ReactElement)({
      children: React.createElement('code', { className: 'language-mermaid' }, 'flowchart TD\n  A --> B\n'),
    });
    expect(mermaidEl.type).toBe(MermaidDiagram);
    expect((mermaidEl.props as { code?: string }).code).toBe('flowchart TD\n  A --> B');

    const tsEl = (preRenderer as (props: { children?: React.ReactNode }) => React.ReactElement)({
      children: React.createElement('code', { className: 'language-ts' }, 'export const n = 1;\n'),
    });
    expect(tsEl.type).toBe(CodeBlock);
    expect((tsEl.props as { language?: string }).language).toBe('ts');
  });
});
