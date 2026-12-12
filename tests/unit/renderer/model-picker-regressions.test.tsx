import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import { ProviderBrandBadge } from '@/features/composer/ProviderSelectorPopover';
import {
  buildProviderCatalog,
  extractDraftCreateOptions,
  rememberModelSelection,
  restoreDraftModel,
  saveCachedProviderConfigOptions,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';

const provider = { ...buildProviderCatalog([])[0]!, providerId: 'codex', displayName: 'Codex' };
const model: SessionConfigOption = {
  id: 'model', name: 'Model', category: 'model', kind: 'select', currentValue: 'x::M1',
  choices: ['M1', 'M2'].map((label) => ({ label, value: `x::${label}`, providerId: 'x' })),
};
const effort: SessionConfigOption = {
  id: 'effort', name: 'Effort', category: 'thought_level', kind: 'select', currentValue: 'medium',
  choices: ['Low', 'Medium', 'High', 'XHigh', 'Max', 'Ultra', 'Persistent'].map((label) => ({
    label, value: label.toLowerCase(),
  })),
};

afterEach(() => vi.unstubAllGlobals());

it('0051: uses the monochrome Pi asset only in the picker and keeps Bamboo native', () => {
  const badge = (id: string) => renderToStaticMarkup(<ProviderBrandBadge providerId={id} displayName={id} />);
  expect(decodeURIComponent(badge('pi'))).toMatch(/pi\.svg|<title>Pi<\/title>/);
  expect(badge('pi')).toContain('bg-current');
  expect(badge('bamboo')).toContain('data-render-mode="native"');
});

// Node SSR 不挂载 Portal，直接检查弹层元素及其交互回调。
function visit(node: React.ReactNode, inspect: (props: Record<string, any>) => void) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Record<string, any>>(child)) return;
    inspect(child.props);
    visit(child.props.children, inspect);
  });
}

it('0052/0053: separates the read-only preview from the current model and effort', () => {
  const onChangeOption = vi.fn();
  const pi = { ...provider, providerId: 'pi', displayName: 'Pi', configOptions: [{
    ...model, currentValue: 'P1', choices: [{ label: 'P1', value: 'P1' }, { label: 'P2', value: 'P2' }],
  }] };
  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat', provider, providers: [provider, pi], configOptions: [model, effort],
      defaultOpen: true, onChangeOption,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'];
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });
    const rows = slots.get('model-choice-row')!;
    const buttons = slots.get('effort-choice-btn') ?? [];
    const rail = slots.get('provider-option')!;
    if (step === 0 || step === 2) {
      expect(rows.map((row) => row['data-selected'])).toEqual(['true', 'false']);
      expect(buttons).toHaveLength(7);
      expect(buttons[1]!.className).toContain('bg-primary');
      expect(buttons[6]!.children).toBe('Persistent');
      expect(buttons[6]!.className).not.toMatch(/truncate|flex-1/);
      if (step === 0) rail.find((p) => p['data-provider-id'] === 'pi')!.onClick();
    } else {
      expect(slots.has('provider-readonly-card')).toBe(true);
      expect(buttons).toHaveLength(0);
      expect(rows.every((row) => row.disabled && row['data-selected'] === 'false')).toBe(true);
      const ids: string[] = [];
      visit(rows[1]!.children, (props) => { if (props.modelId) ids.push(props.modelId); });
      expect(ids).toEqual(['P2']);
      rows[1]!.onClick();
      rail.find((p) => p['data-provider-id'] === 'codex')!.onClick();
    }
    step++;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  expect(step).toBe(3);
  expect(onChangeOption).not.toHaveBeenCalled();
});

it('0057: restores the last explicit choice for the next draft and its create payload only if available', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key), setItem: data.set.bind(data) });
  const select = (value: string) => rememberModelSelection({
    providerId: 'codex', category: 'model', optionId: 'model', value,
  });
  select('x::M2');
  saveCachedProviderConfigOptions('codex', [model]);
  const draft = restoreDraftModel('codex', [model]);
  expect(extractDraftCreateOptions(draft)).toMatchObject({ modelProvider: 'x', modelId: 'M2' });
  expect(model.currentValue).toBe('x::M1');
  expect(restoreDraftModel('pi', [model])[0]).toBe(model);
  const removed = { ...model, choices: model.choices!.slice(0, 1) };
  expect(restoreDraftModel('codex', [removed])[0]).toBe(removed);
  select('x::M1');
  expect(restoreDraftModel('codex', draft)[0]!.currentValue).toBe('x::M1');
});
