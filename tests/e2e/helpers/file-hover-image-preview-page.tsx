import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import '@/styles/globals.css';
import {
  FileHoverCard,
  FileSnippetCache,
  type FileSnippetSource,
} from '@/features/link-preview';
import { initRendererI18n, rendererI18n } from '@/i18n';

export interface FileHoverImageLayoutSnapshot {
  readonly imageCardW: number;
  readonly imageCardH: number;
  readonly imgNaturalW: number;
  readonly imgNaturalH: number;
  readonly imgRenderedW: number;
  readonly imgRenderedH: number;
  readonly imgFooterVisible: boolean;
  readonly hasWrapToggleOnImage: boolean;
  readonly permCardW: number;
  readonly permCardH: number;
  readonly permCenteredDeltaX: number;
  readonly permCenteredDeltaY: number;
  readonly hasWrapToggleOnPerm: boolean;
}

declare global {
  interface Window {
    fileHoverImageTest?: {
      setTheme: (theme: 'dark' | 'light') => Promise<FileHoverImageLayoutSnapshot>;
      measure: () => FileHoverImageLayoutSnapshot;
    };
  }
}

// 生成一块清晰带渐变与边框的测试 PNG（通过 canvas 转 Uint8Array 走完整 blob ObjectURL 链路）
function createSamplePngBytes(): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 280;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 480, 280);
  grad.addColorStop(0, '#1f4d3a');
  grad.addColorStop(1, '#3b7a62');
  ctx.fillStyle = grad;
  ctx.fillRect(16, 16, 448, 248);
  ctx.fillStyle = '#f5f2eb';
  ctx.font = '600 28px system-ui, sans-serif';
  ctx.fillText('Verdor Image Preview', 84, 150);
  const dataUrl = canvas.toDataURL('image/png');
  const raw = atob(dataUrl.split(',')[1] ?? '');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const sampleBytes = createSamplePngBytes();

const mockSource: FileSnippetSource = {
  async readFileSnippet() {
    return null;
  },
  async readFileSnippetOutcome({ filePath }) {
    if (filePath.includes('permission-denied')) {
      return { kind: 'unavailable', reason: 'permission_denied', retryable: false };
    }
    return {
      kind: 'ok',
      snippet: {
        filePath,
        resolvedPath: filePath,
        content: '',
        imageBytes: sampleBytes,
        imageMime: 'image/png',
        totalBytes: sampleBytes.byteLength,
        sourceKind: 'external_rpc',
      },
    };
  },
};

const testCache = new FileSnippetCache({ ttlMs: 60_000 });

function measureLayout(): FileHoverImageLayoutSnapshot {
  const cards = document.querySelectorAll<HTMLElement>('[data-slot="file-hover-card"]');
  const imageCard = cards[0];
  const permCard = cards[1];
  const img = imageCard?.querySelector<HTMLImageElement>('[data-slot="file-hover-image-preview"]');
  const imgFooter = imageCard?.querySelector<HTMLElement>('[data-slot="file-hover-image-footer"]');
  const permUnavailable = permCard?.querySelector<HTMLElement>('[data-slot="file-hover-unavailable"]');
  const permTitle = permUnavailable?.querySelector('p');
  const permBox = permUnavailable?.getBoundingClientRect();
  const titleBox = permTitle?.getBoundingClientRect();

  const imgCardRect = imageCard?.getBoundingClientRect();
  const imgFooterRect = imgFooter?.getBoundingClientRect();
  const permCardRect = permCard?.getBoundingClientRect();
  const imgRect = img?.getBoundingClientRect();

  const permCenterX = permBox ? permBox.left + permBox.width / 2 : 0;
  const titleCenterX = titleBox ? titleBox.left + titleBox.width / 2 : 0;
  const permCenterY = permBox ? permBox.top + permBox.height / 2 : 0;
  const titleCenterY = titleBox ? titleBox.top + titleBox.height / 2 : 0;

  return {
    imageCardW: Math.round(imgCardRect?.width ?? 0),
    imageCardH: Math.round(imgCardRect?.height ?? 0),
    imgNaturalW: img?.naturalWidth ?? 0,
    imgNaturalH: img?.naturalHeight ?? 0,
    imgRenderedW: Math.round(imgRect?.width ?? 0),
    imgRenderedH: Math.round(imgRect?.height ?? 0),
    imgFooterVisible: Boolean(
      imgCardRect &&
        imgFooterRect &&
        imgFooterRect.height >= 16 &&
        imgFooterRect.bottom <= imgCardRect.bottom + 1,
    ),
    hasWrapToggleOnImage: Boolean(imageCard?.querySelector('[data-slot="file-hover-wrap-toggle"]')),
    permCardW: Math.round(permCardRect?.width ?? 0),
    permCardH: Math.round(permCardRect?.height ?? 0),
    permCenteredDeltaX: Math.round(Math.abs(permCenterX - titleCenterX)),
    permCenteredDeltaY: Math.round(Math.abs(permCenterY - titleCenterY)),
    hasWrapToggleOnPerm: Boolean(permCard?.querySelector('[data-slot="file-hover-wrap-toggle"]')),
  };
}

function waitFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 90)));
  });
}

function Harness() {
  return (
    <div className="flex h-screen w-screen flex-wrap items-center justify-center gap-6 bg-background p-6">
      <FileHoverCard
        target={{ filePath: '/Users/xiaolfeng/shots/model-picker-submenu-light.png' }}
        snippetSource={mockSource}
        cache={testCache}
        onOpenInRightSide={() => {}}
        className="w-[460px]"
      />
      <FileHoverCard
        target={{ filePath: '/Users/xiaolfeng/.verdor/private/permission-denied.png' }}
        snippetSource={mockSource}
        cache={testCache}
        onOpenInRightSide={() => {}}
        className="w-[460px] h-[300px]"
      />
    </div>
  );
}

const mount = document.createElement('div');
document.body.appendChild(mount);

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  createRoot(mount).render(
    <I18nextProvider i18n={rendererI18n}>
      <Harness />
    </I18nextProvider>,
  );

  window.fileHoverImageTest = {
    setTheme: async (theme) => {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      document.documentElement.dataset.theme = theme;
      await waitFrames();
      return measureLayout();
    },
    measure: measureLayout,
  };
});
