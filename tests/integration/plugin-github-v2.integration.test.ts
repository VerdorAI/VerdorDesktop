/**
 * `plan/0087` 跨仓真进程集成测试：启动隔离 `--ephemeral` `VerdorDaemon` 真实二进制，
 * 经 `ConnectionManager` + `VerdorRpcFacade` UDS gRPC 端到端验证内置 `verdor-github` v0.2.0
 * 的注册式 RSide 蓝图、链接直开模板、`chromeMode: "edge"` 两栏 SDUI 真实渲染、
 * 本地 `host.git@v1` 零网络 Commit 差异切片（含 ETag `304 NotModified`）及会话级看板双向状态登记。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import { ConnectionManager } from '../../src/main/connection-manager';
import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';

describe('plan/0087 real VerdorDaemon <-> VerdorDesktop verdor-github v2 integration', () => {
  const daemonBin =
    findVerdorDaemonBinary([path.resolve(__dirname, '../../../VerdorDaemon/bin/verdor')]) ?? '';

  let isolatedHome = '';
  let workspaceDir = '';
  let headCommitSha = '';
  let liveSessionId = '';
  let manager: ConnectionManager | null = null;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error('VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor');
    }

    isolatedHome = fs.mkdtempSync('/tmp/zd-gh2-');
    fs.chmodSync(isolatedHome, 0o700);

    // 构造离线测试 Git 仓库，配置 GitHub origin 并制造真实本地 Commit 与文件变更供 host.git@v1 零网络审阅
    workspaceDir = path.join(isolatedHome, 'repo');
    fs.mkdirSync(path.join(workspaceDir, 'src'), { recursive: true });
    execFileSync('git', ['init', '-b', 'feat/open-rside-v2'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.name', 'Verdor Test'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.email', 'test@verdor.dev'], { cwd: workspaceDir });
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'https://github.com/VerdorAI/VerdorDaemon.git'],
      { cwd: workspaceDir },
    );

    fs.writeFileSync(
      path.join(workspaceDir, 'src', 'workbench.go'),
      'package workbench\n\nfunc Version() string { return "0.1.0" }\n',
    );
    execFileSync('git', ['add', '.'], { cwd: workspaceDir });
    execFileSync('git', ['commit', '-m', 'feat: bootstrap workbench'], { cwd: workspaceDir });

    fs.writeFileSync(
      path.join(workspaceDir, 'src', 'workbench.go'),
      'package workbench\n\nfunc Version() string { return "0.2.0-edge" }\n',
    );
    execFileSync('git', ['add', '.'], { cwd: workspaceDir });
    execFileSync('git', ['commit', '-m', 'feat(github): upgrade to edge chrome v2'], {
      cwd: workspaceDir,
    });
    headCommitSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: workspaceDir,
      encoding: 'utf8',
    }).trim();

    // 离线 Pi 模型目录，零外部网络请求
    const agentDir = path.join(isolatedHome, '.pi', 'agent');
    fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          'verdor-test': {
            api: 'openai-completions',
            baseUrl: 'http://127.0.0.1:1/v1',
            apiKey: 'offline-test',
            models: [{ id: 'test-a' }],
          },
        },
      }),
      { mode: 0o600 },
    );

    manager = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });
    const conn = await manager.connect({ mode: 'ephemeral' });
    expect(conn.status).toBe('connected');

    // 将临时仓库登记并挂载进真实会话，使内置插件获得授权 mount_id
    const bridge = manager.getBridge();
    const reg = await bridge.registerRepo({
      originRootPath: workspaceDir,
      displayName: 'VerdorDaemon',
    });
    expect(reg.repoId).toBeTruthy();
    const created = await bridge.createSession({
      harnessKind: 'HARNESS_KIND_PI',
      providerId: 'pi',
      repoIds: [reg.repoId],
    });
    liveSessionId = created.sessionId;
    if (created.workspaceRoot) {
      workspaceDir = created.workspaceRoot;
    }
    expect(liveSessionId).toBeTruthy();
  });

  afterAll(async () => {
    if (manager) {
      await manager.disconnect();
    }
    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('registers verdor-github v0.2.0 edge blueprint & link templates, enables it, and renders real views + local git slices + board tracking', async () => {
    const bridge = manager!.getBridge();

    // 1. 握手列举插件：校验 v0.2.0 注册式蓝图、keepAlive、edge 模式与链接直开模板
    const initialList = await bridge.listPlugins({ workspaceRoot: workspaceDir });
    const ghBefore = initialList.plugins.find((p) => p.pluginId === 'verdor-github');
    expect(ghBefore).toBeDefined();
    expect(ghBefore!.version).toBe('0.2.0');
    expect(ghBefore!.enabled).toBe(false);
    expect(ghBefore!.supportsBoardTracking).toBe(true);
    expect(ghBefore!.rightSide?.chromeMode).toBe('edge');
    expect(ghBefore!.rightSide?.keepAlive).toBe(true);
    expect(ghBefore!.rightSide?.sheetPolicy).toBe('sheet-on-select');
    expect(ghBefore!.rightSide?.registeredViews?.map((v) => v.viewId)).toEqual(
      expect.arrayContaining(['main', 'pr-*', 'issue-*', 'commit-*']),
    );
    const prRule = ghBefore!.links.find((r) => r.id === 'verdor-github-pr');
    expect(prRule?.openViewIdTemplate).toBe('pr-{{owner}}/{{repo}}#{{number}}');
    expect(prRule?.openSheet).toBe(true);
    expect(ghBefore!.tools).toHaveLength(14);

    // 2. 信任并启用 verdor-github
    const enabledInfo = await bridge.setPluginTrust({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      trusted: true,
      enabled: true,
      manifestHash: ghBefore!.manifestHash,
      grantedPermissions: [...ghBefore!.permissions],
    });
    expect(enabledInfo.enabled).toBe(true);

    // 3. 拉取真实紧凑根视图与 Commit 两栏（sheet + :rail）视图，并用前端真实 SduiRenderer 渲染零报错
    const shortSha = headCommitSha.slice(0, 7);
    const commitViewId = `commit-VerdorAI/VerdorDaemon@${shortSha}`;

    const mainView = await bridge.getPluginView({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
      viewId: 'main',
      slot: 'compact',
    });
    expect(mainView.document?.chromeMode).toBe('edge');
    const mainHtml = renderToStaticMarkup(
      React.createElement(SduiRenderer, {
        document: mainView.document!,
        state: {},
        onStateChange: () => {},
        onAction: () => {},
      }),
    );
    expect(mainHtml).toContain('data-sdui-kind="toolbar"');
    expect(mainHtml).toContain('data-sdui-kind="segmented"');

    const [commitSheet, commitRail] = await Promise.all([
      bridge.getPluginView({
        pluginId: 'verdor-github',
        workspaceRoot: workspaceDir,
        sessionId: liveSessionId,
        viewId: commitViewId,
        slot: 'sheet',
      }),
      bridge.getPluginView({
        pluginId: 'verdor-github',
        workspaceRoot: workspaceDir,
        sessionId: liveSessionId,
        viewId: `${commitViewId}:rail`,
        slot: 'compact',
      }),
    ]);
    expect(commitSheet.document?.chromeMode).toBe('edge');
    expect(commitRail.document?.chromeMode).toBe('edge');
    expect(
      renderToStaticMarkup(
        React.createElement(SduiRenderer, {
          document: commitSheet.document!,
          state: {},
          onStateChange: () => {},
          onAction: () => {},
        }),
      ),
    ).toContain('data-sdui-kind="diff_viewer"');
    expect(
      renderToStaticMarkup(
        React.createElement(SduiRenderer, {
          document: commitRail.document!,
          state: {},
          onStateChange: () => {},
          onAction: () => {},
        }),
      ),
    ).toContain('data-sdui-kind="file_tree"');

    // 4. QueryPluginData：经 host.git@v1 零网络读取真实本地 Commit 文件变更与 Diff，并验证二次请求 ETag 304 NotModified
    const slice1 = await bridge.queryPluginData({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
      dataKey: `commit:${headCommitSha}:files`,
    });
    expect(slice1.notModified).toBe(false);
    expect(slice1.etag).toBeTruthy();
    const parsedFiles = JSON.parse(slice1.payloadJson) as {
      files?: Array<{ path: string; unifiedDiff?: string }>;
    };
    const fileList = Array.isArray(parsedFiles) ? parsedFiles : (parsedFiles.files ?? []);
    expect(fileList.some((f) => f.path === 'src/workbench.go')).toBe(true);
    expect(JSON.stringify(fileList)).toContain('0.2.0-edge');

    const slice2 = await bridge.queryPluginData({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
      dataKey: `commit:${headCommitSha}:files`,
      knownEtag: slice1.etag,
    });
    expect(slice2.notModified).toBe(true);

    // 5. 会话级实况看板「状态」双向登记：人工拖入登记 -> 按 sessionId 查询直开目标 -> 取消登记归零
    const emptyBefore = await bridge.listPluginBoardStatus({
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
    });
    expect(emptyBefore).toEqual([]);

    const tracked = await bridge.trackPluginBoardStatus({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
      source: 'manual',
      canonicalUrl: `https://github.com/VerdorAI/VerdorDaemon/commit/${shortSha}`,
      targetKey: `VerdorAI/VerdorDaemon@${shortSha}`,
      displayHint: 'upgrade to edge chrome v2',
    });
    expect(tracked.ok).toBe(true);
    expect(tracked.item?.trackSource).toBe('manual');
    expect(tracked.item?.openViewId).toBe(commitViewId);
    expect(tracked.item?.openSheet).toBe(true);

    const boardAfterTrack = await bridge.listPluginBoardStatus({
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
    });
    expect(boardAfterTrack).toHaveLength(1);
    expect(boardAfterTrack[0]?.openViewId).toBe(commitViewId);

    const untracked = await bridge.untrackPluginBoardStatus({
      pluginId: 'verdor-github',
      workspaceRoot: workspaceDir,
      sessionId: liveSessionId,
      itemId: boardAfterTrack[0]!.id,
    });
    expect(untracked.ok).toBe(true);
    expect(untracked.items).toEqual([]);
  });
});
