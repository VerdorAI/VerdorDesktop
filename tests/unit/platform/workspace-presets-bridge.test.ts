import { describe, expect, it, vi } from 'vitest';
import { registerProjectIpc } from '../../../src/main/ipc/project.ipc';
import { VerdorRpcFacade } from '../../../src/main/rpc/facade';
import { ProjectRpcService } from '../../../src/main/rpc/services/project.service';
import { projectApi } from '../../../src/preload/namespaces/project.api';
import { WebConnectAdapter } from '../../../src/renderer/platform/web/adapter';
import type { DesktopProjectBridge } from '../../../src/shared/contracts/apis/project.api';

const handlers = vi.hoisted(() => new Map<string, (event: object, req: unknown) => unknown>());
vi.mock('electron', () => ({
  ipcMain: { handle: handlers.set.bind(handlers) },
  ipcRenderer: { invoke: (channel: string, req: unknown) => handlers.get(channel)!({}, req) },
}));

const version = { workspaceId: 'w', expectedRevision: '9007199254740993' };
const save = { ...version, name: 'Demo', repoIds: ['z', 'b', 'a', 'c'] };
const add = { ...version, sessionId: 's', expectedProjectId: 'p' };
const preset = { workspaceId: 'w', revision: '9007199254740994', name: save.name, repoIds: save.repoIds };
const project = { projectId: 'p' };
const result = { project, addedRepoIds: ['z', 'a'], existingRepoIds: ['b', 'c'] };

function setup(runtime: string, responses: Record<string, object>) {
  const rpc = vi.fn((method: string, req: unknown) => {
    if (!responses[method]) throw new Error(`Unexpected ${method}: ${JSON.stringify(req)}`);
    return responses[method];
  });
  let api: DesktopProjectBridge;
  if (runtime === 'Web') {
    const adapter = new WebConnectAdapter({
      fetchImpl: async (url, init) => {
        const prefix = 'https://node/verdor.core.v1.ProjectService/';
        expect(String(url).startsWith(prefix)).toBe(true);
        const response = rpc(String(url).slice(prefix.length), JSON.parse(String(init?.body)));
        return response instanceof Error
          ? Response.json({ code: 'unimplemented', message: response.message }, { status: 501 })
          : Response.json(response);
      },
    });
    Object.assign(adapter, { connectBaseUrl: 'https://node' });
    api = adapter.project;
  } else {
    const stub = Object.fromEntries(Object.keys(responses).map((method) => [
      method[0].toLowerCase() + method.slice(1),
      (req: unknown, _meta: unknown, _opts: unknown, done: (err: unknown, res?: object) => void) => {
        const response = rpc(method, req);
        if (response instanceof Error) done(Object.assign(response, { code: 12 }));
        else done(null, response);
      },
    ]));
    const projectService = new ProjectRpcService({
      require: () => ({ project: stub, buildMetadata: () => ({}), buildCallOptions: () => ({}) }),
    } as unknown as ConstructorParameters<typeof ProjectRpcService>[0]);
    const bridge = Object.assign(Object.create(VerdorRpcFacade.prototype), { projectService });
    handlers.clear();
    const channels = registerProjectIpc({ getBridge: () => bridge } as Parameters<typeof registerProjectIpc>[0]);
    expect(channels.sort()).toEqual([...handlers.keys()].sort());
    api = projectApi;
  }
  return { api, rpc };
}

describe.each(['Electron', 'Web'])('%s 工作区桥接', (runtime) => {
  it('逐次调用对应 RPC，保留十进制版本与成员顺序', async () => {
    const { api, rpc } = setup(runtime, {
      ListWorkspacePresets: { presets: [preset] },
      SaveWorkspacePreset: { preset },
      DeleteWorkspacePreset: { deleted: true },
      AddWorkspaceToSession: result,
    });
    await expect(api.listWorkspacePresets()).resolves.toEqual([preset]);
    await expect(api.saveWorkspacePreset(save)).resolves.toEqual(preset);
    await expect(api.addWorkspaceToSession(add)).resolves.toEqual(result);
    await expect(api.deleteWorkspacePreset(version)).resolves.toBe(true);
    expect(rpc.mock.calls).toEqual([
      ['ListWorkspacePresets', {}],
      ['SaveWorkspacePreset', save],
      ['AddWorkspaceToSession', add],
      ['DeleteWorkspacePreset', version],
    ]);
  });

  it('补齐默认数组与布尔值', async () => {
    const { api } = setup(runtime, {
      ListWorkspacePresets: {}, DeleteWorkspacePreset: {}, AddWorkspaceToSession: { project },
    });
    await expect(api.listWorkspacePresets()).resolves.toEqual([]);
    await expect(api.deleteWorkspacePreset(version)).resolves.toBe(false);
    await expect(api.addWorkspaceToSession(add)).resolves.toEqual({ project, addedRepoIds: [], existingRepoIds: [] });
  });

  it('拒绝缺失必需消息的成功响应', async () => {
    const { api } = setup(runtime, { SaveWorkspacePreset: {}, AddWorkspaceToSession: {} });
    await expect(api.saveWorkspacePreset(save)).rejects.toThrow('SaveWorkspacePreset');
    await expect(api.addWorkspaceToSession(add)).rejects.toThrow('AddWorkspaceToSession');
  });

  it('旧节点错误不冒充空清单', async () => {
    const { api } = setup(runtime, { ListWorkspacePresets: new Error('unsupported') });
    await expect(api.listWorkspacePresets()).rejects.toThrow(/unimplemented/i);
  });
});
