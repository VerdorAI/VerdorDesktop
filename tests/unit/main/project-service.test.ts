import { describe, expect, it, vi } from 'vitest';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { ProjectRpcService } from '../../../src/main/rpc/services/project.service';

function createProjectService() {
  const repo = { repoId: 'r1', displayName: '项目', revision: '9007199254740993' };
  const unary = (response: object) => vi.fn((_req, _metadata, _options, cb) => cb(null, response));
  const project = {
    registerRepo: unary({ repo, descriptionPending: true }),
    updateRegisteredRepo: unary({ repo }),
    suggestRepoName: unary({ suggestedName: '建议', revision: repo.revision }),
    applyRepoName: unary({ repo }),
  };
  const pool = {
    require: vi.fn(() => ({ project, buildMetadata: () => ({}), buildCallOptions: () => ({}) })),
  } as unknown as GrpcClientPool;
  return { service: new ProjectRpcService(pool), project, repo };
}

describe('ProjectRpcService 项目辅助', () => {
  it('获取建议不写入，确认只传名称与版本，对话提案另带 proposalId', async () => {
    const { service, project, repo } = createProjectService();
    const { revision, suggestedName } = await service.suggestRepoName(repo.repoId);
    expect(suggestedName).toBe('建议');
    expect(project.suggestRepoName.mock.calls[0][0]).toEqual({ repoId: 'r1' });
    expect(project.applyRepoName).not.toHaveBeenCalled();
    expect(project.updateRegisteredRepo).not.toHaveBeenCalled();
    const change = { repoId: repo.repoId, expectedRevision: revision, displayName: '修改后的名字' };
    await service.applyRepoName(change);
    await service.applyRepoName({ ...change, proposalId: 'p1' });
    expect(project.applyRepoName.mock.calls.map(([req]) => req)).toEqual([
      change, { ...change, proposalId: 'p1' },
    ]);
    await service.updateRegisteredRepo({ ...change, originRootPath: '/new' });
    expect(project.updateRegisteredRepo.mock.calls[0][0]).toMatchObject({
      expectedRevision: '9007199254740993', originRootPath: '/new',
    });
  });

  it('只有逐次授权且没有手写内容才请求描述，并保留异步登记状态', async () => {
    const { service, project } = createProjectService();
    const originRootPath = '/work/r1';
    await service.registerRepo({ originRootPath });
    await service.registerRepo({ originRootPath, generateDescription: true, description: '手写' });
    const result = await service.registerRepo({ originRootPath, generateDescription: true });
    expect(result.descriptionPending).toBe(true);
    expect(project.registerRepo.mock.calls.map(([req]) => req.generateDescription))
      .toEqual([false, false, true]);
  });
});
