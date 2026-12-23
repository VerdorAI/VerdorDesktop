// @vitest-environment node
/**
 * Carbon R1 桌面端修复回归测试（`P1-1` / `P1-2` / `P1-4` / `P2-2`）。
 */

import { EventEmitter } from 'node:events';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { encodeEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IPC_INVOKE } from '@shared/contracts/channels';
import {
  ERROR_REASONS,
  extractStructuredErrorInfo,
  type StreamErrorEvent,
} from '@shared/types/index';

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler);
    }),
  },
}));

import { changeRendererLanguage, initRendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { presentError } from '@/lib/presentError';
import { createPlatformCapabilities } from '@/platform/capabilities';
import { resetVerdorClientForTests, setRuntimeProfileForTests } from '@/platform/runtime';
import { WebStreamHub } from '@/platform/web/streams';
import { registerSessionIpc } from '../../../src/main/ipc/session.ipc';
import { formatGrpcError, setMainRuntimeProfile } from '../../../src/main/rpc/client-pool';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';

function makeFramedEndStreamResponse(endPayload: Record<string, unknown>): Response {
  const frame = encodeEnvelope(endStreamFlag, new TextEncoder().encode(JSON.stringify(endPayload)));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(frame);
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/connect+json' },
  });
}

afterEach(async () => {
  ipcHandlers.clear();
  setMainRuntimeProfile('production');
  resetVerdorClientForTests();
  await changeRendererLanguage('zh-CN', 'zh-CN');
  vi.restoreAllMocks();
});

describe('Carbon R1 · [P1-1] Web 流 EndStream details 与 Electron 隔离态 rd 透传', () => {
  it('Web consumeSessionStream 与 consumeNoticeStream 完整保留 EndStream details[] 并在隔离态透传', async () => {
    const endPayload = {
      error: {
        code: 'invalid_argument',
        message: 'path /Users/bob/VerdorDesktop contains verdor root',
        details: [
          {
            type: 'google.rpc.ErrorInfo',
            debug: {
              reason: ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT,
              domain: 'verdor.core.v1',
              metadata: { target_name: 'VerdorDesktop', runtime_dir_name: '.verdor-runtime' },
            },
          },
          {
            type: 'google.rpc.LocalizedMessage',
            debug: { locale: 'en-US', message: 'Cannot register VerdorDesktop' },
          },
          {
            type: 'google.rpc.BadRequest',
            debug: {
              fieldViolations: [{ field: 'origin_root_path', description: '包含运行数据目录' }],
            },
          },
        ],
      },
    };

    const hub = new WebStreamHub(0);
    const emitted: StreamErrorEvent[] = [];
    hub.onStreamError((info) => emitted.push(info));

    setRuntimeProfileForTests('production');
    const fetchMock = vi.fn(async () => makeFramedEndStreamResponse(endPayload));
    const endpoint = {
      baseUrl: 'https://daemon.verdor.test',
      bearerToken: null,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
    };

    hub.watchSession('sess-1', 0, endpoint);
    hub.startWatchNotices(endpoint, 0);
    await new Promise((r) => setTimeout(r, 30));
    hub.unwatchSession('sess-1');
    hub.stopWatchNotices();

    const sessionErr = emitted.find((item) => item.stream === 'session');
    const noticeErr = emitted.find((item) => item.stream === 'notices');
    expect(sessionErr).toBeDefined();
    expect(noticeErr).toBeDefined();

    for (const item of [sessionErr!, noticeErr!]) {
      const info = extractStructuredErrorInfo(item.error);
      expect(info?.reason).toBe(ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT);
      expect(info?.localizedMessage).toBe('Cannot register VerdorDesktop');
      expect(info?.fieldViolations).toEqual([
        { field: 'origin_root_path', description: '包含运行数据目录' },
      ]);
      const presented = presentError(item.error);
      expect(presented.reason).toBe(ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT);
      expect(presented.fieldErrors).toEqual({ origin_root_path: '包含运行数据目录' });
    }
  });

  it('Electron session.ipc 与 session.service 在隔离态保留 rd 且正式态不写入 rd', async () => {
    const rawGrpcErr = Object.assign(new Error('raw'), {
      code: grpc.status.FAILED_PRECONDITION,
      details: 'failed at /Users/alice/workspace Authorization: Bearer tok_secret_123',
      metadata: new grpc.Metadata(),
    }) as grpc.ServiceError;

    // 1. registerSessionIpc 不再二次剥离 formatGrpcError 产出的隔离态 rd
    setMainRuntimeProfile('isolated');
    const isolatedErr = formatGrpcError(rawGrpcErr);
    expect(extractStructuredErrorInfo(isolatedErr.message)?.redactedDetail).toContain('~/workspace');

    const fakeBridge = {
      createSession: vi.fn(async () => {
        throw isolatedErr;
      }),
      archiveSession: vi.fn(async () => {
        throw isolatedErr;
      }),
      sendSessionCommand: vi.fn(async () => {
        throw isolatedErr;
      }),
    };
    registerSessionIpc({ getBridge: () => fakeBridge } as never);

    for (const channel of [
      IPC_INVOKE.sessionCreate,
      IPC_INVOKE.sessionArchive,
      IPC_INVOKE.sessionSendCommand,
    ]) {
      const handler = ipcHandlers.get(channel);
      expect(handler).toBeTypeOf('function');
      let caught: unknown;
      try {
        await handler!({}, {});
      } catch (err) {
        caught = err;
      }
      const info = extractStructuredErrorInfo(caught);
      expect(info?.redactedDetail).toContain('~/workspace');
      expect(info?.redactedDetail).not.toContain('tok_secret_123');
      expect(info?.redactedDetail).not.toContain('/Users/alice');
    }

    // 2. SessionRpcService.createSessionStream 与 generateContinuationSummaryStream 隔离态保留 rd，正式态不写 rd
    const runStreamCase = (profile: 'isolated' | 'production') => {
      setMainRuntimeProfile(profile);
      const createStream = new EventEmitter() as EventEmitter & { cancel: () => void };
      createStream.cancel = vi.fn();
      const summaryStream = new EventEmitter() as EventEmitter & { cancel: () => void };
      summaryStream.cancel = vi.fn();

      const fakePool = {
        require: () => ({
          session: {
            createSessionStream: () => createStream,
            generateContinuationSummary: () => summaryStream,
          },
          buildMetadata: () => new grpc.Metadata(),
        }),
      };
      const service = new SessionRpcService(fakePool as never);

      const createEnvelopes: Array<{ error?: string }> = [];
      service.createSessionStream({ harnessKind: 'HARNESS_KIND_BAMBOO' } as never, (env) =>
        createEnvelopes.push(env),
      );
      createStream.emit('error', rawGrpcErr);

      const summaryEnvelopes: Array<{ error?: string }> = [];
      service.generateContinuationSummaryStream({ sessionId: 's-1' } as never, (env) =>
        summaryEnvelopes.push(env),
      );
      summaryStream.emit('error', rawGrpcErr);

      return {
        createRd: extractStructuredErrorInfo(createEnvelopes[0]?.error)?.redactedDetail,
        summaryRd: extractStructuredErrorInfo(summaryEnvelopes[0]?.error)?.redactedDetail,
      };
    };

    const isoRes = runStreamCase('isolated');
    expect(isoRes.createRd).toContain('~/workspace');
    expect(isoRes.createRd).not.toContain('tok_secret_123');
    expect(isoRes.summaryRd).toContain('~/workspace');

    const prodRes = runStreamCase('production');
    expect(prodRes.createRd).toBeUndefined();
    expect(prodRes.summaryRd).toBeUndefined();
  });
});

