import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeSendSessionCommandResponse,
  normalizeSessionSummary,
  type GetSessionSnapshotResponse__Output,
  type SendSessionCommandResponse__Output,
  type SessionSummary__Output,
  type TurnAttachment__Output,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { applySessionFrame } from '@/entities/timeline/reducer';
import { hydrateSessionSnapshot } from '@/entities/timeline/snapshot';
import { turnAttachmentsToExternalFiles } from '@/features/approval/sessionQueue';
import {
  readDraft,
  resetComposerDraftStoreForTests,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import { getVerdorClient } from '@/platform/runtime';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { useSessionStore } from '@/stores/session.store';

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const PNG_BASE64 = 'iVBORw0KGgoAAAAN';

function makeAttachmentInput(name = 'queued-shot.png'): TurnAttachmentInput {
  return {
    name,
    mimeType: 'image/png',
    kind: 'ATTACHMENT_KIND_IMAGE',
    data: new Uint8Array(PNG_BYTES),
    sizeBytes: PNG_BYTES.byteLength,
  };
}

function makeAttachmentOutput(name = 'queued-shot.png'): TurnAttachment__Output {
  return {
    name,
    mimeType: 'image/png',
    kind: 'ATTACHMENT_KIND_IMAGE',
    data: new Uint8Array(PNG_BYTES) as unknown as TurnAttachment__Output['data'],
    localPath: '',
    sizeBytes: String(PNG_BYTES.byteLength),
    thumbnailData: new Uint8Array(0) as unknown as TurnAttachment__Output['thumbnailData'],
  };
}

function makeSessionSummary(sessionId: string): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId,
    title: `会话 ${sessionId}`,
    workspaceRoot: '/tmp/ws',
    effectiveCwd: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: {
      supportsSteer: true,
      supportsFollowUp: true,
      daemonFollowUp: true,
    },
    latestSeq: '10',
    activeTurnId: 'turn-running',
    turnStatus: 'TURN_STATUS_RUNNING',
    modelProvider: 'openai',
    modelId: 'gpt-5',
    providerId: 'bamboo',
    activeSegmentId: '1',
    segmentCount: 1,
  });
}

function makeSnapshot(
  sessionId: string,
  deliveryQueue?: Record<string, unknown>,
  recentEvents: Record<string, unknown>[] = [],
): GetSessionSnapshotResponse__Output {
  const normalized = normalizeConnectSessionSnapshot({
    session: makeSessionSummary(sessionId),
    latestSeq: '10',
    messages: [],
    recentEvents: recentEvents.map((ev) => normalizeSessionServerFrame(ev)),
    ...(deliveryQueue ? { delivery_queue: deliveryQueue } : {}),
  });
  return {
    ...normalized,
    session: makeSessionSummary(sessionId),
  };
}

function makeAck(
  overrides: Partial<SendSessionCommandResponse__Output> = {},
): SendSessionCommandResponse__Output {
  return {
    status: 'COMMAND_ACK_STATUS_ACCEPTED',
    seq: '20',
    turnId: 'turn-running',
    message: 'withdrawn',
    resolvedByClientId: '',
    clearedSteering: [],
    clearedFollowUp: [],
    operationId: '',
    deliveryId: '',
    disposition: 'DELIVERY_DISPOSITION_UNSPECIFIED',
    operationState: 'COMMAND_OPERATION_STATE_COMPLETED',
    stateRevision: '3',
    clientCmdId: 'w-cmd',
    approvalExecution: null,
    restoredAttachments: [],
    ...overrides,
  };
}

afterEach(() => {
  useSessionStore.getState().reset();
  resetComposerDraftStoreForTests();
  vi.restoreAllMocks();
});

