import { describe, expect, it, vi } from 'vitest';
import {
  ARTIFACT_WEB_UPLOAD_CHUNK_BYTES,
  CAPABILITY_ARTIFACTS_V1,
  computeSha256Hex,
  decodeBase64ToBytes,
  encodeBytesToBase64Chunked,
  normalizeArtifactEventFrame,
  normalizeArtifactSummary,
  normalizeCommentThread,
  normalizeProtoInt64,
  normalizeProtoUint64,
  normalizeUploadArtifactBlobChunkResult,
} from '../../../src/shared/types/artifact';
import type { DesktopPreferences } from '../../../src/shared/types/preferences';
import { parseSessionRightSideStatePayload } from '../../../src/shared/types/right-side';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { selectVisibleRightSideModules } from '../../../src/renderer/stores/ui/pane-helpers';
import { sanitizeSessionRightSide } from '../../../src/renderer/stores/right-side-sanitizer';
import { buildCommandPaletteActionGroups } from '../../../src/renderer/components/common/commandPaletteItems';
import { buildWorkspaceFileTargetId } from '../../../src/renderer/features/right-side/artifacts/viewer-types';
import {
  pullArtifactBlobViaConnect,
  uploadArtifactBlobViaConnect,
  WebArtifactBlobCache,
} from '../../../src/renderer/platform/web/artifact-rpc';
import { normalizeNoticeFrame } from '../../../src/renderer/platform/web/streams';

const BASE_DEFAULTS: DesktopPreferences = {
  lastMode: null,
  lastWorkspaceRoot: '/workspace',
  sidebarWidth: 280,
  terminalHeight: 240,
  terminalOpen: false,
  clientId: 'desktop-test-client',
};

