import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearPersistedLocalQueue,
  deserializeLocalQueueItems,
  loadPersistedLocalQueue,
  normalizeProtoLinkCard,
  savePersistedLocalQueue,
  type LocalQueueStorageAdapter,
  type PersistedLocalQueueItem,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { SAMPLE_PNG_DATA_URL } from './helpers/link-preview-fixtures';

function createMemoryStorage(): LocalQueueStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('Phase 0 contracts: LinkCard v2, ChatComposer localQueue, and UI Store preferences', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    resetVerdorClientForTests();
    vi.restoreAllMocks();
  });

  describe('normalizeProtoLinkCard v2 fields', () => {
    it('validates author avatar Data URL whitelist and clamps diffStats to non-negative ints', () => {
      const card = normalizeProtoLinkCard({
        template: 'LINK_CARD_TEMPLATE_REFERENCE',
        title: 'PR #204',
        author: {
          name: '  Konata  ',
          avatarDataUrl: SAMPLE_PNG_DATA_URL,
        },
        diffStats: {
          additions: 48.9,
          deletions: -12,
        },
      });

      expect(card).not.toBeNull();
      expect(card?.template).toBe('reference');
      expect(card?.author).toEqual({
        name: 'Konata',
        avatarDataUrl: SAMPLE_PNG_DATA_URL,
      });
      expect(card?.diffStats).toEqual({
        additions: 48,
        deletions: 0,
      });

      const strippedAvatar = normalizeProtoLinkCard({
        template: 'reference',
        title: 'PR #205',
        author: {
          name: 'Kagami',
          avatarDataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
        },
      });
      expect(strippedAvatar?.author).toEqual({ name: 'Kagami' });
    });

    it('preserves custom-canvas without mediaDataUrl when canvasSlot is valid, sanitizes iframePath, and clamps height', () => {
      const valid = normalizeProtoLinkCard({
        template: 'LINK_CARD_TEMPLATE_CUSTOM_CANVAS',
        title: 'Plugin Graph',
        canvasSlot: {
          sduiViewJson: ' {"root":{"kind":"text"}} ',
          iframePath: './ui/canvas.html',
          fallbackSummary: 'Fallback graph summary',
          maxHeightPx: 900,
        },
      });
      expect(valid?.template).toBe('custom-canvas');
      expect(valid?.canvasSlot).toEqual({
        sduiViewJson: '{"root":{"kind":"text"}}',
        iframePath: './ui/canvas.html',
        fallbackSummary: 'Fallback graph summary',
        maxHeightPx: 420,
      });

      const defaultAndMinClamped = normalizeProtoLinkCard({
        template: 6,
        title: 'Low Height Canvas',
        canvasSlot: {
          sduiViewJson: '',
          iframePath: 'ui/widget.html',
          fallbackSummary: '',
          maxHeightPx: 40,
        },
      });
      expect(defaultAndMinClamped?.template).toBe('custom-canvas');
      expect(defaultAndMinClamped?.canvasSlot).toEqual({
        iframePath: 'ui/widget.html',
        maxHeightPx: 120,
      });

      const defaultHeight = normalizeProtoLinkCard({
        template: 'custom-canvas',
        title: 'Default Height Canvas',
        canvasSlot: {
          sduiViewJson: '',
          iframePath: '',
          fallbackSummary: 'Static fallback only',
          maxHeightPx: 0,
        },
      });
      expect(defaultHeight?.template).toBe('custom-canvas');
      expect(defaultHeight?.canvasSlot?.maxHeightPx).toBe(280);
    });

    it('blocks unsafe iframePath traversal/protocol injection and falls back empty custom-canvas to summary', () => {
      const unsafeInputs = [
        '../secret.html',
        'ui/%2e%2e/secret.html',
        'javascript:alert(1)',
        'https://evil.example/embed.html',
        '//evil.example/embed.html',
        '/etc/passwd',
        'ui\\card.html',
      ];

      for (const badPath of unsafeInputs) {
        const card = normalizeProtoLinkCard({
          template: 'LINK_CARD_TEMPLATE_CUSTOM_CANVAS',
          title: 'Unsafe Canvas',
          canvasSlot: {
            sduiViewJson: '',
            iframePath: badPath,
            fallbackSummary: '',
            maxHeightPx: 200,
          },
        });
        expect(card?.canvasSlot).toBeUndefined();
        expect(card?.template).toBe('summary');
      }
    });
  });

  describe('chat-composer localQueue persistence helpers', () => {
    it('persists per-session items, marks reloaded items as restored_after_reload, and handles SSR null storage safely', () => {
      const storage = createMemoryStorage();
      const items: PersistedLocalQueueItem[] = [
        {
          id: 'q-1',
          sessionId: 'sess-1',
          markup: 'Check @[file:a.ts]',
          plainText: 'Check @a.ts',
          createdUnixMs: 1700000000000,
          pausedReason: null,
        },
        {
          id: 'q-other',
          sessionId: 'sess-2',
          markup: 'Other',
          plainText: 'Other',
          createdUnixMs: 1700000000001,
          pausedReason: null,
        },
      ];

      expect(savePersistedLocalQueue('sess-1', items, storage)).toBe(true);
      const loaded = loadPersistedLocalQueue('sess-1', storage);
      expect(loaded).toEqual([
        {
          id: 'q-1',
          sessionId: 'sess-1',
          markup: 'Check @[file:a.ts]',
          plainText: 'Check @a.ts',
          createdUnixMs: 1700000000000,
          pausedReason: 'restored_after_reload',
        },
      ]);

      expect(clearPersistedLocalQueue('sess-1', storage)).toBe(true);
      expect(loadPersistedLocalQueue('sess-1', storage)).toEqual([]);

      // SSR / 无 DOM 环境下安全回退
      expect(loadPersistedLocalQueue('sess-1', null)).toEqual([]);
      expect(savePersistedLocalQueue('sess-1', items, null)).toBe(false);
      expect(deserializeLocalQueueItems('invalid json')).toEqual([]);
    });
  });

  describe('ui.store & DesktopPreferences codeWrap / webPreviewEnabled', () => {
    it('defaults codeWrap and webPreviewEnabled to true, supports actions, hydration, reset, and sanitization', async () => {
      const updatePreferences = vi.fn(async () => ({}) as never);
      const getPreferences = vi.fn(async () => ({
        lastMode: null,
        lastWorkspaceRoot: '',
        sidebarWidth: 264,
        terminalHeight: 220,
        terminalOpen: false,
        clientId: 'c-1',
        codeWrap: false,
        webPreviewEnabled: false,
      }));
      setVerdorClientForTests({
        getPreferences,
        updatePreferences,
      } as unknown as VerdorClient);

      expect(useUiStore.getState().codeWrap).toBe(true);
      expect(useUiStore.getState().webPreviewEnabled).toBe(true);
      expect(useUiStore.getState().webLinkPreviewEnabled).toBe(true);

      useUiStore.getState().setCodeWrap(false);
      expect(useUiStore.getState().codeWrap).toBe(false);
      expect(updatePreferences).toHaveBeenCalledWith({ codeWrap: false });

      useUiStore.getState().toggleCodeWrap();
      expect(useUiStore.getState().codeWrap).toBe(true);
      expect(updatePreferences).toHaveBeenCalledWith({ codeWrap: true });

      useUiStore.getState().setWebPreviewEnabled(false);
      expect(useUiStore.getState().webPreviewEnabled).toBe(false);
      expect(useUiStore.getState().webLinkPreviewEnabled).toBe(false);
      expect(updatePreferences).toHaveBeenCalledWith({
        webPreviewEnabled: false,
        webLinkPreviewEnabled: false,
      });

      await useUiStore.getState().hydrateFromPreferences();
      expect(useUiStore.getState().codeWrap).toBe(false);
      expect(useUiStore.getState().webPreviewEnabled).toBe(false);
      expect(useUiStore.getState().webLinkPreviewEnabled).toBe(false);

      useUiStore.getState().reset();
      expect(useUiStore.getState().codeWrap).toBe(true);
      expect(useUiStore.getState().webPreviewEnabled).toBe(true);

      const sanitized = sanitizePreferences(
        {
          codeWrap: false,
          webPreviewEnabled: false,
          webLinkPreviewEnabled: 'yes' as unknown as boolean,
        },
        {
          lastMode: null,
          lastWorkspaceRoot: '',
          sidebarWidth: 264,
          terminalHeight: 220,
          terminalOpen: false,
          clientId: 'c-1',
        },
      );
      expect(sanitized.codeWrap).toBe(false);
      expect(sanitized.webPreviewEnabled).toBe(false);
      expect(sanitized.webLinkPreviewEnabled).toBeUndefined();
    });
  });
});
