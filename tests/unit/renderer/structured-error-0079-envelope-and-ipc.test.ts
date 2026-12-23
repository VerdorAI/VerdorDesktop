import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorDesktopApi } from '@shared/contracts/desktop-api';
import {
  decodeGrpcStatusDetails,
  ERROR_REASONS,
  extractStructuredErrorInfo,
  parseConnectJsonErrorDetails,
  type ErrorWithStructuredInfo,
} from '@shared/types/index';
import { changeRendererLanguage } from '@/i18n';
import { presentError } from '@/lib/presentError';
import { createElectronAdapter } from '@/platform/electron-adapter';
import { resetVerdorClientForTests, setRuntimeProfileForTests } from '@/platform/runtime';
import { buildConnectBaseHeaders, VERDOR_LOCALE_HEADER } from '@/platform/web/rpc';
import { parseConnectEndStreamError } from '@/platform/web/streams';
import {
  formatGrpcError,
  setMainRuntimeProfile,
} from '../../../src/main/rpc/client-pool';

// ==============================
// 最小 Protobuf Wire 编码辅助（仅用于构造真实 google.rpc.Status 测试载荷）
// ==============================

const textEncoder = new TextEncoder();

function encodeVarint(val: number): Uint8Array {
  const bytes: number[] = [];
  let n = val >>> 0;
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  return new Uint8Array(bytes);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function encodeLenDelimited(fieldNo: number, payload: Uint8Array): Uint8Array {
  return concatBytes(encodeVarint((fieldNo << 3) | 2), encodeVarint(payload.length), payload);
}

function encodeString(fieldNo: number, value: string): Uint8Array {
  return encodeLenDelimited(fieldNo, textEncoder.encode(value));
}

function encodeAny(typeUrl: string, value: Uint8Array): Uint8Array {
  return concatBytes(encodeString(1, typeUrl), encodeLenDelimited(2, value));
}

function encodeErrorInfo(reason: string, domain: string, meta: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [encodeString(1, reason), encodeString(2, domain)];
  for (const [k, v] of Object.entries(meta)) {
    const entry = concatBytes(encodeString(1, k), encodeString(2, v));
    parts.push(encodeLenDelimited(3, entry));
  }
  return concatBytes(...parts);
}

function encodeLocalizedMessage(locale: string, message: string): Uint8Array {
  return concatBytes(encodeString(1, locale), encodeString(2, message));
}

function encodeBadRequest(violations: Array<{ field: string; description: string }>): Uint8Array {
  return concatBytes(
    ...violations.map((v) =>
      encodeLenDelimited(1, concatBytes(encodeString(1, v.field), encodeString(2, v.description))),
    ),
  );
}

function deepFreeze<T>(value: T): T {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
    return value;
  }
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value as object)) {
    const prop = (value as Record<PropertyKey, unknown>)[key];
    if (prop && (typeof prop === 'object' || typeof prop === 'function') && !Object.isFrozen(prop)) {
      deepFreeze(prop);
    }
  }
  return value;
}

afterEach(async () => {
  setMainRuntimeProfile('production');
  resetVerdorClientForTests();
  await changeRendererLanguage('zh-CN', 'zh-CN');
});