describe('RightSideModuleId "artifacts" 持久化往返与旧版 Daemon 能力位隐藏', () => {
  it('sanitizePreferences 与 parseSessionRightSideStatePayload 完整保留 "artifacts" 与布尔 artifactWebOfflineOnly', () => {
    const prefs = sanitizePreferences(
      {
        artifactWebOfflineOnly: true,
        rightPanes: [
          { openTabs: ['git', 'artifacts', 'files'], activeTab: 'artifacts', fsViewMode: 'source' },
          { openTabs: ['artifacts'], activeTab: 'artifacts', fsViewMode: 'render' },
        ],
      },
      BASE_DEFAULTS,
    );
    expect(prefs.artifactWebOfflineOnly).toBe(true);
    expect(prefs.rightPanes?.[0].openTabs).toEqual(['git', 'artifacts', 'files']);
    expect(prefs.rightPanes?.[0].activeTab).toBe('artifacts');

    // 非法非布尔值回退 false
    const badPrefs = sanitizePreferences(
      {
        artifactWebOfflineOnly: 'yes' as unknown as boolean,
      },
      BASE_DEFAULTS,
    );
    expect(badPrefs.artifactWebOfflineOnly).toBe(false);

    // 会话级持久化 JSON 往返保留 artifacts
    const parsed = parseSessionRightSideStatePayload(
      JSON.stringify({
        right_open: true,
        right_base_width: 420,
        right_split: false,
        split_ratio: 0.5,
        panes: [
          {
            open_tabs: ['artifacts', 'files'],
            active_tab: 'artifacts',
            open_plugin_tabs: [],
            active_plugin_tab_id: '',
            open_file_tabs: [],
            sheet_open: true,
            custom_sheet_width: null,
            selected_item_path: 'art_01HZX',
            selected_item_root: '',
            fs_view_mode: 'source',
            fs_filter: '',
          },
          {
            open_tabs: [],
            active_tab: '',
            open_plugin_tabs: [],
            active_plugin_tab_id: '',
            open_file_tabs: [],
            sheet_open: false,
            custom_sheet_width: null,
            selected_item_path: '',
            selected_item_root: '',
            fs_view_mode: 'source',
            fs_filter: '',
          },
        ],
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.panes[0].open_tabs).toEqual(['artifacts', 'files']);
    expect(parsed?.panes[0].active_tab).toBe('artifacts');

    // 自由对话（无工作区挂载）下保留 artifacts 与选中产物 ID
    const freeChatSanitized = sanitizeSessionRightSide(parsed!, {
      validRoots: [],
      hasWorkspaceOrMounts: false,
      validMountIds: [],
      registeredPluginTabIds: [],
      pluginsReady: true,
      validTerminalTaskIds: [],
      terminalTasksReady: true,
      isArchived: false,
      artifactsSupported: true,
    });
    expect(freeChatSanitized.payload.panes[0].active_tab).toBe('artifacts');
    expect(freeChatSanitized.payload.panes[0].selected_item_path).toBe('art_01HZX');

    // 旧版 Daemon（artifactsSupported === false）自动裁剪持久化中的 artifacts
    const legacySanitized = sanitizeSessionRightSide(parsed!, {
      validRoots: [],
      hasWorkspaceOrMounts: false,
      validMountIds: [],
      registeredPluginTabIds: [],
      pluginsReady: true,
      validTerminalTaskIds: [],
      terminalTasksReady: true,
      isArchived: false,
      artifactsSupported: false,
    });
    expect(legacySanitized.payload.panes[0].open_tabs).toEqual(['files']);
    expect(legacySanitized.payload.panes[0].active_tab).toBe('files');
  });

  it('selectVisibleRightSideModules 与命令面板依据 artifacts.v1 能力位精确显示或隐藏产物入口', () => {
    const legacyModules = selectVisibleRightSideModules(['core.v1']);
    expect(legacyModules.map((m) => m.id)).not.toContain('artifacts');
    expect(selectVisibleRightSideModules(null).map((m) => m.id)).not.toContain('artifacts');

    const modernModules = selectVisibleRightSideModules(['core.v1', CAPABILITY_ARTIFACTS_V1]);
    expect(modernModules.map((m) => m.id)).toContain('artifacts');

    const basePaletteInput = {
      effectiveNodeId: 'local',
      activeNodeId: 'local',
      nodes: [],
      resolvedTheme: 'dark' as const,
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded' as const,
      setBoardPlacement: vi.fn(),
      motionMode: 'full' as const,
      resolvedMotionMode: 'full' as const,
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (fn: () => void) => fn(),
      openModuleInPane: vi.fn(),
      setRightOpen: vi.fn(),
      toggleRightSplit: vi.fn(),
      toggleRight: vi.fn(),
      setTheme: vi.fn(),
      toggleSidebar: vi.fn(),
      setMotionMode: vi.fn(),
      pushToast: vi.fn(),
      openDiagnosticsModal: vi.fn(),
      navigateTo: vi.fn(),
    };

    const legacyPalette = buildCommandPaletteActionGroups({
      ...basePaletteInput,
      daemonCapabilities: ['core.v1'],
    });
    expect(legacyPalette.rightSideItems.some((item) => item.key === 'artifacts')).toBe(false);

    const modernPalette = buildCommandPaletteActionGroups({
      ...basePaletteInput,
      daemonCapabilities: [CAPABILITY_ARTIFACTS_V1],
    });
    expect(modernPalette.rightSideItems.some((item) => item.key === 'artifacts')).toBe(true);
  });
});

describe('32 KiB 分块 Base64、protojson uint64/0 归一化与 Web 分块传输安全校验', () => {
  it('32 KiB 分块循环 Base64 编解码支持 > 512 KiB 二进制大载荷且零栈溢出', () => {
    const size = 600 * 1024 + 17;
    const payload = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) {
      payload[i] = (i * 31 + 7) & 0xff;
    }

    const encoded = encodeBytesToBase64Chunked(payload);
    expect(encoded.length).toBeGreaterThan(size);
    const decoded = decodeBase64ToBytes(encoded);
    expect(decoded.byteLength).toBe(payload.byteLength);
    expect(computeSha256Hex(decoded)).toBe(computeSha256Hex(payload));
  });

  it('严格归一化 protojson 字符串化 uint64/int64 与被省略的默认值 0', () => {
    expect(normalizeProtoUint64('42')).toBe(42);
    expect(normalizeProtoUint64(undefined)).toBe(0);
    expect(normalizeProtoUint64('-5')).toBe(0);
    expect(normalizeProtoInt64('1735000000123')).toBe(1735000000123);
    expect(normalizeProtoInt64(undefined)).toBe(0);

    const summary = normalizeArtifactSummary({
      artifact_id: 'art_01',
      title: 'Architecture Notes',
      type_name: 'document',
      head_version: '12',
      // seen_version / open_comment_count / deleted_unix_ms 被 protojson 省略
      updated_unix_ms: '1735000000999',
    });
    expect(summary.artifactId).toBe('art_01');
    expect(summary.headVersion).toBe(12);
    expect(summary.seenVersion).toBe(0);
    expect(summary.openCommentCount).toBe(0);
    expect(summary.deletedUnixMs).toBe(0);
    expect(summary.updatedUnixMs).toBe(1735000000999);

    const uploadChunkRes = normalizeUploadArtifactBlobChunkResult({
      upload_id: 'up_1',
      received_bytes: '262144',
      finalized: true,
      blob_sha256: 'AB'.repeat(32),
      size_bytes: '262144',
    });
    expect(uploadChunkRes.receivedBytes).toBe(262144);
    expect(uploadChunkRes.sizeBytes).toBe(262144);
    expect(uploadChunkRes.blobSha256).toBe('ab'.repeat(32));

    const thread = normalizeCommentThread({
      thread_id: 'thr_1',
      target_kind: 'COMMENT_TARGET_KIND_WORKSPACE_FILE',
      target_id: 'repo:r1:docs/spec.md',
      creator_session_id: 'sess_1',
      status: 'COMMENT_THREAD_STATUS_OPEN',
      anchor: {
        version: '3',
        block_index: 2,
        missing: true,
      },
      entries: [
        {
          comment_id: 'cmt_1',
          thread_id: 'thr_1',
          seq: '1',
          author_kind: 'COMMENT_AUTHOR_KIND_USER',
          body: '请补充边界条件',
        },
      ],
    });
    expect(thread.targetKind).toBe('WORKSPACE_FILE');
    expect(thread.status).toBe('OPEN');
    expect(thread.sentUnixMs).toBe(0);
    expect(thread.anchor.version).toBe(3);
    expect(thread.anchor.missing).toBe(true);
    expect(thread.entries[0]?.seq).toBe(1);

    const eventFrame = normalizeArtifactEventFrame({
      event_seq: '99',
      timestamp_unix_ms: '1735000001000',
      version_changed: {
        action: 'updated',
        artifact: { artifact_id: 'art_01', head_version: '4' },
      },
    });
    expect(eventFrame.event).toBe('versionChanged');
    expect(eventFrame.eventSeq).toBe(99);
    expect(eventFrame.versionChanged?.artifact?.headVersion).toBe(4);

    const notice = normalizeNoticeFrame({
      notice_id: '7',
      artifact_changed: {
        artifact_id: 'art_01',
        action: 'updated',
        head_version: '5',
      },
    });
    expect(notice.payload).toBe('artifactChanged');
    expect(notice.artifactChanged?.artifactId).toBe('art_01');
    expect(notice.artifactChanged?.headVersion).toBe('5');
    expect(notice.artifactChanged?.seenVersion).toBe('0');
  });

  it('uploadArtifactBlobViaConnect 强制 <= 256 KiB 分片上传，pullArtifactBlobViaConnect 核验 SHA-256 并拒绝篡改', async () => {
    const bigBytes = new Uint8Array(ARTIFACT_WEB_UPLOAD_CHUNK_BYTES * 2 + 123);
    for (let i = 0; i < bigBytes.byteLength; i += 1) {
      bigBytes[i] = i & 0xff;
    }
    const expectedSha = computeSha256Hex(bigBytes);
    const seenChunkSizes: number[] = [];

    const mockUploadFetch: typeof globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        offset: string;
        chunk: string;
        isFinal: boolean;
      };
      const decoded = decodeBase64ToBytes(body.chunk);
      seenChunkSizes.push(decoded.byteLength);
      return new Response(
        JSON.stringify({
          uploadId: 'up_web_1',
          receivedBytes: String(Number(body.offset) + decoded.byteLength),
          finalized: body.isFinal,
          blobSha256: body.isFinal ? expectedSha : '',
          sizeBytes: body.isFinal ? String(bigBytes.byteLength) : '0',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const uploadRes = await uploadArtifactBlobViaConnect(
      { baseUrl: 'https://node.example.com', bearerToken: 'tok', fetchImpl: mockUploadFetch },
      { bytes: bigBytes, chunkBytes: 1024 * 1024 /* 故意传入 1 MiB 验证 Web 端强制上限 256 KiB */ },
    );
    expect(uploadRes.blobSha256).toBe(expectedSha);
    expect(seenChunkSizes).toEqual([
      ARTIFACT_WEB_UPLOAD_CHUNK_BYTES,
      ARTIFACT_WEB_UPLOAD_CHUNK_BYTES,
      123,
    ]);

    // 验证 PullArtifactBlob 正常校验与缓存命中
    const smallBytes = new TextEncoder().encode('hello-web-pull');
    const smallSha = computeSha256Hex(smallBytes);
    const cache = new WebArtifactBlobCache();
    const mockPullFetch: typeof globalThis.fetch = vi.fn(async () => {
      const ndjson = `${JSON.stringify({
        chunk: encodeBytesToBase64Chunked(smallBytes),
        offset: '0',
        totalBytes: String(smallBytes.byteLength),
        isFinal: true,
      })}\n`;
      return new Response(ndjson, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const pulled1 = await pullArtifactBlobViaConnect(
      { baseUrl: 'https://node.example.com', bearerToken: 'tok', fetchImpl: mockPullFetch },
      { blobSha256: smallSha },
      cache,
    );
    expect(pulled1.fromCache).toBe(false);
    expect(new TextDecoder().decode(pulled1.bytes)).toBe('hello-web-pull');

    const pulled2 = await pullArtifactBlobViaConnect(
      { baseUrl: 'https://node.example.com', bearerToken: 'tok', fetchImpl: mockPullFetch },
      { blobSha256: smallSha },
      cache,
    );
    expect(pulled2.fromCache).toBe(true);
    expect(mockPullFetch).toHaveBeenCalledTimes(1);

    // 篡改响应分块应抛出 CHECKSUM_MISMATCH
    const tamperedFetch: typeof globalThis.fetch = vi.fn(async () => {
      const ndjson = `${JSON.stringify({
        chunk: encodeBytesToBase64Chunked(new TextEncoder().encode('tampered-payload')),
        offset: '0',
        totalBytes: '16',
        isFinal: true,
      })}\n`;
      return new Response(ndjson, { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await expect(
      pullArtifactBlobViaConnect(
        { baseUrl: 'https://node.example.com', bearerToken: 'tok', fetchImpl: tamperedFetch },
        { blobSha256: smallSha, bypassCache: true },
      ),
    ).rejects.toThrow(/ARTIFACT_BLOB_CHECKSUM_MISMATCH/);
  });

  it('buildWorkspaceFileTargetId 在已登记仓库与独立工作区间生成规范 target_id', () => {
    expect(
      buildWorkspaceFileTargetId({
        repoId: 'repo_verdor_01',
        workspaceRoot: '/Users/dev/verdor',
        relativePath: './docs\\design\\0071.md',
      }),
    ).toBe('repo:repo_verdor_01:docs/design/0071.md');

    const wsId = buildWorkspaceFileTargetId({
      workspaceRoot: '/Users/dev/standalone/',
      relativePath: '/README.md',
    });
    expect(wsId).toBe(`ws:${computeSha256Hex('/Users/dev/standalone').slice(0, 16)}:README.md`);
  });
});
