import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { WorkspacePresetsCard } from '@/features/settings/components/WorkspacePresetsCard';
import { searchSettingsItems } from '@/features/settings/searchIndex';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: (...args: Parameters<typeof actual.useState>) => bridge.current!.useState(...args),
    useMemo: (...args: Parameters<typeof actual.useMemo>) => bridge.current!.useMemo(...args),
    useEffect: (...args: Parameters<typeof actual.useEffect>) => bridge.current!.useEffect(...args),
    useRef: (...args: Parameters<typeof actual.useRef>) => bridge.current!.useRef(...args),
  };
});
vi.mock('@/stores/project.store', () => ({
  useProjectStore: (selector: (state: typeof store) => unknown) => selector(store),
}));

const preset = { workspaceId: 'w', revision: '9007199254740993', name: '联调', repoIds: ['a'] };
const store = {
  registeredRepos: [
    { repoId: 'a', displayName: 'app', originRootPath: '/one/src/app', tags: ['桌面'] },
    { repoId: 'b', displayName: 'app', originRootPath: '/two/src/app', tags: ['移动'] },
  ],
  workspacePresets: [preset],
  loadingPresets: false,
  loadingRepos: false,
  presetError: null as string | null,
  presetsUnsupported: false,
  loadRegisteredRepos: vi.fn(),
  loadWorkspacePresets: vi.fn(),
  saveWorkspacePreset: vi.fn(),
  deleteWorkspacePreset: vi.fn(),
};

function mount() {
  const view = mountHookHarness(bridge, WorkspacePresetsCard, { focused: true, onAddFolder: vi.fn() });
  function find(key: string, value: string) {
    return findElement(view.rerender(), (el) => el.props?.[key] === value)?.props;
  }
  function button(label: string) {
    return find('children', label) ?? findElement(view.getTree(), (el) =>
      Array.isArray(el.props?.children) && el.props.children.includes(label))?.props;
  }
  return {
    find, button,
    click: (label: string) => (button(label)!.onClick as () => void | Promise<void>)(),
    type: (label: string, value: string) => {
      const change = find('aria-label', label)!.onChange as (event: { target: { value: string } }) => void;
      change({ target: { value } });
    },
    toggle: (id: string) => (find('data-repo-id', id)!.onChange as () => void)(),
    unmount: view.unmount,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  store.workspacePresets = [preset];
  store.presetError = null;
  store.presetsUnsupported = false;
  store.deleteWorkspacePreset.mockResolvedValue(true);
});

describe('虚拟工作区设置', () => {
  it('设置搜索和卡片使用同一个定位锚点', () => {
    const id = 'settings-row-projects-workspaces';
    for (const query of ['工作区', '项目组合', '批量添加']) {
      expect(searchSettingsItems(query, {} as Parameters<typeof searchSettingsItems>[1]))
        .toContainEqual(expect.objectContaining({ sectionId: 'projects', rowId: id }));
    }
    expect(mount().find('rowId', id)?.focused).toBe(true);
  });

  it('同名项目按目录区分，标签和路径搜索不影响已选顺序', async () => {
    const ui = mount();
    ui.click('新建工作区');
    expect(ui.find('title', '/one/src/app')?.children).toBe('/one/src/app');
    expect(ui.find('title', '/two/src/app')?.children).toBe('/two/src/app');
    ui.type('搜索可选项目', '移动');
    expect(ui.find('data-repo-id', 'a')).toBeUndefined();
    ui.toggle('b');
    ui.type('搜索可选项目', '/one');
    expect(ui.find('data-repo-id', 'b')?.checked).toBe(true);
    ui.toggle('a');
    ui.type('搜索可选项目', '');
    for (const name of ['  ', '联调', '🌿'.repeat(65)]) {
      ui.type('工作区名称', name);
      expect(ui.button('保存')?.disabled).toBe(true);
    }
    ui.type('工作区名称', '  发布  ');
    await ui.click('保存');
    expect(store.saveWorkspacePreset).toHaveBeenCalledWith({ workspaceId: '', expectedRevision: '0', name: '发布', repoIds: ['b', 'a'] });
    expect(store.loadWorkspacePresets).toHaveBeenCalledTimes(1);
  });

  it('工作区列表可以按成员路径搜索，取消编辑不影响原清单', () => {
    const ui = mount();
    ui.type('搜索工作区或项目', '/two');
    expect(ui.button('编辑')).toBeUndefined();
    ui.type('搜索工作区或项目', '/one');
    ui.click('编辑');
    ui.toggle('b');
    ui.type('工作区名称', '草稿');
    ui.click('取消');
    ui.click('编辑');
    expect(ui.find('aria-label', '工作区名称')?.value).toBe('联调');
    expect(ui.find('data-repo-id', 'b')?.checked).toBe(false);
    expect(store.saveWorkspacePreset).not.toHaveBeenCalled();
  });

  it('失效成员必须先移除，保存保留身份和十进制版本', async () => {
    store.workspacePresets = [{ ...preset, repoIds: ['gone', 'a'] }];
    const ui = mount();
    ui.click('修复');
    expect(ui.button('保存')?.disabled).toBe(true);
    ui.toggle('gone');
    ui.type('工作区名称', '修复后');
    await ui.click('保存');
    expect(store.saveWorkspacePreset).toHaveBeenCalledWith({ workspaceId: 'w', expectedRevision: preset.revision, name: '修复后', repoIds: ['a'] });
  });

  it('冲突刷新后保留草稿，不自动采用他人的修改', async () => {
    const ui = mount();
    ui.click('编辑');
    ui.type('工作区名称', '我的修改');
    store.saveWorkspacePreset.mockRejectedValueOnce(new Error('ABORTED'));
    store.loadWorkspacePresets.mockImplementationOnce(() => {
      store.workspacePresets = [{ ...preset, revision: '9007199254740994', name: '最新名称' }];
    });
    await ui.click('保存');
    expect(ui.find('aria-label', '工作区名称')?.value).toBe('我的修改');
    expect(ui.button('保存')?.disabled).toBe(true);
    ui.click('载入最新内容');
    expect(ui.find('aria-label', '工作区名称')?.value).toBe('最新名称');
    expect(store.saveWorkspacePreset).toHaveBeenCalledTimes(1);
  });

  it('仅在明确确认后删除', async () => {
    const ui = mount();
    ui.click('删除');
    ui.click('取消');
    expect(store.deleteWorkspacePreset).not.toHaveBeenCalled();
    ui.click('删除');
    await ui.click('确认删除');
    expect(store.deleteWorkspacePreset).toHaveBeenCalledWith({ workspaceId: 'w', expectedRevision: preset.revision });
  });

  it('离线支持重试，旧设备不开放新建', () => {
    store.presetError = 'offline';
    const ui = mount();
    ui.click('重试');
    expect(store.loadWorkspacePresets).toHaveBeenCalledTimes(2);
    store.presetsUnsupported = true;
    expect(ui.button('新建工作区')).toBeUndefined();
    expect(ui.button('重试')).toBeUndefined();
  });
});
