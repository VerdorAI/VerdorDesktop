import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  computeAnchoredPortalStyle,
  renderAnchoredPortal,
} from '@/components/ui/anchored-portal';
import { HashMentionPopover } from '@/features/composer/HashMentionPopover';
import { MentionPopover } from '@/features/composer/MentionPopover';
import { SlashCommandPopover } from '@/features/composer/SlashCommandPopover';

const RENDERER_ROOT = path.resolve(__dirname, '../../../src/renderer');

function readRendererFile(relPath: string): string {
  return fs.readFileSync(path.join(RENDERER_ROOT, relPath), 'utf8');
}

describe('悬浮层 Z-Index 层级与跨容器 Portal 回归护栏', () => {
  it('globals.css 的 6 级 Z-Index 梯队严格保证 --z-popover 高于 Sidebar 与 RSide', () => {
    const css = readRendererFile('styles/globals.css');
    const parseToken = (name: string): number => {
      const match = css.match(new RegExp(`${name}:\\s*(\\d+)`));
      expect(match, `缺少 ${name}`).not.toBeNull();
      return Number(match![1]);
    };

    const localFloat = parseToken('--z-local-float');
    const sideFloat = parseToken('--z-side-float');
    const sheetFloat = parseToken('--z-sheet-float');
    const popover = parseToken('--z-popover');
    const modal = parseToken('--z-modal');
    const toast = parseToken('--z-toast');

    expect(localFloat).toBeLessThan(sideFloat);
    expect(sideFloat).toBeLessThan(sheetFloat);
    expect(sheetFloat).toBeLessThan(popover);
    expect(popover).toBeLessThan(modal);
    expect(modal).toBeLessThan(toast);
  });

  it('computeAnchoredPortalStyle 正确计算底/顶锚点位置并在临近视口边缘时防裁剪钳位', () => {
    // 1. 正常 bottom-start：紧贴触发按钮下方 offset=6px
    expect(
      computeAnchoredPortalStyle({
        anchorRect: { left: 260, right: 340, top: 14, bottom: 42 },
        popupSize: { width: 364, height: 320 },
        viewport: { width: 1280, height: 800 },
        placement: 'bottom-start',
        offset: 6,
        viewportPadding: 12,
      }),
    ).toEqual({
      position: 'fixed',
      margin: 0,
      left: 260,
      top: 48,
    });

    // 2. 右侧存在 RSide 或触发按钮偏右时，left 自动向左钳位保留 12px 安全边
    expect(
      computeAnchoredPortalStyle({
        anchorRect: { left: 820, right: 880, top: 14, bottom: 42 },
        popupSize: { width: 364, height: 320 },
        viewport: { width: 1000, height: 800 },
        placement: 'bottom-start',
        offset: 6,
        viewportPadding: 12,
      }),
    ).toEqual({
      position: 'fixed',
      margin: 0,
      left: 1000 - 364 - 12,
      top: 48,
    });

    // 3. bottom-end 对齐右边缘且不越界左侧
    expect(
      computeAnchoredPortalStyle({
        anchorRect: { left: 100, right: 200, top: 14, bottom: 42 },
        popupSize: { width: 364, height: 320 },
        viewport: { width: 1000, height: 800 },
        placement: 'bottom-end',
        offset: 6,
        viewportPadding: 12,
      }),
    ).toEqual({
      position: 'fixed',
      margin: 0,
      left: 12,
      top: 48,
    });

    // 4. top-start（输入舱补全弹窗）：bottom 锁定于锚点上方 offset=8px
    expect(
      computeAnchoredPortalStyle({
        anchorRect: { left: 320, right: 760, top: 620, bottom: 720 },
        popupSize: { width: 420, height: 260 },
        viewport: { width: 1280, height: 800 },
        placement: 'top-start',
        offset: 8,
        viewportPadding: 12,
      }),
    ).toEqual({
      position: 'fixed',
      margin: 0,
      left: 320,
      bottom: 800 - 620 + 8,
    });

    // 5. 锚点缺失时仍输出可见的视口兜底坐标
    expect(
      computeAnchoredPortalStyle({
        anchorRect: null,
        popupSize: { width: 364, height: 200 },
        viewport: { width: 1280, height: 800 },
        placement: 'bottom-start',
        offset: 6,
        viewportPadding: 12,
      }),
    ).toEqual({
      position: 'fixed',
      top: 12,
      left: 12,
      margin: 0,
    });
  });

  it('无 DOM 测试环境下 renderAnchoredPortal 原地回退渲染并保留 Z-30 类名', () => {
    const node = React.createElement('div', { 'data-slot': 'portal-probe' }, 'probe');
    expect(renderAnchoredPortal(node)).toBe(node);

    const slashHtml = renderToStaticMarkup(
      React.createElement(SlashCommandPopover, {
        open: true,
        query: '',
        commands: [],
        skills: [],
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(slashHtml).toContain('data-slot="slash-command-popover"');
    expect(slashHtml).toContain('z-[var(--z-popover)]');

    const mentionHtml = renderToStaticMarkup(
      React.createElement(MentionPopover, {
        open: true,
        workspaceRoot: '',
        query: '',
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(mentionHtml).toContain('data-slot="mention-popover"');
    expect(mentionHtml).toContain('z-[var(--z-popover)]');

    const hashHtml = renderToStaticMarkup(
      React.createElement(HashMentionPopover, {
        open: true,
        query: '',
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(hashHtml).toContain('data-slot="hash-mention-popover"');
    expect(hashHtml).toContain('z-[var(--z-popover)]');
  });

  it('TitleBar / Composer / RightSideStack 悬浮面板均经 Portal 脱离局部层叠上下文，HoverCard 支持模态内抬升', () => {
    const portalAnchoredFiles = [
      'components/layout/SessionSkillsPopover.tsx',
      'features/project-library/ProjectMountCapsule.tsx',
      'features/composer/SlashCommandPopover.tsx',
      'features/composer/MentionPopover.tsx',
      'features/composer/HashMentionPopover.tsx',
      'features/right-side/RightSideStack.tsx',
    ];
    for (const file of portalAnchoredFiles) {
      const content = readRendererFile(file);
      expect(content, `${file} 必须经 renderAnchoredPortal 传送至顶层`).toContain(
        'renderAnchoredPortal',
      );
    }

    const modalAwareHoverFiles = [
      'features/sidebar/SessionDetailHoverCard.tsx',
      'features/sidebar/StatusColorLegendHoverCard.tsx',
      'features/link-preview/LinkHoverCard.tsx',
      'features/link-preview/LinkContextMenu.tsx',
      'features/sidebar/SessionContextMenu.tsx',
    ];
    for (const file of modalAwareHoverFiles) {
      const content = readRendererFile(file);
      expect(content, `${file} 必须支持 ModalLayerContext 层级抬升`).toContain('useIsInsideModal');
      expect(content, `${file} 必须包含 calc(var(--z-modal)+1)`).toContain(
        'z-[calc(var(--z-modal)+1)]',
      );
    }
  });
});
