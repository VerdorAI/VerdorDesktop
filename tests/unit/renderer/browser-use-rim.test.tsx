import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BrowserUseRimContent,
  selectActiveBrowserRimTarget,
} from '@/features/composer/BrowserUseRimContent';
import { DOCKED_RIM_PRIORITY, resolveDockedRimLayers } from '@/features/composer/ComposerDockedRim';
import { useBrowserStore, type BrowserTabRecord } from '@/stores/browser.store';

const tab: BrowserTabRecord = {
  id: 'docs',
  surfaceKey: 's:sess-1::pane-0::docs',
  url: 'https://docs.verdor.dev/',
  inputValue: 'https://docs.verdor.dev/',
  title: '使用文档',
  preset: 'fill',
  snapshotDataUrl: null,
  navState: null,
  reloadToken: 0,
  controlState: 'agent_controlled',
};

describe('Browser Use composer rim', () => {
  it('prioritizes controlled tabs and counts each tab only once across local and remote state', () => {
    const panes = useBrowserStore.getState().byPane;
    const target = selectActiveBrowserRimTarget({
      ...panes,
      'pane-0': {
        ...panes['pane-0'],
        activeTabId: 'paused',
        tabs: [{ ...tab, id: 'paused', controlState: 'paused_by_human' }, tab],
      },
    }, { docs: 'agent_controlled' });
    expect(target).toMatchObject({ tabId: 'docs', paneKey: 'pane-0', controlledCount: 2 });
    const html = renderToStaticMarkup(
      <BrowserUseRimContent target={target!} onFocusTab={() => {}} onAction={() => {}} />,
    );
    expect(html).toContain('正在占用内置浏览器 ·「使用文档」 等 2 个网页');
    expect(html).toContain('data-slot="browser-rim-focus"');
    expect(html).toContain('data-slot="browser-rim-pause"');
    expect(html).toContain('data-slot="browser-rim-reclaim"');
    expect(html).toContain('取消控制');

    const standbyHtml = renderToStaticMarkup(
      <BrowserUseRimContent
        target={{ ...target!, controlState: 'agent_standby', controlledCount: 1 }}
        onFocusTab={() => {}}
        onAction={() => {}}
      />,
    );
    expect(standbyHtml).toContain('已托管内置浏览器（待命锁定）·「使用文档」');
    expect(standbyHtml).toContain('bg-muted-foreground');
    expect(standbyHtml).toContain('取消控制');
  });

  it('disables resume while developer tools remain open', () => {
    const html = renderToStaticMarkup(
      <BrowserUseRimContent
        target={{
          tabId: tab.id, paneKey: 'pane-0', surfaceKey: tab.surfaceKey, title: tab.title,
          controlState: 'paused_by_devtools', devtoolsOpened: true, controlledCount: 1,
        }}
        onAction={() => {}}
      />,
    );
    expect(html).toMatch(/<button(?=[^>]*data-slot="browser-rim-resume")(?=[^>]*disabled)/);
  });

  it('does not expose local controls for a remote-only notice or render an idle notice', () => {
    expect(selectActiveBrowserRimTarget(null, { docs: 'idle' })).toBeNull();
    const target = selectActiveBrowserRimTarget(null, { docs: 'paused_by_human' });
    expect(target).toMatchObject({ paneKey: null, surfaceKey: null, controlledCount: 1 });
    const html = renderToStaticMarkup(
      <BrowserUseRimContent target={target!} onFocusTab={() => {}} onAction={() => {}} />,
    );
    expect(html).toContain('已接管内置浏览器');
    expect(html).not.toContain('<button');
  });

  it('stacks between approvals and computer control', () => {
    const layers = resolveDockedRimLayers([
      { key: 'computer', priority: DOCKED_RIM_PRIORITY.COMPUTER_CONTROL, presentation: 'floating-glass', floatingAnchor: 'stack-top', compact: true, content: null },
      { key: 'approval', priority: DOCKED_RIM_PRIORITY.APPROVAL, presentation: 'floating-glass', floatingAnchor: 'stack-top', content: null },
      { key: 'browser', priority: DOCKED_RIM_PRIORITY.BROWSER_CONTROL, presentation: 'floating-glass', floatingAnchor: 'stack-top', compact: true, content: null },
    ]);
    expect(layers.dockedItems).toEqual([]);
    expect(layers.floatingItems.map((item) => item.key)).toEqual(['approval', 'browser', 'computer']);
  });
});
