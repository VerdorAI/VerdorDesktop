import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { LazyMotion, domAnimation } from 'motion/react';
import '@/styles/globals.css';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import type { NamedProviderEntry, SessionConfigOption } from '@/features/composer/providerCatalog';
import { initRendererI18n, rendererI18n } from '@/i18n';
import { useUsageStore } from '@/stores/usage.store';

export interface ModelPickerLayoutSnapshot {
  readonly popupW: number;
  readonly popupH: number;
  readonly scrollOverflowX: number;
  readonly railW: number;
  readonly rowCount: number;
  readonly hasMoreBtn: boolean;
  readonly submenuOpen: boolean;
  readonly submenuRowCount: number;
  readonly submenuOverflowX: number;
  readonly submenuRightOfPopup: boolean;
  readonly hasEffortTrigger: boolean;
  readonly effortChoiceCount: number;
  readonly effortPanelWidth: number;
  readonly effortContainerContentWidth: number;
  readonly effortBtnMinHeight: number;
  readonly effortBtnTotalWidth: number;
  readonly hasFooterBar: boolean;
  readonly currentModelLabel: string;
}

declare global {
  interface Window {
    modelPickerLayoutTest?: {
      setTheme: (theme: 'dark' | 'light') => Promise<ModelPickerLayoutSnapshot>;
      openMoreSubmenu: () => Promise<ModelPickerLayoutSnapshot>;
      selectSubmenuModel: (index: number) => Promise<ModelPickerLayoutSnapshot>;
      switchProvider: (providerId: string) => Promise<ModelPickerLayoutSnapshot>;
      measure: () => ModelPickerLayoutSnapshot;
    };
  }
}

function makeProvider(
  overrides: Partial<NamedProviderEntry> &
    Pick<NamedProviderEntry, 'providerId' | 'displayName' | 'harnessKind'>,
): NamedProviderEntry {
  return {
    transportLabel: 'acp',
    available: true,
    authStatus: 'ready',
    usesCoreModelCatalog: false,
    summary: overrides.displayName,
    capabilities: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsCheckpointUndo: true,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsModelCatalog: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
    },
    configOptions: [],
    ...overrides,
  };
}

const PROVIDERS: NamedProviderEntry[] = [
  makeProvider({
    providerId: 'bamboo',
    displayName: 'Bamboo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    usesCoreModelCatalog: true,
  }),
  makeProvider({
    providerId: 'claude-code',
    displayName: 'Claude Code',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
  }),
  makeProvider({
    providerId: 'pi',
    displayName: 'Pi',
    harnessKind: 'HARNESS_KIND_PI',
  }),
  makeProvider({
    providerId: 'antigravity',
    displayName: 'Google Antigravity',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
  }),
];

const INITIAL_OPTIONS: SessionConfigOption[] = [
  {
    id: 'model',
    name: '模型',
    category: 'model',
    kind: 'select',
    currentValue: 'gemini-4-neon',
    choices: [
      {
        value: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'gemini-4-carbon',
        label: 'Gemini 4 Carbon',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: false,
      },
      {
        value: 'gemini-4-helium',
        label: 'Gemini 4 Helium',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'claude-sonnet-4-6',
        label: 'Claude Sonnet 4.6',
        providerId: 'anthropic',
        contextWindow: 1_000_000,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'claude-opus-4-6',
        label: 'Claude Opus 4.6',
        providerId: 'anthropic',
        contextWindow: 1_000_000,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'gemini-3.1-pro-preview',
        label: 'Gemini 3.1 Pro Preview',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
      {
        value: 'gemini-3-flash-preview',
        label: 'Gemini 3 Flash Preview',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text'],
        attachment: false,
      },
      {
        value: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        providerId: 'google',
        contextWindow: 524_288,
        reasoning: true,
        inputModalities: ['text', 'image'],
        attachment: true,
      },
    ],
  },
  {
    id: 'thought_level',
    name: '思考深度',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
    ],
  },
];

useUsageStore.setState({
  snapshotsByProvider: {
    antigravity: {
      providerId: 'antigravity',
      accountId: 'default',
      accountLabel: 'xiaolfengcn@gmail.com',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      displayName: 'Google Antigravity',
      iconKey: 'antigravity',
      authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
      supportKind: 'live_plan',
      fetchStatus: 'ok',
      planLabel: 'AI Ultra',
      maskedAccount: 'xiaolfengcn@gmail.com',
      windows: [],
      extraUsage: null,
      dataSource: 'native',
      fetchedAtUnixMs: Date.now(),
      cooldownUntilUnixMs: 0,
      statusMessage: '',
      diagnosticCode: '',
      rangeLocalUsage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        thoughtTokens: 0,
        costUsd: 0,
      },
      rangeTurnCount: 0,
      rangeSessionCount: 0,
      windowsComplete: true,
    },
  },
});

