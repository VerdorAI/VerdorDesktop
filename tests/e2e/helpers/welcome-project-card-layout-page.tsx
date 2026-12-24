/**
 * `[E2E Helper]` 首页欢迎舞台「素笺双栏」工作区与项目选择卡真实几何布局回归夹具。
 *
 * @remarks
 * 在独立 Electron 渲染壳中挂载真实 `WelcomeProjectCard` 与完整 `globals.css`，
 * 通过真实浏览器布局引擎核验以下防回归不变量：
 * 1. 项目花名册与工作区列表在任意条目数量、悬停预览高亮、明暗双主题与宽窄容器下恒不出现横向溢出与横向滚动条；
 * 2. 4 行及以内（含「添加项目」共 <= 12 格）完整落入视口，不触发多余纵向滚动条、不裁切末行或首末列圆角；
 * 3. 超出 12 格时平稳启用纵向滚动，且末列条目与纵向滚动条保持清晰留白、绝不触发横向滚动条与白块交角；
 * 4. 在宽桌面视口被左右面板挤压变窄时，依据容器查询平滑折为上下结构与 2 列 / 1 列，超长名称优雅截断零溢出。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { domMax, LazyMotion } from 'motion/react';
import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { WelcomeProjectCard } from '@/features/project-library';
import { initRendererI18n, rendererI18n } from '@/i18n';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import '@/styles/globals.css';

// ==============================
// 独立挂载容器与帧同步原语
// ==============================

const stage = document.createElement('div');
stage.style.cssText =
  'min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--background);';
document.body.append(stage);

const wrapper = document.createElement('div');
wrapper.style.cssText = 'width:740px;max-width:100%;';
stage.append(wrapper);

interface FixtureProps {
  readonly defaultCollapsed?: boolean;
  readonly renderKey: number;
}

const FixtureRoot: React.FC<FixtureProps> = ({ defaultCollapsed, renderKey }) => (
  <I18nextProvider i18n={rendererI18n}>
    <LazyMotion features={domMax} strict>
      <WelcomeProjectCard key={renderKey} defaultCollapsed={defaultCollapsed} />
    </LazyMotion>
  </I18nextProvider>
);

const root = createRoot(wrapper);
let currentRenderKey = 1;

function mountCard(defaultCollapsed = false) {
  currentRenderKey += 1;
  root.render(<FixtureRoot renderKey={currentRenderKey} defaultCollapsed={defaultCollapsed} />);
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settleFrames(count = 4) {
  for (let i = 0; i < count; i += 1) {
    await nextFrame();
  }
}

function setTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

function makeRepo(id: string, displayName: string): RegisteredRepo__Output {
  return {
    repoId: id,
    displayName,
    originRootPath: `/Users/demo/Projects/${displayName}`,
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  };
}

function makePreset(id: string, name: string, repoIds: string[]): WorkspacePreset__Output {
  return {
    workspaceId: id,
    name,
    description: '',
    pinned: false,
    repoIds,
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  };
}

// ==============================
// 真实 DOM 几何与滚动条巡检器
// ==============================

interface ClippedItemReport {
  readonly label: string;
  readonly reason: string;
}

interface OverlapPairReport {
  readonly a: string;
  readonly b: string;
}

export interface LayoutSnapshot {
  readonly label: string;
  readonly cardWidth: number;
  readonly cardHorizontalOverflowPx: number;
  readonly rosterExists: boolean;
  readonly rosterHorizontalOverflowPx: number;
  readonly rosterVerticalOverflowPx: number;
  readonly rosterHorizontalScrollbarPx: number;
  readonly rosterVerticalScrollbarPx: number;
  readonly rosterColumnCount: number;
  readonly rosterItemCount: number;
  readonly rosterClippedItems: ClippedItemReport[];
  readonly rosterOverlappingPairs: OverlapPairReport[];
  readonly rosterMinRightClearancePx: number;
  readonly firstColDotAlignDeltaPx: number | null;
  readonly railToRosterRow1AlignDeltaPx: number | null;
  readonly railExists: boolean;
  readonly railStackedAbovePane: boolean;
  readonly railSideBySideWithPane: boolean;
  readonly wsListHorizontalOverflowPx: number;
  readonly wsListVerticalOverflowPx: number;
  readonly wsListHorizontalScrollbarPx: number;
  readonly wsListVerticalScrollbarPx: number;
  readonly wsMinItemHeightPx: number | null;
  readonly wsMinRightClearancePx: number | null;
  readonly rosterMinItemHeightPx: number | null;
}

function inspectLayout(label: string, options: { expectVerticalScroll: boolean }): LayoutSnapshot {
  const card = wrapper.querySelector<HTMLElement>('[data-slot="welcome-project-card"]');
  if (!card) {
    throw new Error(`[${label}] 未渲染 welcome-project-card`);
  }

  const cardRect = card.getBoundingClientRect();
  const cardHorizontalOverflowPx = Math.max(0, card.scrollWidth - card.clientWidth);

  const rail = card.querySelector<HTMLElement>('[data-slot="welcome-workspace-rail"]');
  const wsList = card.querySelector<HTMLElement>('[data-slot="welcome-workspace-list"]');
  const repoPane = card.querySelector<HTMLElement>('[data-slot="welcome-repo-pane"]');
  const roster = card.querySelector<HTMLElement>('[data-slot="welcome-repo-roster"]');

  let railStackedAbovePane = false;
  let railSideBySideWithPane = false;
  if (rail && repoPane) {
    const railRect = rail.getBoundingClientRect();
    const paneRect = repoPane.getBoundingClientRect();
    railStackedAbovePane = railRect.bottom <= paneRect.top + 1;
    railSideBySideWithPane = railRect.right <= paneRect.left + 1;
  }

  const wsListHorizontalOverflowPx = wsList ? Math.max(0, wsList.scrollWidth - wsList.clientWidth) : 0;
  const wsListVerticalOverflowPx = wsList ? Math.max(0, wsList.scrollHeight - wsList.clientHeight) : 0;
  const wsListHorizontalScrollbarPx = wsList ? Math.max(0, wsList.offsetHeight - wsList.clientHeight) : 0;
  const wsListVerticalScrollbarPx = wsList ? Math.max(0, wsList.offsetWidth - wsList.clientWidth) : 0;

  let wsMinItemHeightPx: number | null = null;
  let wsMinRightClearancePx: number | null = null;
  if (wsList) {
    const wsRect = wsList.getBoundingClientRect();
    const wsVisibleRight = wsRect.left + wsList.clientWidth;
    const wsItems = Array.from(wsList.querySelectorAll<HTMLElement>('[data-slot="welcome-workspace-item"]'));
    if (wsItems.length > 0) {
      wsMinItemHeightPx = Number(
        Math.min(...wsItems.map((el) => el.getBoundingClientRect().height)).toFixed(2),
      );
      wsMinRightClearancePx = Number(
        Math.min(...wsItems.map((el) => wsVisibleRight - el.getBoundingClientRect().right)).toFixed(2),
      );
    }
  }

  if (!roster) {
    return {
      label,
      cardWidth: Math.round(cardRect.width),
      cardHorizontalOverflowPx,
      rosterExists: false,
      rosterHorizontalOverflowPx: 0,
      rosterVerticalOverflowPx: 0,
      rosterHorizontalScrollbarPx: 0,
      rosterVerticalScrollbarPx: 0,
      rosterColumnCount: 0,
      rosterItemCount: 0,
      rosterClippedItems: [],
      rosterOverlappingPairs: [],
      rosterMinRightClearancePx: 0,
      firstColDotAlignDeltaPx: null,
      railToRosterRow1AlignDeltaPx: null,
      railExists: Boolean(rail),
      railStackedAbovePane,
      railSideBySideWithPane,
      wsListHorizontalOverflowPx,
      wsListVerticalOverflowPx,
      wsListHorizontalScrollbarPx,
      wsListVerticalScrollbarPx,
      wsMinItemHeightPx,
      wsMinRightClearancePx,
      rosterMinItemHeightPx: null,
    };
  }

  const rosterRect = roster.getBoundingClientRect();
  const rosterVisibleRight = rosterRect.left + roster.clientWidth;
  const rosterVisibleBottom = rosterRect.top + roster.clientHeight;
  const items = Array.from(
    roster.querySelectorAll<HTMLElement>(
      '[data-slot="welcome-repo-item"], [data-slot="welcome-add-repo-btn"]',
    ),
  );

  const distinctLefts = new Set<number>();
  const itemRects: Array<{ label: string; rect: DOMRect }> = [];
  const clippedItems: ClippedItemReport[] = [];
  let minRightClearancePx = Number.POSITIVE_INFINITY;
  let minRosterItemHeightPx = Number.POSITIVE_INFINITY;

  for (const el of items) {
    const rect = el.getBoundingClientRect();
    minRosterItemHeightPx = Math.min(minRosterItemHeightPx, rect.height);
    const itemLabel = (el.textContent ?? '').trim() || el.dataset.slot || 'item';
    distinctLefts.add(Math.round(rect.left / 4) * 4);
    itemRects.push({ label: itemLabel, rect });

    if (rect.left < rosterRect.left - 0.5) {
      clippedItems.push({
        label: itemLabel,
        reason: `left clipped (${rect.left.toFixed(1)} < ${rosterRect.left.toFixed(1)})`,
      });
    }
    if (rect.right > rosterVisibleRight + 0.5) {
      clippedItems.push({
        label: itemLabel,
        reason: `right clipped (${rect.right.toFixed(1)} > ${rosterVisibleRight.toFixed(1)})`,
      });
    }
    if (!options.expectVerticalScroll) {
      if (rect.top < rosterRect.top - 0.5) {
        clippedItems.push({
          label: itemLabel,
          reason: `top clipped (${rect.top.toFixed(1)} < ${rosterRect.top.toFixed(1)})`,
        });
      }
      if (rect.bottom > rosterVisibleBottom + 0.5) {
        clippedItems.push({
          label: itemLabel,
          reason: `bottom clipped (${rect.bottom.toFixed(1)} > ${rosterVisibleBottom.toFixed(1)})`,
        });
      }
    }
    minRightClearancePx = Math.min(minRightClearancePx, rosterVisibleRight - rect.right);
  }

  const overlappingPairs: OverlapPairReport[] = [];
  for (let i = 0; i < itemRects.length; i += 1) {
    for (let j = i + 1; j < itemRects.length; j += 1) {
      const a = itemRects[i]!;
      const b = itemRects[j]!;
      const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (overlapX > 0.5 && overlapY > 0.5) {
        overlappingPairs.push({ a: a.label, b: b.label });
      }
    }
  }

  // 光学左轴校验：第 1 列首项圆点左缘应与右栏「项目」标题左缘对齐
  let firstColDotAlignDeltaPx: number | null = null;
  const firstRepoItem = roster.querySelector<HTMLElement>('[data-slot="welcome-repo-item"]');
  const firstDot = firstRepoItem?.querySelector<HTMLElement>('span[aria-hidden="true"]');
  const projectHeading = repoPane?.querySelector<HTMLElement>('span');
  if (firstDot && projectHeading && projectHeading.textContent?.trim() === '项目') {
    firstColDotAlignDeltaPx = Number(
      Math.abs(firstDot.getBoundingClientRect().left - projectHeading.getBoundingClientRect().left).toFixed(2),
    );
  }

  // 左右首行水平基线校验：双栏并排时左栏第 1 个工作区与右栏第 1 行项目顶部对齐
  let railToRosterRow1AlignDeltaPx: number | null = null;
  const firstWsItem = rail?.querySelector<HTMLElement>('[data-slot="welcome-workspace-item"]');
  if (railSideBySideWithPane && firstWsItem && firstRepoItem) {
    railToRosterRow1AlignDeltaPx = Number(
      Math.abs(firstWsItem.getBoundingClientRect().top - firstRepoItem.getBoundingClientRect().top).toFixed(2),
    );
  }

  return {
    label,
    cardWidth: Math.round(cardRect.width),
    cardHorizontalOverflowPx,
    rosterExists: true,
    rosterHorizontalOverflowPx: Math.max(0, roster.scrollWidth - roster.clientWidth),
    rosterVerticalOverflowPx: Math.max(0, roster.scrollHeight - roster.clientHeight),
    rosterHorizontalScrollbarPx: Math.max(0, roster.offsetHeight - roster.clientHeight),
    rosterVerticalScrollbarPx: Math.max(0, roster.offsetWidth - roster.clientWidth),
    rosterColumnCount: distinctLefts.size,
    rosterItemCount: items.length,
    rosterClippedItems: clippedItems,
    rosterOverlappingPairs: overlappingPairs,
    rosterMinRightClearancePx: Number.isFinite(minRightClearancePx)
      ? Number(minRightClearancePx.toFixed(2))
      : 0,
    firstColDotAlignDeltaPx,
    railToRosterRow1AlignDeltaPx,
    railExists: Boolean(rail),
    railStackedAbovePane,
    railSideBySideWithPane,
    wsListHorizontalOverflowPx,
    wsListVerticalOverflowPx,
    wsListHorizontalScrollbarPx,
    wsListVerticalScrollbarPx,
    wsMinItemHeightPx,
    wsMinRightClearancePx,
    rosterMinItemHeightPx: Number.isFinite(minRosterItemHeightPx)
      ? Number(minRosterItemHeightPx.toFixed(2))
      : null,
  };
}

// ==============================
// 场景数据集与编排执行
// ==============================

const screenshotReproRepos: RegisteredRepo__Output[] = [
  makeRepo('r-colab', 'colab-control'),
  makeRepo('r-bamboo', 'bamboo-base'),
  makeRepo('r-kataribe', 'kataribe-action'),
  makeRepo('r-infra', 'Infra'),
  makeRepo('r-mobile', 'VerdorMobile'),
  makeRepo('r-plugins', 'VerdorPlugins'),
  makeRepo('r-cli', 'VerdorCLI'),
  makeRepo('r-daemon', 'VerdorDaemon'),
  makeRepo('r-desktop', 'VerdorDesktop'),
  makeRepo('r-doc', 'VerdorDocument'),
];

const screenshotReproPresets: WorkspacePreset__Output[] = [
  makePreset('ws-verdor', 'Verdor · 幽篁', [
    'r-mobile',
    'r-plugins',
    'r-cli',
    'r-daemon',
    'r-desktop',
    'r-doc',
  ]),
];

const manyRepos: RegisteredRepo__Output[] = [
  ...screenshotReproRepos,
  makeRepo('r-hub', 'VerdorHub'),
  makeRepo('r-index', 'VerdorIndex'),
  makeRepo('r-sdk', 'verdor-plugin-sdk-typescript'),
  makeRepo('r-proto', 'verdor-core-protocol-definitions'),
  makeRepo('r-bench', 'verdor-benchmark-suite'),
  makeRepo('r-long', 'super-long-repository-name-for-ellipsis-overflow-verification'),
];

const manyPresets: WorkspacePreset__Output[] = [
  ...screenshotReproPresets,
  makePreset('ws-desktop', '桌面联调', ['r-desktop', 'r-daemon', 'r-doc']),
  makePreset('ws-mobile', '移动三端', ['r-mobile', 'r-daemon', 'r-doc']),
  makePreset('ws-cli', '终端工具链', ['r-cli', 'r-daemon']),
  makePreset('ws-plugin', '插件生态', ['r-plugins', 'r-sdk', 'r-daemon']),
  makePreset('ws-long', '超长虚拟工作区名称省略防溢出验收', ['r-infra', 'r-long']),
];

async function prepareScenario(params: {
  theme: 'dark' | 'light';
  widthPx: number;
  repos: RegisteredRepo__Output[];
  presets: WorkspacePreset__Output[];
  draftRepoIds: string[];
  presetsUnsupported?: boolean;
  collapsed?: boolean;
  hoverFirstWorkspace?: boolean;
}) {
  setTheme(params.theme);
  wrapper.style.width = `${params.widthPx}px`;
  useConnectionStore.setState({
    activeNodeId: 'local',
    connection: { ...useConnectionStore.getState().connection, status: 'disconnected' },
  });
  useProjectStore.setState({
    registeredRepos: params.repos,
    workspacePresets: params.presets,
    draftRepoIds: params.draftRepoIds,
    presetsUnsupported: params.presetsUnsupported ?? false,
    loadingRepos: false,
  });
  mountCard(params.collapsed ?? false);
  await settleFrames(5);

  if (params.hoverFirstWorkspace) {
    const wsBtn = wrapper.querySelector<HTMLElement>('[data-slot="welcome-workspace-item"]');
    wsBtn?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    wsBtn?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    await settleFrames(3);
  }
}

async function runAllLayoutScenarios() {
  // 场景 1：1:1 复现用户截图（10 个项目 + 添加项目 = 11 格 = 4 行，悬停工作区触发青金石预览态，暗/亮双主题）
  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
    hoverFirstWorkspace: true,
  });
  const s1Dark = inspectLayout('s1-repro-11items-dark', { expectVerticalScroll: false });

  await prepareScenario({
    theme: 'light',
    widthPx: 740,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
    hoverFirstWorkspace: true,
  });
  const s1Light = inspectLayout('s1-repro-11items-light', { expectVerticalScroll: false });

  // 场景 2：超量滚动压测（16 个项目 + 添加项目 = 17 格 = 6 行，且左侧 6 个工作区触发左栏纵滚）
  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: manyPresets[0]!.repoIds,
    hoverFirstWorkspace: true,
  });
  const s2OverflowScroll = inspectLayout('s2-overflow-17items-6ws-dark', {
    expectVerticalScroll: true,
  });

  // 场景 3：宽桌面视口下被侧栏/右侧栏挤压的窄容器查询适配（520px / 420px / 300px）
  await prepareScenario({
    theme: 'dark',
    widthPx: 520,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
  });
  const s3Narrow520 = inspectLayout('s3-narrow-520px', { expectVerticalScroll: false });

  await prepareScenario({
    theme: 'dark',
    widthPx: 420,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: manyPresets[0]!.repoIds,
  });
  const s3Narrow420 = inspectLayout('s3-narrow-420px', { expectVerticalScroll: true });

  await prepareScenario({
    theme: 'dark',
    widthPx: 300,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: manyPresets[0]!.repoIds,
  });
  const s3Narrow300 = inspectLayout('s3-narrow-300px', { expectVerticalScroll: true });

  // 场景 4：宽屏走廊（1080px）、无工作区预设态与单行折叠态
  await prepareScenario({
    theme: 'light',
    widthPx: 1080,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
  });
  const s4Wide1080 = inspectLayout('s4-wide-1080px', { expectVerticalScroll: false });

  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: screenshotReproRepos,
    presets: [],
    draftRepoIds: ['r-desktop', 'r-daemon'],
    presetsUnsupported: true,
  });
  const s4NoPresets = inspectLayout('s4-no-presets-740px', { expectVerticalScroll: false });

  await prepareScenario({
    theme: 'dark',
    widthPx: 420,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: manyPresets[0]!.repoIds,
    collapsed: true,
  });
  const s4CollapsedNarrow = inspectLayout('s4-collapsed-420px', { expectVerticalScroll: false });

  // 场景 5：虚拟工作区原生多选点击交互（不按修饰键连续点选多个工作区并反选其一）
  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: [],
  });
  const clickWorkspace = async (workspaceId: string) => {
    const btn = wrapper.querySelector<HTMLButtonElement>(
      `[data-slot="welcome-workspace-item"][data-workspace-id="${workspaceId}"]`,
    );
    if (!btn) throw new Error(`未找到工作区按钮: ${workspaceId}`);
    btn.click();
    await settleFrames(3);
  };
  const readIncludedWorkspaceIds = () =>
    Array.from(
      wrapper.querySelectorAll<HTMLElement>(
        '[data-slot="welcome-workspace-item"][data-state="included"]',
      ),
    ).map((el) => el.dataset.workspaceId ?? '');

  await clickWorkspace('ws-desktop');
  const afterDesktop = {
    draftRepoIds: [...useProjectStore.getState().draftRepoIds],
    includedWorkspaceIds: readIncludedWorkspaceIds(),
  };

  await clickWorkspace('ws-mobile');
  const afterDesktopAndMobile = {
    draftRepoIds: [...useProjectStore.getState().draftRepoIds],
    includedWorkspaceIds: readIncludedWorkspaceIds(),
  };

  await clickWorkspace('ws-plugin');
  const afterThreeWorkspaces = {
    draftRepoIds: [...useProjectStore.getState().draftRepoIds],
    includedWorkspaceIds: readIncludedWorkspaceIds(),
  };

  // 反选「移动三端」仅移除独占的 r-mobile，保留「桌面联调」与「插件生态」
  await clickWorkspace('ws-mobile');
  const afterUncheckMobile = {
    draftRepoIds: [...useProjectStore.getState().draftRepoIds],
    includedWorkspaceIds: readIncludedWorkspaceIds(),
  };
  const s5MultiSelectLayout = inspectLayout('s5-multi-select-dark', { expectVerticalScroll: true });

  // 场景 6：展开 ↔ 折叠丝绒高度过渡采样、零过冲、落稳释放 height: auto 与连击中途打断复原
  useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
    collapsed: false,
  });

  const sampleUntilSettled = async (maxDurationMs: number): Promise<number[]> => {
    const body = wrapper.querySelector<HTMLElement>('[data-slot="welcome-card-motion-body"]');
    if (!body) throw new Error('未找到 welcome-card-motion-body');
    const samples: number[] = [];
    const start = performance.now();
    let seenInline = false;
    while (performance.now() - start < maxDurationMs) {
      samples.push(Number(body.getBoundingClientRect().height.toFixed(2)));
      if (body.style.height !== '') {
        seenInline = true;
      } else if (seenInline) {
        break;
      }
      await nextFrame();
    }
    samples.push(Number(body.getBoundingClientRect().height.toFixed(2)));
    return samples;
  };

  const getBodyEl = () => {
    const body = wrapper.querySelector<HTMLElement>('[data-slot="welcome-card-motion-body"]');
    if (!body) throw new Error('未找到 welcome-card-motion-body');
    return body;
  };
  const clickCollapseToggle = () => {
    const btn = wrapper.querySelector<HTMLButtonElement>(
      '[data-slot="welcome-project-collapse-toggle"]',
    );
    if (!btn) throw new Error('未找到折叠切换按钮');
    btn.click();
  };

  const expandedHeightBefore = Number(getBodyEl().getBoundingClientRect().height.toFixed(2));
  clickCollapseToggle();
  const collapseSamples = await sampleUntilSettled(900);
  const collapsedHeightSettled = Number(getBodyEl().getBoundingClientRect().height.toFixed(2));
  const collapsedInlineHeightAfterSettle = getBodyEl().style.height;

  clickCollapseToggle();
  const expandSamples = await sampleUntilSettled(900);
  const expandedHeightSettled = Number(getBodyEl().getBoundingClientRect().height.toFixed(2));
  const expandedInlineHeightAfterSettle = getBodyEl().style.height;

  // 连击打断：开始收起 70ms 后立刻点击重新展开，最终须平滑复原并释放内联 height
  clickCollapseToggle();
  await sampleUntilSettled(70);
  clickCollapseToggle();
  await sampleUntilSettled(900);
  const afterRapidToggleHeight = Number(getBodyEl().getBoundingClientRect().height.toFixed(2));
  const afterRapidToggleInlineHeight = getBodyEl().style.height;
  const afterRapidToggleCollapsedAttr =
    wrapper.querySelector<HTMLElement>('[data-slot="welcome-project-card"]')?.dataset.collapsed ?? '';

  // 零动效降级档（resolvedMotionMode: 'off'）：瞬时切换且不残留内联 height
  useUiStore.setState({ resolvedMotionMode: 'off' });
  await settleFrames(2);
  clickCollapseToggle();
  await settleFrames(2);
  const offModeInlineHeight = getBodyEl().style.height;
  const offModeCollapsedHeight = Number(getBodyEl().getBoundingClientRect().height.toFixed(2));
  useUiStore.setState({ resolvedMotionMode: 'full' });

  // 场景 7：折叠单行书签条在「未选中」与「已选中」两态下整卡等高且全行元素垂直中线严格对齐
  const inspectCollapsedAlignment = () => {
    const card = wrapper.querySelector<HTMLElement>('[data-slot="welcome-project-card"]');
    const kicker = wrapper.querySelector<HTMLElement>('[data-slot="welcome-collapsed-kicker"]');
    const toggleBtn = wrapper.querySelector<HTMLElement>('[data-slot="welcome-project-collapse-toggle"]');
    const wsLabels = Array.from(
      wrapper.querySelectorAll<HTMLElement>('[data-slot="welcome-collapsed-ws-label"]'),
    );
    if (!card || !kicker || !toggleBtn || wsLabels.length === 0) {
      throw new Error('折叠态对齐巡检缺少关键节点');
    }
    const centerY = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const refCenterY = centerY(toggleBtn);
    const kickerDeltaPx = Number(Math.abs(centerY(kicker) - refCenterY).toFixed(2));
    const maxWsLabelDeltaPx = Number(
      Math.max(...wsLabels.map((el) => Math.abs(centerY(el) - refCenterY))).toFixed(2),
    );
    return {
      cardHeightPx: Number(card.getBoundingClientRect().height.toFixed(2)),
      cardBorderRadiusPx: Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0,
      kickerDeltaPx,
      maxWsLabelDeltaPx,
    };
  };

  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: [],
    collapsed: true,
  });
  const collapsedEmptyAlign = inspectCollapsedAlignment();

  await prepareScenario({
    theme: 'dark',
    widthPx: 740,
    repos: manyRepos,
    presets: manyPresets,
    draftRepoIds: manyPresets[0]!.repoIds,
    collapsed: true,
  });
  const collapsedSelectedAlign = inspectCollapsedAlignment();

  return {
    s1Dark,
    s1Light,
    s2OverflowScroll,
    s3Narrow520,
    s3Narrow420,
    s3Narrow300,
    s4Wide1080,
    s4NoPresets,
    s4CollapsedNarrow,
    s5MultiSelectLayout,
    multiSelectTrace: {
      afterDesktop,
      afterDesktopAndMobile,
      afterThreeWorkspaces,
      afterUncheckMobile,
    },
    collapseMotionTrace: {
      expandedHeightBefore,
      collapsedHeightSettled,
      collapsedInlineHeightAfterSettle,
      collapseSamples,
      expandedHeightSettled,
      expandedInlineHeightAfterSettle,
      expandSamples,
      afterRapidToggleHeight,
      afterRapidToggleInlineHeight,
      afterRapidToggleCollapsedAttr,
      offModeInlineHeight,
      offModeCollapsedHeight,
    },
    collapsedAlignment: {
      empty: collapsedEmptyAlign,
      selected: collapsedSelectedAlign,
    },
  };
}

async function renderVisualPreset(
  preset: 'repro-dark' | 'repro-light' | 'scroll-dark' | 'narrow-dark' | 'collapsed-empty-dark',
) {
  if (preset === 'collapsed-empty-dark') {
    await prepareScenario({
      theme: 'dark',
      widthPx: 740,
      repos: manyRepos,
      presets: manyPresets,
      draftRepoIds: [],
      collapsed: true,
    });
    return;
  }
  if (preset === 'repro-dark' || preset === 'repro-light') {
    await prepareScenario({
      theme: preset === 'repro-dark' ? 'dark' : 'light',
      widthPx: 740,
      repos: screenshotReproRepos,
      presets: screenshotReproPresets,
      draftRepoIds: screenshotReproPresets[0]!.repoIds,
      hoverFirstWorkspace: true,
    });
    return;
  }
  if (preset === 'scroll-dark') {
    await prepareScenario({
      theme: 'dark',
      widthPx: 740,
      repos: manyRepos,
      presets: manyPresets,
      draftRepoIds: manyPresets[0]!.repoIds,
      hoverFirstWorkspace: true,
    });
    return;
  }
  await prepareScenario({
    theme: 'dark',
    widthPx: 420,
    repos: screenshotReproRepos,
    presets: screenshotReproPresets,
    draftRepoIds: screenshotReproPresets[0]!.repoIds,
    hoverFirstWorkspace: true,
  });
}

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  Object.assign(window, {
    welcomeCardLayoutTest: {
      runAllLayoutScenarios,
      renderVisualPreset,
    },
  });
});

export type WelcomeCardLayoutReport = Awaited<ReturnType<typeof runAllLayoutScenarios>>;
