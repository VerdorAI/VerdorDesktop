import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVerdorPluginUrl } from '../../src/main/protocol/plugin-protocol';
import { computePluginOriginHash } from '../../src/shared/types/index';
import {
  collectHostThemeTokens,
  resolvePluginIframeTarget,
} from '../../src/renderer/features/plugins/PluginIframeHost';
import {
  evaluateSafeBool,
  evaluateSafeExpr,
  interpolateSafeText,
} from '../../src/renderer/features/plugins/sdui/safeExpr';
import {
  applyPluginViewPatches,
  buildPluginViewCacheKey,
  type CachedPluginViewEntry,
} from '../../src/renderer/features/plugins/sdui/viewCache';

describe('VerdorDesktop Plugin Framework (Wave 2A)', () => {
  it('evaluates allowlist SDUI expressions safely without eval or prototype escape', () => {
    const state = {
      tab: 'open',
      count: 5,
      items: ['a', 'b', 'c'],
      query: 'hello world',
    };

    expect(evaluateSafeBool("state.tab == 'open' && state.count > 3", state, false)).toBe(true);
    expect(evaluateSafeBool('len(state.items) == 3 && contains(state.query, "WORLD")', state, false)).toBe(true);
    expect(evaluateSafeBool('!false && (state.count <= 5 || state.count > 10)', state, false)).toBe(true);
    expect(interpolateSafeText('共 {{len(state.items)}} 项 ({{state.tab}})', state)).toBe('共 3 项 (open)');

    // 非白名单函数调用与原型链越界访问必须被安全拦截为 false 或 undefined
    expect(evaluateSafeExpr('alert(1)', state)).toBe(false);
    expect(evaluateSafeExpr('state.__proto__.polluted', state)).toBeUndefined();
    expect(evaluateSafeExpr('constructor.constructor("return 1")()', state)).toBe(false);
  });

  it('applies keyed ViewPatch updates and cursor pagination without losing local state', () => {
    const entry: CachedPluginViewEntry = {
      key: buildPluginViewCacheKey('linear-workbench', 'main', 'compact'),
      pluginId: 'linear-workbench',
      viewId: 'main',
      slot: 'compact',
      layoutHash: 'hash-v1',
      dataRev: 1,
      document: {
        viewId: 'main',
        layoutHash: 'hash-v1',
        dataRev: 1,
        title: 'Linear',
        subtitle: '',
        stateJson: JSON.stringify({ activeTab: 'mine', rows: [{ id: '1', title: 'Issue 1' }] }),
        root: {
          id: 'root',
          kind: 'stack',
          children: [
            { id: 'status-badge', kind: 'badge', text: 'Idle', tone: 'muted' },
            { id: 'issue-list', kind: 'list', stateKey: 'rows' },
          ],
        },
        footerActions: [],
      },
      state: { activeTab: 'mine', rows: [{ id: '1', title: 'Issue 1' }] },
      updatedAt: 1000,
    };

    const patched = applyPluginViewPatches(entry, [
      {
        dataRev: 2,
        targetNodeId: 'status-badge',
        op: 'replace',
        path: '',
        payloadJson: '',
        nextCursor: '',
        replacementNode: { id: 'status-badge', kind: 'badge', text: 'Synced', tone: 'primary' },
      },
      {
        dataRev: 3,
        targetNodeId: '',
        op: 'append_items',
        path: '/rows',
        payloadJson: JSON.stringify([{ id: '2', title: 'Issue 2' }]),
        nextCursor: 'cursor-page-2',
      },
    ]);

    expect(patched.dataRev).toBe(3);
    expect(patched.document.root?.children?.[0]?.text).toBe('Synced');
    expect(patched.document.root?.children?.[0]?.tone).toBe('primary');
    // 增量修补后必须保留面板未受影响的本地筛选页签状态
    expect(patched.state.activeTab).toBe('mine');
    expect(patched.state.rows).toEqual([
      { id: '1', title: 'Issue 1' },
      { id: '2', title: 'Issue 2' },
    ]);
    expect(patched.state.__cursor).toBe('cursor-page-2');
  });

  it('validates verdor-plugin:// URLs and rejects path traversal attempts', () => {
    expect(parseVerdorPluginUrl('verdor-plugin://demo-grpc/index.html')).toEqual({
      pluginId: 'demo-grpc',
      assetPath: 'index.html',
      workspaceRoot: '',
    });
    expect(parseVerdorPluginUrl('verdor-plugin://demo-grpc/assets/app.js?workspaceRoot=%2Ftmp%2Fws')).toEqual({
      pluginId: 'demo-grpc',
      assetPath: 'assets/app.js',
      workspaceRoot: '/tmp/ws',
    });
    expect(parseVerdorPluginUrl('verdor-plugin://demo-grpc/../secret.txt')).toBeNull();
    expect(parseVerdorPluginUrl('verdor-plugin://demo-grpc/%2e%2e/auth.json')).toBeNull();
    expect(parseVerdorPluginUrl('verdor-plugin://INVALID_ID/index.html')).toBeNull();
  });

  it('enforces CSP frame-src for verdor-plugin: and resolves isolated iframe targets', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain("frame-src 'self' verdor-plugin: verdor-artifact: blob:");

    const target = resolvePluginIframeTarget('demo-grpc', './ui/index.html', '/tmp/ws');
    const expectedHash = computePluginOriginHash('local', 'demo-grpc');
    expect(target.src).toContain(`verdor-plugin://${expectedHash}/index.html`);
    expect(target.expectedOrigin).toBe(`verdor-plugin://${expectedHash}`);

    const themeSnapshot = collectHostThemeTokens();
    expect(['light', 'dark']).toContain(themeSnapshot.theme);
  });
});
