import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { LazyMotion, domAnimation } from 'motion/react';
import '@/styles/globals.css';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import type { NamedProviderEntry, SessionConfigOption } from '@/features/composer/providerCatalog';
import { useUsageStore } from '@/stores/usage.store';

export interface ModelPickerLayoutSnapshot {
  readonly popupW: number;
  readonly popupH: number;
  readonly scrollOverflowX: number;
  readonly railW: number;
  readonly rowCount: number;
  readonly hasMoreBtn: boolean;
  readonly hasEffortTrigger: boolean;
  readonly effortChoiceCount: number;
  readonly hasFooterBar: boolean;
}

declare global {
  interface Window {
    modelPickerLayoutTest?: {
      setTheme: (theme: 'dark' | 'light') => Promise<ModelPickerLayoutSnapshot>;
      expandAll: () => Promise<ModelPickerLayoutSnapshot>;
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
  const rows = document.querySelectorAll('[data-slot="model-choice-row"]');
  const effortChoices = document.querySelectorAll('[data-slot="effort-choice-btn"]');
  const rect = popup?.getBoundingClientRect();
  return {
    popupW: Math.round(rect?.width ?? 0),
    popupH: Math.round(rect?.height ?? 0),
    scrollOverflowX: popup ? Math.max(0, Math.round(popup.scrollWidth - popup.clientWidth)) : -1,
    railW: Math.round(rail?.getBoundingClientRect().width ?? 0),
    rowCount: rows.length,
    hasMoreBtn: Boolean(document.querySelector('[data-slot="model-config-more-models-btn"]')),
    hasEffortTrigger: Boolean(document.querySelector('[data-slot="effort-cycle-trigger"]')),
    effortChoiceCount: effortChoices.length,
    hasFooterBar: Boolean(document.querySelector('[data-slot="model-config-footer-bar"]')),
  };
}

function waitFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
  });
}

function Harness() {
  const [options, setOptions] = React.useState(INITIAL_OPTIONS);

  return (
    <LazyMotion features={domAnimation} strict>
      <div className="flex h-screen w-screen items-end justify-end bg-background p-6 pb-8">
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
createRoot(mount).render(<Harness />);

window.modelPickerLayoutTest = {
  setTheme: async (theme) => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.dataset.theme = theme;
    await waitFrames();
    return measureLayout();
  },
  expandAll: async () => {
    document.querySelector<HTMLButtonElement>('[data-slot="effort-cycle-trigger"]')?.click();
    document.querySelector<HTMLButtonElement>('[data-slot="model-config-more-models-btn"]')?.click();
    await waitFrames();
    return measureLayout();
  },
  measure: measureLayout,
};
