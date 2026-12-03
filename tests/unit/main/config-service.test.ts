import { describe, expect, it, vi } from 'vitest';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { ConfigRpcService } from '../../../src/main/rpc/services/config.service';

describe('ConfigRpcService isolationMode confirmation', () => {
  it('旧版 Daemon 忽略 isolationMode（返回 undefined 或 UNSPECIFIED）时诚实保留 UNSPECIFIED', async () => {
    const updateHarnessConfig = vi.fn((_req, _md, _opts, cb) => {
      cb(null, {
        harness: {
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          enabled: true,
          binaryPath: '',
          defaultPermissionMode: '',
          injectVerdorApi: false,
          options: {},
          isolationMode: 'HARNESS_ISOLATION_MODE_UNSPECIFIED',
        },
      });
    });
    const pool = {
      require: vi.fn(() => ({
        config: { updateHarnessConfig },
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    } as unknown as GrpcClientPool;

    const service = new ConfigRpcService(pool);
    const res = await service.updateHarnessConfig({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'passthrough',
    });

    expect(res.isolationMode).toBe('HARNESS_ISOLATION_MODE_UNSPECIFIED');
  });

  it('新版 Daemon 明确返回隔离模式时透传确认结果', async () => {
    const updateHarnessConfig = vi.fn((_req, _md, _opts, cb) => {
      cb(null, {
        harness: {
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          enabled: true,
          binaryPath: '',
          defaultPermissionMode: '',
          injectVerdorApi: false,
          options: {},
          isolationMode: 'HARNESS_ISOLATION_MODE_PASSTHROUGH',
        },
      });
    });
    const pool = {
      require: vi.fn(() => ({
        config: { updateHarnessConfig },
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    } as unknown as GrpcClientPool;

    const service = new ConfigRpcService(pool);
    const res = await service.updateHarnessConfig({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'passthrough',
    });

    expect(res.isolationMode).toBe('HARNESS_ISOLATION_MODE_PASSTHROUGH');
  });
});