describe('Carbon R1 · [P1-2] 设置搜索索引覆盖界面语言与 AI 输出语言', () => {
  it('中英文关键词均精准命中 appearance-ui-language 与 advanced-ai-output-locale', async () => {
    await initRendererI18n({ preference: 'zh-CN' });
    const caps = createPlatformCapabilities('electron');

    for (const q of ['语言', '界面语言', 'language', 'English', '中文', 'i18n']) {
      const hits = searchSettingsItems(q, caps);
      const item = hits.find((entry) => entry.id === 'appearance-ui-language');
      expect(item, `query="${q}" should match appearance-ui-language`).toBeDefined();
      expect(item?.sectionId).toBe('appearance');
      expect(item?.rowId).toBe('settings-row-ui-language');
    }

    for (const q of ['AI 输出语言', 'output language']) {
      const hits = searchSettingsItems(q, caps);
      const item = hits.find((entry) => entry.id === 'advanced-ai-output-locale');
      expect(item, `query="${q}" should match advanced-ai-output-locale`).toBeDefined();
      expect(item?.sectionId).toBe('advanced');
      expect(item?.rowId).toBe('settings-row-ai-output-locale');
    }

    await changeRendererLanguage('en-US');
    const enUiLang = searchSettingsItems('Interface Language', caps).find(
      (entry) => entry.id === 'appearance-ui-language',
    );
    expect(enUiLang?.title).toBe('Interface Language');
    const enAiLang = searchSettingsItems('AI Output Language', caps).find(
      (entry) => entry.id === 'advanced-ai-output-locale',
    );
    expect(enAiLang?.title).toBe('AI Output Language');
  });
});

describe('Carbon R1 · [P1-4] useAppTranslation 无 Dispatcher 静默降级、SSR 与零警告', () => {
  it('直接函数调用不触发 Invalid hook call 警告，且 SSR 随语种热切渲染对应文本', async () => {
    await initRendererI18n({ preference: 'zh-CN' });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const ProbeComponent: React.FC = () => {
      const { t, locale } = useAppTranslation('settings');
      return React.createElement('span', { 'data-locale': locale }, t('appearance.languageTitle'));
    };

    // 1. 直接函数调用（无 React Dispatcher）零 Invalid hook call 警告
    const directEl = ProbeComponent({}) as React.ReactElement<{
      'data-locale': string;
      children: string;
    }>;
    expect(directEl.props['data-locale']).toBe('zh-CN');
    expect(directEl.props.children).toBe('界面语言');
    expect(errorSpy).not.toHaveBeenCalled();

    // 2. SSR renderToStaticMarkup 走活跃 React 19 Dispatcher（useSyncExternalStore）
    const zhHtml = renderToStaticMarkup(React.createElement(ProbeComponent));
    expect(zhHtml).toContain('data-locale="zh-CN"');
    expect(zhHtml).toContain('界面语言');

    await changeRendererLanguage('en-US');
    const enHtml = renderToStaticMarkup(React.createElement(ProbeComponent));
    expect(enHtml).toContain('data-locale="en-US"');
    expect(enHtml).toContain('Interface Language');
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
