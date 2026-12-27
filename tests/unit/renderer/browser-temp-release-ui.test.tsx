import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BrowserUseRimContent,
  selectActiveBrowserRimTarget,
} from '@/features/composer/BrowserUseRimContent';
import { BrowserControlPill } from '@/features/right-side/browser/BrowserControlPill';
import { useBrowserStore, type BrowserTabRecord } from '@/stores/browser.store';

const baseTab: BrowserTabRecord = {
  id: 'tab-login',
  surfaceKey: 's:sess-1::pane-0::tab-login',
  url: 'https://github.com/login',
  inputValue: 'https://github.com/login',
  title: 'Sign in to GitHub',
  preset: 'fill',
  snapshotDataUrl: null,
  navState: null,
  reloadToken: 0,
  ownerSessionId: 'sess-1',
  controlState: 'paused_by_human',
  controlEpoch: 2,
};

describe('Temporary release UI in BrowserControlPill & BrowserUseRimContent', () => {
  it('prioritizes temp_release tabs in composer rim and renders reason + complete-and-resume action', () => {
    const panes = useBrowserStore.getState().byPane;
    const standbyTab: BrowserTabRecord = {
      ...baseTab,
      id: 'tab-standby',
      surfaceKey: 's:sess-1::pane-0::tab-standby',
      controlState: 'agent_standby',
      title: 'Docs',
    };
    const tempReleasedTab: BrowserTabRecord = {
      ...baseTab,
      id: 'tab-login',
      controlState: 'paused_by_human',
      pauseReason: 'temp_release:请输入账号密码并完成二次验证',
    };

    const target = selectActiveBrowserRimTarget(
      {
        ...panes,
        'pane-0': {
          ...panes['pane-0'],
          activeTabId: 'tab-standby',
          tabs: [standbyTab, tempReleasedTab],
        },
      },
      null,
    );
    expect(target?.tabId).toBe('tab-login');
    expect(target?.pauseReason).toBe('temp_release:请输入账号密码并完成二次验证');

    const html = renderToStaticMarkup(
      <BrowserUseRimContent target={target!} onAction={() => {}} />,
    );
    expect(html).toContain('请输入账号密码并完成二次验证');
    expect(html).toContain('完成并继续');
    expect(html).toContain('data-slot="browser-rim-resume"');
  });

  it('displays temporary release reason and complete-and-resume button in BrowserControlPill', () => {
    const html = renderToStaticMarkup(
      <BrowserControlPill
        mode="paused_by_human"
        pauseReason="temp_release:请完成扫码登录"
        onAction={() => {}}
      />,
    );
    expect(html).toContain('请完成扫码登录');
    expect(html).toContain('data-slot="browser-pill-resume"');
    expect(html).toContain('已完成，交回智能体');
  });
});
