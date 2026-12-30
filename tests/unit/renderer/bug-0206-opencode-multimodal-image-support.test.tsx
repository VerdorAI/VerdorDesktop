import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import {
  normalizeHarnessCapabilities,
  normalizeHarnessInfo,
  normalizeSessionSummary,
  normalizeWarmupHarnessResponse,
  type HarnessInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { prepareExternalAttachmentsForSubmit } from '@/features/composer/attachmentTransfer';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import {
  buildProviderCatalog,
  evaluateComposerImageSupport,
  type ComposerImageSupportStatus,
} from '@/features/composer/providerCatalog';
import { rendererI18n } from '@/i18n';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform';
import { useSessionStore } from '@/stores/session.store';

function renderWithZhCN(node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(I18nextProvider, { i18n: rendererI18n }, node),
  );
}

function makeImageFile(name = 'paste.png'): File {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const f = new File([bytes], name, { type: 'image/png' });
  Object.defineProperty(f, 'arrayBuffer', {
    configurable: true,
    value: async () => bytes.buffer.slice(0),
  });
  return f;
}

describe('BUG 0206: OpenCode / ACP 三态图片能力透传与双层裁决', () => {
  beforeEach(async () => {
    await rendererI18n.changeLanguage('zh-CN');
  });

  afterEach(() => {
    resetVerdorClientForTests();
    useSessionStore.getState().reset();
  });

  it('旧版 Daemon 或未握手（UNSPECIFIED）下，OpenCode 与其他 ACP 预设默认放行图片输入而不被静态误拦', () => {
    const opencodeLegacy: HarnessInfo__Output = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_ACP',
      id: 'opencode',
      displayName: 'OpenCode',
      available: true,
      protocol: 'acp',
      capabilities: {
        supportsStreaming: true,
        supportsToolApproval: true,
      },
    });
    const kimiLegacy: HarnessInfo__Output = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_ACP',
      id: 'kimi-code',
      displayName: 'Kimi Code',
      available: true,
      protocol: 'acp',
    });
    const customAcpLegacy: HarnessInfo__Output = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_ACP',
      id: 'custom:my-acp',
      displayName: 'My ACP',
      available: true,
      isCustom: true,
      protocol: 'acp',
    });

    const catalog = buildProviderCatalog([opencodeLegacy, kimiLegacy, customAcpLegacy]);
    for (const id of ['opencode', 'kimi-code', 'custom:my-acp']) {
      const entry = catalog.find((p) => p.providerId === id);
      expect(entry?.capabilities.supportsMultimodalImage).toBe(true);
    }

    // 设置页能力矩阵同步放行 OpenCode / Gemini / Cursor（不再因 HARNESS_KIND_ACP 一刀切降级）
    expect(evaluateHarnessFeature(opencodeLegacy, 'multimodal').supported).toBe(true);
  });

  it('三态协议优先级正确收敛：显式 UNSUPPORTED 压低能力，且休眠会话 UNSPECIFIED 不覆盖预热实测值', () => {
    const opencodeProbe = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_ACP',
      id: 'opencode',
      displayName: 'OpenCode',
      available: true,
      protocol: 'acp',
      capabilities: {
        supportsStreaming: true,
        promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
      },
    });

    const unsupportedCaps = normalizeHarnessCapabilities({
      supports_streaming: true,
      prompt_image_capability: 2,
    } as Record<string, unknown>);
    expect(unsupportedCaps?.promptImageCapability).toBe('PROMPT_IMAGE_CAPABILITY_UNSUPPORTED');

    const warmupResp = normalizeWarmupHarnessResponse({
      harness_kind: 'HARNESS_KIND_ACP',
      provider_id: 'opencode',
      ready: true,
      capabilities: {
        supports_streaming: true,
        prompt_image_capability: 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
      },
    });
    expect(warmupResp.capabilities?.promptImageCapability).toBe(
      'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
    );

    // 1. 预热实测 UNSUPPORTED 权威生效
    const catAfterWarmup = buildProviderCatalog([opencodeProbe], {
      warmedCapabilitiesByProvider: { opencode: warmupResp.capabilities },
    });
    expect(catAfterWarmup[0]?.capabilities.supportsMultimodalImage).toBe(false);

    // 2. 存量休眠会话快照为 UNSPECIFIED 时，不得把预热实测的 UNSUPPORTED 或 SUPPORTED 洗白
    const legacySessionCaps = normalizeHarnessCapabilities({
      supportsStreaming: true,
      promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
    });
    const catDormant = buildProviderCatalog([opencodeProbe], {
      warmedCapabilitiesByProvider: { opencode: warmupResp.capabilities },
      sessionCapabilities: legacySessionCaps,
      activeProviderId: 'opencode',
    });
    expect(catDormant[0]?.capabilities.supportsMultimodalImage).toBe(false);

    // 3. 能力矩阵收到显式 UNSUPPORTED 时诚实降级
    const unsupportedHarness = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_ACP',
      id: 'custom:text-only',
      displayName: 'Text Only ACP',
      available: true,
      protocol: 'acp',
      capabilities: {
        supportsStreaming: true,
        promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
      },
    });
    const evalMatrix = evaluateHarnessFeature(unsupportedHarness, 'multimodal');
    expect(evalMatrix.supported).toBe(false);
    expect(evalMatrix.badge).toBe('degraded');
  });

  it('双层裁决器精确区分多模态模型、自定义未知模型、已知纯文本模型（软提示不硬拦）与 Provider 硬门禁', async () => {
    // 1. OpenCode + 多模态模型 -> supported
    expect(
      evaluateComposerImageSupport({
        providerSupportsImage: true,
        activeModelMetadata: {
          modelId: 'glm-5.3',
          displayName: 'GLM-5.3',
          inputModalities: ['text', 'image'],
        },
      }),
    ).toEqual({
      status: 'supported',
      providerSupportsImage: true,
    });

    // 2. OpenCode + 未命中目录的自定义模型（如 glm-5.3-flash）-> 未知放行不误拦
    expect(
      evaluateComposerImageSupport({
        providerSupportsImage: true,
        activeModelMetadata: {
          modelId: 'glm-5.3-flash',
          displayName: 'GLM-5.3 Flash',
          inputModalities: [],
        },
      }),
    ).toEqual({
      status: 'supported',
      providerSupportsImage: true,
    });
    expect(
      evaluateComposerImageSupport({
        providerSupportsImage: true,
        activeModelMetadata: null,
      }).status,
    ).toBe('supported');

    // 3. OpenCode + 已知纯文本模型 -> model_unsupported（软提示），但 providerSupportsImage 保持 true 不阻断提交
    const modelWarn = evaluateComposerImageSupport({
      providerSupportsImage: true,
      activeModelMetadata: {
        modelId: 'deepseek-r1',
        displayName: 'DeepSeek R1',
        inputModalities: ['text'],
      },
    });
    expect(modelWarn).toEqual({
      status: 'model_unsupported',
      providerSupportsImage: true,
      modelLabel: 'DeepSeek R1',
    });

    const softSubmit = await prepareExternalAttachmentsForSubmit({
      externalFiles: [
        {
          id: 'img-soft',
          kind: 'image',
          name: 'paste.png',
          sizeLabel: '8 B',
          file: makeImageFile('paste.png'),
        },
      ],
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: modelWarn.providerSupportsImage,
      isLocalDaemon: true,
    });
    expect(softSubmit.error).toBeUndefined();
    expect(softSubmit.attachments).toHaveLength(1);
    expect(softSubmit.attachments[0]?.kind).toBe('ATTACHMENT_KIND_IMAGE');

    // 4. 实测不支持图片的 ACP 引擎 -> provider_unsupported（硬门禁阻断纯内存图）
    const providerBlocked = evaluateComposerImageSupport({
      providerSupportsImage: false,
      activeModelMetadata: {
        modelId: 'glm-5.3',
        displayName: 'GLM-5.3',
        inputModalities: ['text', 'image'],
      },
    });
    expect(providerBlocked).toEqual({
      status: 'provider_unsupported',
      providerSupportsImage: false,
    });

    const hardSubmit = await prepareExternalAttachmentsForSubmit({
      externalFiles: [
        {
          id: 'img-hard',
          kind: 'image',
          name: 'paste.png',
          sizeLabel: '8 B',
          file: makeImageFile('paste.png'),
        },
      ],
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: providerBlocked.providerSupportsImage,
      isLocalDaemon: true,
    });
    expect(hardSubmit.error).toContain('当前智能体暂不支持图片输入');
  });

  it('ComposerAttachments 按双层状态准确区分「当前智能体不支持」与「当前模型可能不支持」提示', () => {
    const renderForStatus = (status: ComposerImageSupportStatus) =>
      renderWithZhCN(
        React.createElement(ComposerAttachments, {
          externalFiles: [{ id: 'img-1', kind: 'image', name: 'shot.png', sizeLabel: '12 KB' }],
          supportsMultimodalImage: status !== 'provider_unsupported',
          imageSupportStatus: status,
        }),
      );

    const providerHtml = renderForStatus('provider_unsupported');
    expect(providerHtml).toContain('查看 1 个附件，当前智能体不支持图片');

    const modelHtml = renderForStatus('model_unsupported');
    expect(modelHtml).toContain('查看 1 个附件，当前模型可能不支持图片');

    const supportedHtml = renderForStatus('supported');
    expect(supportedHtml).toContain('aria-label="查看 1 个附件"');
  });

  it('en-US 语言环境下 ComposerAttachments 精确区分 assistant 与 model 两层提示文案', async () => {
    await rendererI18n.changeLanguage('en-US');
    const renderEn = (status: ComposerImageSupportStatus) =>
      renderWithZhCN(
        React.createElement(ComposerAttachments, {
          externalFiles: [{ id: 'img-en', kind: 'image', name: 'shot.png', sizeLabel: '12 KB' }],
          supportsMultimodalImage: status !== 'provider_unsupported',
          imageSupportStatus: status,
        }),
      );

    expect(renderEn('provider_unsupported')).toContain(
      'View 1 attachments, current assistant does not support images',
    );
    expect(renderEn('model_unsupported')).toContain(
      'View 1 attachments, current model may not support images',
    );
  });

  it('延迟建会首轮握手后，session.store 收到 listSessions 新 promptImageCapability 即时刷新 view.capabilities 且不被 UNSPECIFIED 洗白', async () => {
    const initialCaps = normalizeHarnessCapabilities({
      supportsStreaming: true,
      steerCapability: 'STEER_CAPABILITY_FOLLOW_UP_ONLY',
      promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
    })!;
    const initialSession = normalizeSessionSummary({
      sessionId: 'sess-lazy-0206',
      providerId: 'custom:text-only-acp',
      harnessKind: 'HARNESS_KIND_ACP',
      title: 'Lazy Open ACP',
      harnessCapabilities: initialCaps,
    });

    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-lazy-0206',
      activeSessionKey: { nodeId: 'default', sessionId: 'sess-lazy-0206' },
      view: {
        ...prev.view,
        session: initialSession,
        capabilities: initialCaps,
      },
    }));

    // 1. 首轮握手后后端上报 UNSUPPORTED，steerCapability 未变，view.capabilities 仍须实时刷新。
    const observedUnsupported = normalizeSessionSummary({
      sessionId: 'sess-lazy-0206',
      providerId: 'custom:text-only-acp',
      harnessKind: 'HARNESS_KIND_ACP',
      title: 'Lazy Open ACP',
      harnessCapabilities: normalizeHarnessCapabilities({
        supportsStreaming: true,
        steerCapability: 'STEER_CAPABILITY_FOLLOW_UP_ONLY',
        promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
      }),
    });
    const listSessions = vi.fn().mockResolvedValueOnce({
      sessions: [observedUnsupported],
      totalCount: 1,
    });
    setVerdorClientForTests({ listSessions } as unknown as Parameters<
      typeof setVerdorClientForTests
    >[0]);

    await useSessionStore.getState().loadSessions();
    expect(useSessionStore.getState().view.capabilities?.promptImageCapability).toBe(
      'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
    );

    // 2. 后续快照若缺失/返回 UNSPECIFIED，不得把已观测的 UNSUPPORTED 洗回 UNSPECIFIED。
    listSessions.mockResolvedValueOnce({
      sessions: [initialSession],
      totalCount: 1,
    });
    await useSessionStore.getState().loadSessions();
    expect(useSessionStore.getState().view.capabilities?.promptImageCapability).toBe(
      'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
    );
  });
});
