import * as grpc from '@grpc/grpc-js';
import { describe, expect, it, vi } from 'vitest';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { ConfigRpcService } from '../../../src/main/rpc/services/config.service';
import { DEFAULT_PROVIDER_PRESETS } from '../../../src/shared/types';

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

describe('ConfigRpcService Write-Only 配置与归一化', () => {
  it('getConfigSummary 完整归一化增量服务商元字段与 bambooCapabilities 空映射', async () => {
    const getConfigSummary = vi.fn((_req, _md, _opts, cb) => {
      cb(null, {
        defaultProvider: 'openai',
        defaultModel: 'gpt-4o-mini',
        providers: [
          {
            providerId: 'openai',
            displayName: 'OpenAI',
            presetId: 'openai',
            authOptional: false,
            authConfigured: true,
            authHint: 'sk-••••1234',
          },
        ],
        bambooAssistanceSupported: true,
        bambooCapabilities: {
          enabled: true,
          providerId: 'openai',
          modelId: 'gpt-4o-mini',
        },
      });
    });
    const pool = {
      require: vi.fn(() => ({
        config: { getConfigSummary },
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    } as unknown as GrpcClientPool;

    const service = new ConfigRpcService(pool);
    const res = await service.getConfigSummary();

    expect(res.bambooAssistanceSupported).toBe(true);
    expect(res.providers).toHaveLength(1);
    expect(res.providers[0].displayName).toBe('OpenAI');
    expect(res.providers[0].presetId).toBe('openai');
    expect(res.providers[0].authHint).toBe('sk-••••1234');
    expect(res.providers[0].customHeaderKeys).toEqual([]);
    expect(res.providers[0].models).toEqual([]);
    expect(res.bambooCapabilities).toEqual({
      enabled: true,
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      thinkingLevel: '',
      features: {},
      outputLocale: '',
    });
  });

  it('setProviderAuth 异常错误消息自动剥离明文密钥防止泄漏', async () => {
    const setProviderAuth = vi.fn((_req, _md, _opts, cb) => {
      cb({
        code: grpc.status.INVALID_ARGUMENT,
        details: 'upstream rejected sk-live-super-secret-token-8888',
        message: 'upstream rejected sk-live-super-secret-token-8888',
      });
    });
    const pool = {
      require: vi.fn(() => ({
        config: { setProviderAuth },
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    } as unknown as GrpcClientPool;

    const service = new ConfigRpcService(pool);
    await expect(
      service.setProviderAuth({
        providerId: 'openai',
        apiKey: 'sk-live-super-secret-token-8888',
      }),
    ).rejects.toThrow('[REDACTED]');
    await expect(
      service.setProviderAuth({
        providerId: 'openai',
        apiKey: 'sk-live-super-secret-token-8888',
      }),
    ).rejects.not.toThrow('sk-live-super-secret-token-8888');
  });

  it('旧版 Daemon 未实现 listProviderPresets 返回 UNIMPLEMENTED 时回退内置预置列表', async () => {
    const listProviderPresets = vi.fn((_req, _md, _opts, cb) => {
      cb({
        code: grpc.status.UNIMPLEMENTED,
        details: 'unknown method ListProviderPresets',
        message: 'UNIMPLEMENTED',
      });
    });
    const pool = {
      require: vi.fn(() => ({
        config: { listProviderPresets },
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    } as unknown as GrpcClientPool;

    const service = new ConfigRpcService(pool);
    const presets = await service.listProviderPresets();
    expect(presets).toEqual([...DEFAULT_PROVIDER_PRESETS]);
  });
});