function measureLayout(): ModelPickerLayoutSnapshot {
  const popup = document.querySelector<HTMLElement>('[data-slot="model-config-popover"]');
  const rail = document.querySelector<HTMLElement>('[data-slot="unified-provider-section"]');
  const rows = popup?.querySelectorAll('[data-slot="model-choice-row"]') ?? [];
  const submenu = document.querySelector<HTMLElement>('[data-slot="model-config-more-submenu"]');
  const submenuRows = submenu?.querySelectorAll('[data-slot="model-choice-row"]') ?? [];
  const effortPanel = popup?.querySelector<HTMLElement>('[data-slot="effort-choices-panel"]');
  const effortSection = popup?.querySelector<HTMLElement>(
    '[data-slot="model-config-section-effort-speed"]',
  );
  const effortChoices = Array.from(
    popup?.querySelectorAll<HTMLElement>('[data-slot="effort-choice-btn"]') ?? [],
  );
  const popupRect = popup?.getBoundingClientRect();
  const submenuRect = submenu?.getBoundingClientRect();
  const effortSectionStyle = effortSection ? getComputedStyle(effortSection) : null;
  const effortContainerContentWidth = effortSection
    ? Math.round(
        effortSection.getBoundingClientRect().width -
          parseFloat(effortSectionStyle?.paddingLeft || '0') -
          parseFloat(effortSectionStyle?.paddingRight || '0'),
      )
    : 0;
  const effortBtnHeights = effortChoices.map((el) => Math.round(el.getBoundingClientRect().height));
  const effortBtnTotalWidth = Math.round(
    effortChoices.reduce((sum, el) => sum + el.getBoundingClientRect().width, 0),
  );
  const selectedModel = popup?.querySelector<HTMLElement>(
    '[data-slot="model-choice-row"][data-selected="true"]',
  );
  return {
    popupW: Math.round(popupRect?.width ?? 0),
    popupH: Math.round(popupRect?.height ?? 0),
    scrollOverflowX: popup ? Math.max(0, Math.round(popup.scrollWidth - popup.clientWidth)) : -1,
    railW: Math.round(rail?.getBoundingClientRect().width ?? 0),
    rowCount: rows.length,
    hasMoreBtn: Boolean(popup?.querySelector('[data-slot="model-config-more-models-btn"]')),
    submenuOpen: Boolean(submenu),
    submenuRowCount: submenuRows.length,
    submenuOverflowX: submenu
      ? Math.max(0, Math.round(submenu.scrollWidth - submenu.clientWidth))
      : 0,
    submenuRightOfPopup: Boolean(
      popupRect && submenuRect && submenuRect.left >= popupRect.right - 2,
    ),
    hasEffortTrigger: Boolean(popup?.querySelector('[data-slot="effort-cycle-trigger"]')),
    effortChoiceCount: effortChoices.length,
    effortPanelWidth: Math.round(effortPanel?.getBoundingClientRect().width ?? 0),
    effortContainerContentWidth,
    effortBtnMinHeight: effortBtnHeights.length > 0 ? Math.min(...effortBtnHeights) : 0,
    effortBtnTotalWidth,
    hasFooterBar: Boolean(popup?.querySelector('[data-slot="model-config-footer-bar"]')),
    currentModelLabel: (selectedModel?.textContent ?? '').trim(),
  };
}

function waitFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 90)));
  });
}

function Harness() {
  const [options, setOptions] = React.useState(INITIAL_OPTIONS);

  return (
    <LazyMotion features={domAnimation} strict>
      <div className="flex h-screen w-screen items-end justify-start bg-background p-6 pb-8 pl-28">
        <ModelConfigPopover
          mode="chat"
          sessionId="sess-preview"
          provider={PROVIDERS[3]!}
          providers={PROVIDERS}
          configOptions={options}
          defaultOpen
          onOpenSettings={() => {}}
          onChangeOption={(patch) => {
            setOptions((prev) =>
              prev.map((opt) =>
                opt.id === patch.optionId && typeof patch.value === 'string'
                  ? { ...opt, currentValue: patch.value }
                  : opt,
              ),
            );
          }}
        />
      </div>
    </LazyMotion>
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

  window.modelPickerLayoutTest = {
    setTheme: async (theme) => {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      document.documentElement.dataset.theme = theme;
      await waitFrames();
      return measureLayout();
    },
    openMoreSubmenu: async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="model-config-more-models-btn"]')?.click();
      await waitFrames();
      return measureLayout();
    },
    selectSubmenuModel: async (index) => {
      const rows = document.querySelectorAll<HTMLButtonElement>(
        '[data-slot="model-config-more-submenu"] [data-slot="model-choice-row"]',
      );
      rows[index]?.click();
      await waitFrames();
      return measureLayout();
    },
    switchProvider: async (providerId) => {
      document
        .querySelector<HTMLButtonElement>(`[data-slot="provider-option"][data-provider-id="${providerId}"]`)
        ?.click();
      await waitFrames();
      return measureLayout();
    },
    measure: measureLayout,
  };
});
