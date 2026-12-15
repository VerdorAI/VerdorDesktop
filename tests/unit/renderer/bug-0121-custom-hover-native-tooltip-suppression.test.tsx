import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CustomHoverSurfaceProvider,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  restoreNativeTitlesInSubtree,
  suppressNativeTitlesInSubtree,
} from '@/components/ui';
import { DiffFlipCounter } from '@/features/chat-timeline/DiffFlipCounter';
import {
  InlineLabel,
  LinkHoverCard,
  classifyLinkTarget,
  createInlineLabelPresentation,
} from '@/features/link-preview';

interface MockElement {
  hasAttribute: (name: string) => boolean;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  querySelectorAll: (selector: string) => MockElement[];
  _children: MockElement[];
}

/** 纯 Node 测试用极简 DOM 属性节点，验证 DOM 级原生 title 暂存与还原逻辑（遵循 spec/0003 无 jsdom）。 */
function createMockElement(initialAttrs: Record<string, string>, children: MockElement[] = []): MockElement {
  const attrs = new Map<string, string>(Object.entries(initialAttrs));
  const el: MockElement = {
    hasAttribute: (name: string) => attrs.has(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
    removeAttribute: (name: string) => {
      attrs.delete(name);
    },
    querySelectorAll: (selector: string) => {
      const matched: MockElement[] = [];
      const attrMatch = selector.match(/^\[([^\]]+)\]$/);
      const attrName = attrMatch?.[1] ?? '';
      const walk = (nodes: MockElement[]) => {
        for (const node of nodes) {
          if (attrName && node.hasAttribute(attrName)) {
            matched.push(node);
          }
          walk(node._children);
        }
      };
      walk(children);
      return matched;
    },
    _children: children,
  };
  return el;
}

describe('BUG 0121 · 自定义 HoverCard / Tooltip 统一原生 title 抑制策略', () => {
  it('LinkHoverCard 包裹 DiffFlipCounter(asSpan) 时彻底抑制原生 title，同时保留无障碍描述；独立使用时保留原生 title', () => {
    const filePath = 'src/renderer/stores/session.store.ts';
    const route = classifyLinkTarget(filePath);

    const wrappedHtml = renderToStaticMarkup(
      <LinkHoverCard
        href={filePath}
        route={route}
        linkText={filePath}
        workspaceRoot="/repo/VerdorDesktop"
        bareTrigger
        title={filePath}
      >
        <DiffFlipCounter added={52} removed={27} filePath={filePath} asSpan />
      </LinkHoverCard>,
    );

    expect(wrappedHtml).not.toContain(' title="');
    expect(wrappedHtml).toContain('aria-label="新增 52 行，删除 27 行，点击查看差异"');
    expect(wrappedHtml).toContain(`aria-description="点击查看 ${filePath} 完整 Diff"`);
    expect(wrappedHtml).toContain('data-open-diff="true"');

    const standaloneHtml = renderToStaticMarkup(
      <DiffFlipCounter added={52} removed={27} filePath={filePath} />,
    );
    expect(standaloneHtml).toContain(`title="点击查看 ${filePath} 完整 Diff"`);
  });

  it('InlineLabel 处于 LinkHoverCard 内即使未传 title={null} 也会自动抑制原生 title，独立渲染时保留', () => {
    const filePath = 'src/renderer/app/App.tsx';
    const route = classifyLinkTarget(filePath);
    const presentation = createInlineLabelPresentation({
      kind: 'file',
      displayName: 'App.tsx',
      targetKey: filePath,
    });

    const wrappedHtml = renderToStaticMarkup(
      <LinkHoverCard href={filePath} route={route} linkText="App.tsx" bareTrigger>
        <InlineLabel presentation={presentation} />
      </LinkHoverCard>,
    );
    expect(wrappedHtml).not.toContain(' title="');
    expect(wrappedHtml).toContain(`aria-description="${filePath}"`);

    const standaloneHtml = renderToStaticMarkup(<InlineLabel presentation={presentation} />);
    expect(standaloneHtml).toContain(`title="${filePath}"`);
  });

  it('TooltipTrigger 自动剥离触发器与 render 元素上的原生 title，并向子树广播抑制上下文', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<button type="button" title="刷新列表" />}>
            <DiffFlipCounter added={3} removed={1} filePath="README.md" asSpan />
          </TooltipTrigger>
          <TooltipContent>刷新列表</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );

    expect(html).not.toContain(' title="');
    expect(html).toContain('aria-description="刷新列表"');
  });

  it('CustomHoverSurfaceProvider active={false} 允许降级态回退原生 title', () => {
    const html = renderToStaticMarkup(
      <CustomHoverSurfaceProvider active={false}>
        <DiffFlipCounter added={4} removed={2} filePath="src/main.ts" asSpan />
      </CustomHoverSurfaceProvider>,
    );

    expect(html).toContain('title="点击查看 src/main.ts 完整 Diff"');
  });

  it('DOM 防御性兜底守护暂存并清除子树中意外原生 title，移出后无损还原且保持无障碍语义', () => {
    const childWithoutAria = createMockElement({ title: '子元素提示' });
    const childWithAria = createMockElement({ title: '已置顶对话', 'aria-label': '已置顶对话' });
    const root = createMockElement({ title: '根触发器提示' }, [childWithoutAria, childWithAria]);

    suppressNativeTitlesInSubtree(root as unknown as HTMLElement);

    expect(root.getAttribute('title')).toBeNull();
    expect(root.getAttribute('data-verdor-suppressed-title')).toBe('根触发器提示');
    expect(root.getAttribute('aria-description')).toBe('根触发器提示');

    expect(childWithoutAria.getAttribute('title')).toBeNull();
    expect(childWithoutAria.getAttribute('aria-description')).toBe('子元素提示');

    expect(childWithAria.getAttribute('title')).toBeNull();
    expect(childWithAria.getAttribute('aria-label')).toBe('已置顶对话');
    expect(childWithAria.getAttribute('aria-description')).toBeNull();

    restoreNativeTitlesInSubtree(root as unknown as HTMLElement);

    expect(root.getAttribute('title')).toBe('根触发器提示');
    expect(root.getAttribute('data-verdor-suppressed-title')).toBeNull();
    expect(root.getAttribute('aria-description')).toBeNull();

    expect(childWithoutAria.getAttribute('title')).toBe('子元素提示');
    expect(childWithoutAria.getAttribute('aria-description')).toBeNull();

    expect(childWithAria.getAttribute('title')).toBe('已置顶对话');
    expect(childWithAria.getAttribute('aria-label')).toBe('已置顶对话');
  });
});
