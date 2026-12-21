import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import {
  ModalLayerContext,
  ModalOcclusionTracker,
  useIsInsideModal,
} from '@/components/ui/modal-layer-context';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/ui.store';

describe('Wave 2 · @base-ui/react 基础原语封装契约', () => {
  afterEach(() => {
    useUiStore.getState().reset();
  });

  describe('Button 零嵌套渲染与 asChild / render 兼容', () => {
    it('默认渲染单个 <button> 且带 data-slot="button" 与默认 type="button"', () => {
      const html = renderToStaticMarkup(
        React.createElement(Button, { variant: 'outline', size: 'sm' }, '保存'),
      );
      expect(html).toContain('data-slot="button"');
      expect(html).toContain('type="button"');
      expect(html).toContain('>保存</button>');
      expect(html.match(/<button\b/g)?.length).toBe(1);
    });

    it('asChild 传入 <a> 时渲染单个 <a>，绝不产生嵌套 <button>', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          Button,
          { asChild: true, variant: 'ghost' },
          React.createElement('a', { href: '#docs' }, '查看文档'),
        ),
      );
      expect(html).toContain('<a ');
      expect(html).toContain('href="#docs"');
      expect(html).toContain('data-slot="button"');
      expect(html).not.toContain('<button');
    });

    it('render prop 传入自定义 <button> 时零嵌套且保留 buttonVariants 导出', () => {
      expect(typeof buttonVariants).toBe('function');
      const html = renderToStaticMarkup(
        React.createElement(
          Button,
          {
            render: React.createElement('button', { type: 'submit' }),
          },
          '提交',
        ),
      );
      expect(html.match(/<button\b/g)?.length).toBe(1);
      expect(html).toContain('type="submit"');
      expect(html).toContain('data-slot="button"');
    });
  });

  describe('Separator / Tabs / Collapsible 静态渲染与 data-slot', () => {
    it('Separator 支持 horizontal / vertical 方向与 data-slot="separator"', () => {
      const horizontalHtml = renderToStaticMarkup(React.createElement(Separator));
      expect(horizontalHtml).toContain('data-slot="separator"');
      expect(horizontalHtml).toContain('aria-orientation="horizontal"');

      const verticalHtml = renderToStaticMarkup(
        React.createElement(Separator, { orientation: 'vertical' }),
      );
      expect(verticalHtml).toContain('data-slot="separator"');
      expect(verticalHtml).toContain('aria-orientation="vertical"');
      expect(verticalHtml).toContain('role="none"');

      const semanticHtml = renderToStaticMarkup(
        React.createElement(Separator, { decorative: false }),
      );
      expect(semanticHtml).toContain('data-slot="separator"');
      expect(semanticHtml).toContain('role="separator"');
      expect(semanticHtml).not.toContain('aria-hidden="true"');
    });

    it('Tabs / TabsList / TabsTrigger / TabsContent 渲染完整结构与 data-slot', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          Tabs,
          { defaultValue: 'overview' },
          React.createElement(
            TabsList,
            null,
            React.createElement(TabsTrigger, { value: 'overview' }, '概览'),
            React.createElement(TabsTrigger, { value: 'diff' }, '变更'),
          ),
          React.createElement(TabsContent, { value: 'overview' }, '概览内容'),
          React.createElement(TabsContent, { value: 'diff' }, '变更内容'),
        ),
      );
      expect(html).toContain('data-slot="tabs"');
      expect(html).toContain('data-slot="tabs-list"');
      expect(html).toContain('data-slot="tabs-trigger"');
      expect(html).toContain('data-slot="tabs-content"');
      expect(html).toContain('概览内容');
    });

    it('Collapsible 在展开态渲染触发器与内容区', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          Collapsible,
          { defaultOpen: true },
          React.createElement(CollapsibleTrigger, null, '展开详情'),
          React.createElement(CollapsibleContent, null, '折叠体内容'),
        ),
      );
      expect(html).toContain('data-open=""');
      expect(html).toContain('data-panel-open=""');
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('展开详情');
      expect(html).toContain('折叠体内容');
    });
  });

  describe('Popover / Tooltip / Dialog / Drawer / ScrollArea 导出与触发器渲染', () => {
    it('全部 @base-ui/react 封装模块导出完整且可正常渲染触发器', () => {
      expect(Popover).toBeDefined();
      expect(PopoverTrigger).toBeDefined();
      expect(PopoverContent).toBeDefined();
      expect(PopoverAnchor).toBeDefined();

      expect(TooltipProvider).toBeDefined();
      expect(Tooltip).toBeDefined();
      expect(TooltipTrigger).toBeDefined();
      expect(TooltipContent).toBeDefined();

      expect(Dialog).toBeDefined();
      expect(DialogPortal).toBeDefined();
      expect(DialogOverlay).toBeDefined();
      expect(DialogClose).toBeDefined();
      expect(DialogTrigger).toBeDefined();
      expect(DialogContent).toBeDefined();
      expect(DialogHeader).toBeDefined();
      expect(DialogFooter).toBeDefined();
      expect(DialogTitle).toBeDefined();
      expect(DialogDescription).toBeDefined();

      expect(Drawer).toBeDefined();
      expect(DrawerPortal).toBeDefined();
      expect(DrawerOverlay).toBeDefined();
      expect(DrawerTrigger).toBeDefined();
      expect(DrawerClose).toBeDefined();
      expect(DrawerContent).toBeDefined();
      expect(DrawerHeader).toBeDefined();
      expect(DrawerFooter).toBeDefined();
      expect(DrawerTitle).toBeDefined();
      expect(DrawerDescription).toBeDefined();

      expect(ScrollArea).toBeDefined();
      expect(ScrollBar).toBeDefined();

      const popoverHtml = renderToStaticMarkup(
        React.createElement(
          Popover,
          null,
          React.createElement(PopoverTrigger, null, '打开浮层'),
          React.createElement(PopoverContent, null, '浮层内容'),
        ),
      );
      expect(popoverHtml).toContain('打开浮层');

      const tooltipHtml = renderToStaticMarkup(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(
            Tooltip,
            null,
            React.createElement(TooltipTrigger, null, '提示触发'),
            React.createElement(TooltipContent, null, '提示正文'),
          ),
        ),
      );
      expect(tooltipHtml).toContain('提示触发');

      const scrollHtml = renderToStaticMarkup(
        React.createElement(ScrollArea, null, React.createElement('div', null, '滚动内容')),
      );
      expect(scrollHtml).toContain('data-slot="scroll-area"');
      expect(scrollHtml).toContain('滚动内容');

      const headerHtml = renderToStaticMarkup(
        React.createElement(DialogHeader, null, '标题'),
      );
      expect(headerHtml).toContain('data-slot="dialog-header"');
      expect(headerHtml).toContain('min-w-0');

      const footerHtml = renderToStaticMarkup(
        React.createElement(DialogFooter, null, '操作'),
      );
      expect(footerHtml).toContain('data-slot="dialog-footer"');
      expect(footerHtml).toContain('min-w-0');
    });

    it('DialogContent 默认采用 grid-cols-1 min-w-0 锁定单列宽度防止长内容破框溢出', () => {
      const renderFn = (
        DialogContent as unknown as {
          render: (
            props: React.ComponentProps<typeof DialogContent>,
            ref: React.Ref<HTMLDivElement>,
          ) => React.ReactElement;
        }
      ).render;

      const findPopupClassName = (node: React.ReactNode): string | null => {
        if (!React.isValidElement(node)) return null;
        const props = node.props as {
          'data-slot'?: string;
          className?: string;
          children?: React.ReactNode;
        };
        if (props['data-slot'] === 'dialog-content' && typeof props.className === 'string') {
          return props.className;
        }
        let found: string | null = null;
        React.Children.forEach(props.children, (child) => {
          if (!found) found = findPopupClassName(child);
        });
        return found;
      };

      // 绕过 useContext/useEffect Hook 依赖，仅在 SSR renderToStaticMarkup 外核验默认样式装配
      const rendered = renderToStaticMarkup(
        React.createElement(() => {
          const tree = renderFn({ className: 'max-w-[480px]' }, null);
          const popupClass = findPopupClassName(tree) ?? '';
          return React.createElement('span', { 'data-popup-class': popupClass });
        }),
      );
      expect(rendered).toContain('grid-cols-1');
      expect(rendered).toContain('min-w-0');
      expect(rendered).toContain('max-w-[480px]');
    });
  });

  describe('ModalLayerContext 与 ModalOcclusionTracker 遮挡计数契约', () => {
    it('useIsInsideModal 默认返回 false，在 ModalLayerContext.Provider 内返回 true', () => {
      const Probe: React.FC = () =>
        React.createElement('span', null, useIsInsideModal() ? 'inside' : 'outside');

      expect(renderToStaticMarkup(React.createElement(Probe))).toContain('outside');
      expect(
        renderToStaticMarkup(
          React.createElement(
            ModalLayerContext.Provider,
            { value: true },
            React.createElement(Probe),
          ),
        ),
      ).toContain('inside');
    });

    it('ModalOcclusionTracker 可正常渲染且 useUiStore.adjustModalOpenCount 精确维护非负遮挡计数', () => {
      expect(ModalOcclusionTracker.displayName).toBe('ModalOcclusionTracker');
      expect(renderToStaticMarkup(React.createElement(ModalOcclusionTracker))).toBe('');

      expect(useUiStore.getState().modalOpenCount).toBe(0);
      useUiStore.getState().adjustModalOpenCount(1);
      useUiStore.getState().adjustModalOpenCount(1);
      expect(useUiStore.getState().modalOpenCount).toBe(2);

      useUiStore.getState().adjustModalOpenCount(-1);
      expect(useUiStore.getState().modalOpenCount).toBe(1);

      useUiStore.getState().adjustModalOpenCount(-5);
      expect(useUiStore.getState().modalOpenCount).toBe(0);
    });
  });
});