describe('排队消息携带图片撤回/编辑恢复链路', () => {
  it('normalizeSendSessionCommandResponse 正确解码 Connect-Web Base64 与 gRPC 二进制 restored_attachments', () => {
    const connectNormalized = normalizeSendSessionCommandResponse({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      cleared_follow_up: ['请看截图'],
      restored_attachments: [
        {
          name: 'connect-img.png',
          mime_type: 'image/png',
          kind: 1,
          data: PNG_BASE64,
          size_bytes: String(PNG_BYTES.byteLength),
        },
      ],
    });
    expect(connectNormalized.restoredAttachments).toHaveLength(1);
    expect(connectNormalized.restoredAttachments[0]?.kind).toBe('ATTACHMENT_KIND_IMAGE');
    expect(Array.from(connectNormalized.restoredAttachments[0]?.data ?? [])).toEqual(
      Array.from(PNG_BYTES),
    );

    const grpcNormalized = normalizeSendSessionCommandResponse({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      clearedSteering: [''],
      restoredAttachments: [makeAttachmentOutput('grpc-img.png')],
    });
    expect(grpcNormalized.restoredAttachments).toHaveLength(1);
    expect(grpcNormalized.restoredAttachments[0]?.name).toBe('grpc-img.png');
    expect(Array.from(grpcNormalized.restoredAttachments[0]?.data ?? [])).toEqual(
      Array.from(PNG_BYTES),
    );
  });

  it('在途提交尚未入队前到达的完整 queueUpdated 帧不会抹除本地图片缓存，确认入队并清空后正常回收', () => {
    const att = makeAttachmentInput('inflight.png');
    const initial = hydrateSessionSnapshot(
      makeSnapshot('s-race', { issues_complete: true, steering: [], follow_up: [] }),
    );
    useSessionStore.setState({ activeSessionId: 's-race', view: initial });

    useSessionStore.getState().rememberDeliveryDraft('s-race', 'cmd-inflight', {
      text: '在途图片消息',
      markup: '在途图片消息 {{ref:file:src/main.ts}}',
      attachments: [att],
    });

    // 先行完整快照帧（尚未收录 cmd-inflight）抵达，不能抹掉在途图片缓存
    const afterConcurrentEmpty = applySessionFrame(
      useSessionStore.getState().view,
      normalizeSessionServerFrame({
        seq: '11',
        queueUpdated: { issuesComplete: true, steering: [], followUp: [] },
      }),
    );
    expect(afterConcurrentEmpty.deliveryDrafts?.get('cmd-inflight')?.attachments).toHaveLength(1);
    expect(afterConcurrentEmpty.deliveryDrafts?.get('cmd-inflight')?.inFlightLocal).toBe(true);

    // 随后服务端正式推送收录 cmd-inflight 的完整快照帧：保留图片并清除 inFlightLocal
    const afterEnqueued = applySessionFrame(
      afterConcurrentEmpty,
      normalizeSessionServerFrame({
        seq: '12',
        queueUpdated: {
          issuesComplete: true,
          followUp: ['在途图片消息'],
          followUpIds: ['cmd-inflight'],
        },
      }),
    );
    expect(afterEnqueued.deliveryDrafts?.get('cmd-inflight')).toMatchObject({
      text: '在途图片消息',
      markup: '在途图片消息 {{ref:file:src/main.ts}}',
      attachments: [att],
    });
    expect(afterEnqueued.deliveryDrafts?.get('cmd-inflight')?.inFlightLocal).toBeUndefined();

    // 服务端清空队列后，缓存项被完整移除
    const afterCleared = applySessionFrame(
      afterEnqueued,
      normalizeSessionServerFrame({
        seq: '13',
        queueUpdated: { issuesComplete: true, deliveryState: 'cleared' },
      }),
    );
    expect(afterCleared.deliveryDrafts?.size).toBe(0);
  });

  it('跨会话切换后切回，以及 recentEvents 含历史空队列帧时，排队图片与 markup 均完整保留', async () => {
    const att = makeAttachmentInput('switch-keep.png');
    const snapA = makeSnapshot(
      's-a',
      {
        issues_complete: true,
        follow_up: ['切会话保留图片'],
        follow_up_ids: ['cmd-a1'],
      },
      [
        {
          seq: '8',
          queueUpdated: { issuesComplete: true, steering: [], followUp: [] },
        },
      ],
    );
    const snapB = makeSnapshot('s-b', { issues_complete: true, steering: [], follow_up: [] });

    const client = getVerdorClient();
    vi.spyOn(client, 'getSessionSnapshot').mockImplementation(async (sid) =>
      sid === 's-a' ? snapA : snapB,
    );
    vi.spyOn(client, 'watchSession').mockResolvedValue({ watching: true } as never);
    vi.spyOn(client, 'unwatchSession').mockResolvedValue(undefined as never);

    useSessionStore.setState({
      activeSessionId: 's-a',
      view: hydrateSessionSnapshot(snapA),
    });
    useSessionStore.getState().rememberDeliveryDraft('s-a', 'cmd-a1', {
      text: '切会话保留图片',
      markup: '切会话保留图片 {{ref:file:README.md}}',
      attachments: [att],
    });

    await useSessionStore.getState().selectSession('s-b');
    expect(useSessionStore.getState().activeSessionId).toBe('s-b');

    await useSessionStore.getState().selectSession('s-a');
    const draftAfterReturn = useSessionStore.getState().view.deliveryDrafts?.get('cmd-a1');
    expect(draftAfterReturn?.markup).toBe('切会话保留图片 {{ref:file:README.md}}');
    expect(draftAfterReturn?.attachments).toHaveLength(1);
    expect(draftAfterReturn?.attachments?.[0]?.name).toBe('switch-keep.png');
  });

  it('流式 withdrawn 帧早于 RPC 返回删除 view.deliveryDrafts 时，纯图片撤回依然成功返还图片', async () => {
    const att = makeAttachmentInput('pure-race.png');
    const initial = hydrateSessionSnapshot(
      makeSnapshot('s-pure', {
        issues_complete: true,
        follow_up: ['pure-race.png'],
        follow_up_ids: ['cmd-pure'],
      }),
    );
    useSessionStore.setState({ activeSessionId: 's-pure', view: initial });
    useSessionStore.getState().rememberDeliveryDraft('s-pure', 'cmd-pure', {
      text: '',
      markup: '',
      attachments: [att],
    });

    vi.spyOn(getVerdorClient(), 'sendSessionCommand').mockImplementation(async () => {
      // 模拟服务端流式广播早于 unary ACK 到达并删空 view.deliveryDrafts
      useSessionStore.getState().applyBatchedFrames([
        normalizeSessionServerFrame({
          sessionId: 's-pure',
          seq: '15',
          queueUpdated: {
            issuesComplete: true,
            deliveryId: 'cmd-pure',
            deliveryState: 'withdrawn',
          },
        }),
      ]);
      expect(useSessionStore.getState().view.deliveryDrafts?.has('cmd-pure')).toBe(false);
      return makeAck({
        clearedFollowUp: [''],
        deliveryId: 'cmd-pure',
        restoredAttachments: [],
      });
    });

    const withdrawn = await useSessionStore.getState().withdrawDelivery('s-pure', 'cmd-pure');
    expect(withdrawn.text).toBe('');
    expect(withdrawn.attachments).toHaveLength(1);
    expect(withdrawn.attachments[0]?.name).toBe('pure-race.png');
  });

  it('冷重载零本地缓存时，单条撤回与全部撤回均可从 Daemon restoredAttachments 还原图片至输入舱草稿', async () => {
    // 模拟冷重载：从未调用 rememberDeliveryDraft，view.deliveryDrafts 不含附件
    const coldView = hydrateSessionSnapshot(
      makeSnapshot('s-cold', {
        issues_complete: true,
        steering: ['图文插队'],
        steering_ids: ['cmd-cold-1'],
        follow_up: ['cold-only.png'],
        follow_up_ids: ['cmd-cold-2'],
      }),
    );
    useSessionStore.setState({ activeSessionId: 's-cold', view: coldView });

    const sendSpy = vi
      .spyOn(getVerdorClient(), 'sendSessionCommand')
      .mockResolvedValueOnce(
        makeAck({
          clearedFollowUp: [''],
          deliveryId: 'cmd-cold-2',
          restoredAttachments: [makeAttachmentOutput('cold-only.png')],
        }),
      )
      .mockResolvedValueOnce(
        makeAck({
          clearedSteering: ['图文插队'],
          clearedFollowUp: [],
          restoredAttachments: [makeAttachmentOutput('cold-steer.png')],
        }),
      );

    // 1. 冷重载后撤回纯图片条目：依靠 Daemon restoredAttachments 恢复
    const single = await useSessionStore.getState().withdrawDelivery('s-cold', 'cmd-cold-2');
    expect(single.text).toBe('');
    expect(single.attachments).toHaveLength(1);
    expect(single.attachments[0]?.name).toBe('cold-only.png');

    const restoredSingleFiles = turnAttachmentsToExternalFiles(single.attachments);
    expect(restoredSingleFiles).toHaveLength(1);
    expect(restoredSingleFiles[0]).toMatchObject({
      kind: 'image',
      name: 'cold-only.png',
      metaLabel: 'PNG',
    });
    expect(restoredSingleFiles[0]?.file?.size).toBe(PNG_BYTES.byteLength);

    // 模拟回填输入舱草稿槽位并断言草稿保留图片载体
    const key = sessionDraftKey('default', 's-cold');
    updateDraft(key, { markup: '', files: restoredSingleFiles });
    expect(readDraft(key).files).toHaveLength(1);
    expect(readDraft(key).files[0]?.file?.size).toBe(PNG_BYTES.byteLength);

    // 2. 冷重载后全部撤回并编辑：从 clearQueue 的 restoredAttachments 恢复图片
    const cleared = await useSessionStore.getState().clearRemoteQueue('s-cold');
    expect(cleared).not.toBeNull();
    expect(cleared?.steering).toEqual(['图文插队']);
    expect(cleared?.attachments).toHaveLength(1);
    expect(cleared?.attachments[0]?.name).toBe('cold-steer.png');
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });
});