describe('Stage 1B · design/0079 全量 Any 解码、单点 IPC 穿透与三层错误解析', () => {
  it('decodeGrpcStatusDetails 完整遍历全部 Any 聚合 ErrorInfo + LocalizedMessage + BadRequest 并裁剪上限', () => {
    const manyViolations = Array.from({ length: 10 }, (_, idx) => ({
      field: `field_${idx}`,
      description: idx === 0 ? 'X'.repeat(240) : `desc_${idx}`,
    }));
    const statusBytes = concatBytes(
      encodeLenDelimited(
        3,
        encodeAny(
          'type.googleapis.com/google.rpc.ErrorInfo',
          encodeErrorInfo(ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT, 'verdor.core.v1', {
            target_name: 'VerdorDesktop',
            runtime_dir_name: '.verdor-runtime',
          }),
        ),
      ),
      encodeLenDelimited(
        3,
        encodeAny(
          'type.googleapis.com/google.rpc.LocalizedMessage',
          encodeLocalizedMessage('zh-CN', '无法登记该目录：会造成递归循环'),
        ),
      ),
      encodeLenDelimited(
        3,
        encodeAny('type.googleapis.com/google.rpc.BadRequest', encodeBadRequest(manyViolations)),
      ),
    );

    const decoded = decodeGrpcStatusDetails(statusBytes);
    expect(decoded).not.toBeNull();
    expect(decoded?.reason).toBe('PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(decoded?.domain).toBe('verdor.core.v1');
    expect(decoded?.metadata).toEqual({
      target_name: 'VerdorDesktop',
      runtime_dir_name: '.verdor-runtime',
    });
    expect(decoded?.localizedMessage).toBe('无法登记该目录：会造成递归循环');
    expect(decoded?.localizedLocale).toBe('zh-CN');
    expect(decoded?.fieldViolations).toHaveLength(8);
    expect(decoded?.fieldViolations?.[0]?.description.length).toBe(200);
  });

  it('parseConnectJsonErrorDetails 同时支持顶层 details 与 Streaming EndStream error.details', () => {
    const endStreamRaw = JSON.stringify({
      error: {
        code: 'invalid_argument',
        message: 'path contains protected verdor root',
        details: [
          {
            type: 'google.rpc.ErrorInfo',
            debug: {
              reason: 'PROJECT_PATH_CONTAINS_VERDOR_ROOT',
              domain: 'verdor.core.v1',
              metadata: { target_name: 'VerdorDesktop', runtime_dir_name: 'verdor-runtime' },
            },
          },
          {
            type: 'google.rpc.LocalizedMessage',
            debug: { locale: 'en-US', message: 'Cannot register VerdorDesktop' },
          },
          {
            type: 'google.rpc.BadRequest',
            debug: {
              fieldViolations: [
                { field: 'origin_root_path', description: 'Contains runtime directory' },
              ],
            },
          },
        ],
      },
    });

    const parsed = parseConnectJsonErrorDetails(endStreamRaw);
    expect(parsed?.reason).toBe('PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(parsed?.localizedMessage).toBe('Cannot register VerdorDesktop');
    expect(parsed?.fieldViolations).toEqual([
      { field: 'origin_root_path', description: 'Contains runtime directory' },
    ]);

    const streamErr = parseConnectEndStreamError(endStreamRaw, 'fallback') as ErrorWithStructuredInfo;
    expect(streamErr.errorReason).toBe('PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(streamErr.localizedMessage).toBe('Cannot register VerdorDesktop');
    expect(streamErr.fieldViolations).toHaveLength(1);
  });

  it('formatGrpcError 单点编码 + ElectronAdapter 覆盖 project.registerRepo 全量 IPC 穿透，且 rd 仅隔离态写入', async () => {
    const statusBytes = concatBytes(
      encodeLenDelimited(
        3,
        encodeAny(
          'type.googleapis.com/google.rpc.ErrorInfo',
          encodeErrorInfo(ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT, 'verdor.core.v1', {
            target_name: 'VerdorDesktop',
            runtime_dir_name: 'verdor-runtime',
          }),
        ),
      ),
      encodeLenDelimited(
        3,
        encodeAny(
          'type.googleapis.com/google.rpc.BadRequest',
          encodeBadRequest([{ field: 'origin_root_path', description: '包含运行数据目录' }]),
        ),
      ),
    );
    const md = new grpc.Metadata();
    md.add('grpc-status-details-bin', Buffer.from(statusBytes));
    const grpcErr = Object.assign(new Error('raw'), {
      code: grpc.status.INVALID_ARGUMENT,
      details: 'path "/Users/alice/VerdorDesktop" Authorization: Bearer secret-tok contains verdor root',
      metadata: md,
    }) as grpc.ServiceError;

    // 正式态：主进程绝不写入 rd
    setMainRuntimeProfile('production');
    const prodEncoded = formatGrpcError(grpcErr);
    expect(extractStructuredErrorInfo(prodEncoded.message)?.redactedDetail).toBeUndefined();

    // 模拟 Electron IPC 仅保留 Error.message 穿透至非会话模块 project.registerRepo
    const ipcStripped = new Error(
      `Error invoking remote method 'verdor:project:register-repo': Error: ${prodEncoded.message}`,
    );
    const client = createElectronAdapter({
      project: {
        registerRepo: vi.fn(async () => {
          throw ipcStripped;
        }),
      },
    } as unknown as VerdorDesktopApi);

    let caught: unknown;
    try {
      await client.project?.registerRepo({ originRootPath: '/tmp/VerdorDesktop' });
    } catch (err) {
      caught = err;
    }

    const presentedProd = presentError(caught);
    expect(presentedProd.reason).toBe('PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(presentedProd.message).toContain('VerdorDesktop');
    expect(presentedProd.message).toContain('递归循环');
    expect(presentedProd.fieldErrors).toEqual({ origin_root_path: '包含运行数据目录' });
    expect(presentedProd.detail).toBe('gRPC INVALID_ARGUMENT · PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(presentedProd.detail).not.toContain('secret-tok');

    // 开发隔离态：主进程写入脱敏 rd，且仅隔离态渲染到 L3 detail
    setMainRuntimeProfile('isolated');
    setRuntimeProfileForTests('isolated');
    const isoEncoded = formatGrpcError(grpcErr);
    const presentedIso = presentError(new Error(isoEncoded.message));
    expect(presentedIso.detail).toContain('gRPC INVALID_ARGUMENT · PROJECT_PATH_CONTAINS_VERDOR_ROOT');
    expect(presentedIso.detail).toContain('~/VerdorDesktop');
    expect(presentedIso.detail).not.toContain('secret-tok');
    expect(presentedIso.detail).not.toContain('/Users/alice');
  });

  it('presentError 遵循 Tier 1 (本地 i18n) -> Tier 2 (Daemon LocalizedMessage) -> Tier 3 (状态码兜底) 并随语言热切', async () => {
    // Tier 1：中英文切换
    const knownErr = Object.assign(new Error('[gRPC INVALID_ARGUMENT] raw'), {
      grpcCode: 3,
      errorReason: ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT,
      errorDomain: 'verdor.core.v1',
      errorMetadata: { target_name: 'VerdorDesktop', runtime_dir_name: 'verdor-runtime' },
      localizedMessage: 'Daemon fallback text',
    });
    expect(presentError(knownErr).message).toContain('无法登记「VerdorDesktop」');

    await changeRendererLanguage('en-US');
    expect(presentError(knownErr).message).toContain('Cannot register "VerdorDesktop"');
    // Web Connect 请求头动态跟随最新语言
    expect(buildConnectBaseHeaders({ bearerToken: null })[VERDOR_LOCALE_HEADER]).toBe('en-US');

    // Tier 2：客户端未收录的新 reason，直接展示 Daemon 下发的 localizedMessage
    const futureErr = Object.assign(new Error('[gRPC FAILED_PRECONDITION] raw'), {
      grpcCode: 9,
      errorReason: 'FUTURE_DAEMON_REASON_2099',
      errorDomain: 'verdor.core.v1',
      localizedMessage: 'New daemon rule violated: quota exceeded for workspace',
    });
    const t2 = presentError(futureErr);
    expect(t2.message).toBe('New daemon rule violated: quota exceeded for workspace');
    expect(t2.reason).toBe('FUTURE_DAEMON_REASON_2099');

    // Tier 3：无 reason 与 localizedMessage 时，回落本地化 gRPC 状态码提示（废止 safeReason）
    const t3 = presentError('[gRPC FAILED_PRECONDITION] 自由中文文本不再绕过结构化信封');
    expect(t3.message).toBe('This action is not allowed in the current state. Refresh and try again.');
  });

  it('[P0-1] 递归深度冻结的 contextBridge 对象经 ElectronAdapter 包装后支持方法调用、错误反序列化、子命名空间与对象展开', async () => {
    const statusBytes = concatBytes(
      encodeLenDelimited(
        3,
        encodeAny(
          'type.googleapis.com/google.rpc.ErrorInfo',
          encodeErrorInfo(ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT, 'verdor.core.v1', {
            target_name: 'FrozenRepo',
            runtime_dir_name: '.verdor-runtime',
          }),
        ),
      ),
    );
    const md = new grpc.Metadata();
    md.add('grpc-status-details-bin', Buffer.from(statusBytes));
    const prodEncoded = formatGrpcError(
      Object.assign(new Error('raw'), {
        code: grpc.status.INVALID_ARGUMENT,
        details: 'frozen bridge failure',
        metadata: md,
      }) as grpc.ServiceError,
    );
    const ipcErr = new Error(
      `Error invoking remote method 'verdor:project:register-repo': Error: ${prodEncoded.message}`,
    );

    const navigateSpy = vi.fn(async () => {});
    const frozenBridge = deepFreeze({
      runtimeProfile: 'production' as const,
      hostPlatform: 'darwin' as const,
      getPreferences: async () => ({ theme: 'system', uiLanguage: 'zh-CN' }),
      project: {
        registerRepo: async () => {
          throw ipcErr;
        },
      },
      browser: {
        navigate: (...args: unknown[]) => navigateSpy(...(args as [])),
        goBack: async () => {},
        goForward: async () => {},
        reload: async () => {},
        openDevTools: async () => {},
        syncBounds: async () => {},
        setOccluded: async () => {},
        disposeView: async () => {},
        onNavigationState: () => () => {},
        extraFlag: 'frozen-value',
      },
    }) as unknown as VerdorDesktopApi;

    expect(Object.isFrozen(frozenBridge)).toBe(true);
    expect(Object.isFrozen(frozenBridge.project)).toBe(true);
    expect(Object.isFrozen(frozenBridge.browser)).toBe(true);

    const adapter = createElectronAdapter(frozenBridge);

    // 1. 顶层方法调用与标量属性读取不触发 Proxy [[Get]] 不变量 TypeError
    expect(adapter.hostPlatform).toBe('darwin');
    await expect(adapter.getPreferences()).resolves.toMatchObject({ uiLanguage: 'zh-CN' });

    // 2. 子命名空间错误反序列化完整保留结构化字段
    await expect(
      adapter.project?.registerRepo({ originRootPath: '/tmp/FrozenRepo' }),
    ).rejects.toMatchObject({
      errorReason: ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT,
      errorMetadata: { target_name: 'FrozenRepo', runtime_dir_name: '.verdor-runtime' },
    });

    // 3. adapter.browser 内部 `{ ...raw }` 与外部 `{ ...adapter.browser }`、Object.keys、in 均合法无 TypeError
    const browser = adapter.browser!;
    expect(browser).toBeDefined();
    expect('navigate' in browser).toBe(true);
    expect(Object.keys(browser)).toContain('navigate');
    const spreadBrowser = { ...browser } as Record<string, unknown>;
    expect(spreadBrowser.extraFlag).toBe('frozen-value');
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    await expect(
      browser.navigate('pane-0::tab-1', 'https://verdor.dev', bounds),
    ).resolves.toBeUndefined();
    expect(navigateSpy).toHaveBeenCalledWith('pane-0::tab-1', 'https://verdor.dev', bounds);
  });
});
