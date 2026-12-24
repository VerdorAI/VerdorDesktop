/**
 * `[E2E Helper]` 工作区项目弹窗真实几何布局防溢出回归夹具。
 *
 * @remarks
 * 在独立 Electron 渲染壳中挂载真实 {@link ManageWorkspaceReposDialog} 与 {@link CreateWorkspaceDialog}
 * 以及完整 `globals.css`，复现超长项目简介（如 `bamboo-base` 100+ 字符中英混排描述）并展开原位添加表单场景，
 * 核验 `DialogContent` 的 `grid-cols-1 min-w-0` 约束与内部元素零横向破框溢出、零按钮飘出外框、零视口越界。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { domMax, LazyMotion } from 'motion/react';
import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import {
  CreateWorkspaceDialog,
  ManageWorkspaceReposDialog,
} from '@/features/projects/WorkspaceModals';
import { initRendererI18n, rendererI18n } from '@/i18n';
import '@/styles/globals.css';

// ==============================
// 独立挂载容器与测试数据
// ==============================

const stage = document.createElement('div');
stage.style.cssText =
  'min-height:100vh;width:100%;background:var(--background);color:var(--foreground);';
document.body.append(stage);

const root = createRoot(stage);

const SAMPLE_REPOS: RegisteredRepo__Output[] = [
  {
    repoId: 'repo-colab',
    displayName: 'colab-control',
    originRootPath: '/Users/demo/Projects/colab-control',
    description: '谷歌云 Colab 控制服务',
    tags: [],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-bamboo',
    displayName: 'bamboo-base',
    originRootPath: '/Users/demo/Projects/bamboo-base',
    description:
      'Bamboo Base Go 是面向 Web HTTP API 与 gRPC 服务的基础组件库，提供统一启动、生命周期编排、错误处理、日志、配置与上下文注入，并以14个独立模块涵盖应用内核、缓存、数据库、调度等能力。',
    tags: ['bamboo'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-kataribe',
    displayName: 'kataribe-action',
    originRootPath: '/Users/demo/Projects/kataribe-action',
    description: 'AI Release/Tag 生成 Github Action',
    tags: ['bamboo'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-infra',
    displayName: 'Infra',
    originRootPath: '/Users/demo/Projects/Infra',
    description: '筱锋的服务器基础配置中心',
    tags: ['infra'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-mobile',
    displayName: 'VerdorMobile',
    originRootPath: '/Users/demo/Projects/VerdorMobile',
    description: 'Verdor 手机端',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-doc',
    displayName: 'VerdorDocument',
    originRootPath: '/Users/demo/Projects/VerdorDocument',
    description: 'Verdor 中央核心文档',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-desktop',
    displayName: 'VerdorDesktop',
    originRootPath: '/Users/demo/Projects/VerdorDesktop',
    description: 'Verdor 桌面版',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-daemon',
    displayName: 'VerdorDaemon',
    originRootPath: '/Users/demo/Projects/VerdorDaemon',
    description: 'Verdor 核心后端',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-cli',
    displayName: 'VerdorCLI',
    originRootPath: '/Users/demo/Projects/VerdorCLI',
    description: 'Verdor Command Line Interface',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    repoId: 'repo-plugins',
    displayName: 'VerdorPlugins',
    originRootPath: '/Users/demo/Projects/VerdorPlugins',
    description: 'Verdor 插件系统',
    tags: ['verdor'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
];

const SAMPLE_WORKSPACE: WorkspacePreset__Output = {
  workspaceId: 'ws-verdor',
  name: 'Verdor · 幽篁',
  description: '主工作区',
  pinned: true,
  repoIds: [
    'repo-mobile',
    'repo-doc',
    'repo-desktop',
    'repo-daemon',
    'repo-cli',
    'repo-plugins',
  ],
  revision: '1',
  createdUnixMs: '1',
  updatedUnixMs: '1',
};

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settleFrames(count = 5) {
  for (let i = 0; i < count; i += 1) {
    await nextFrame();
  }
}

function setTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

// ==============================
// 弹窗几何体检器
// ==============================

export interface DialogOverflowViolation {
  readonly label: string;
  readonly overflowRightPx: number;
  readonly overflowLeftPx: number;
  readonly overflowBottomPx: number;
}

export interface DialogLayoutSnapshot {
  readonly label: string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dialogWidth: number;
  readonly dialogHeight: number;
  readonly dialogHorizontalOverflowPx: number;
  readonly dialogExceedsViewportRightPx: number;
  readonly dialogExceedsViewportBottomPx: number;
  readonly repoListHorizontalOverflowPx: number;
  readonly inlineFormVisible: boolean;
  readonly rowCount: number;
  readonly violations: DialogOverflowViolation[];
}

function inspectDialogLayout(label: string): DialogLayoutSnapshot {
  const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]');
  if (!dialog) {
    throw new Error(`[${label}] 未找到 [data-slot="dialog-content"]`);
  }

  const dialogRect = dialog.getBoundingClientRect();
  const dialogHorizontalOverflowPx = Math.max(0, Math.round(dialog.scrollWidth - dialog.clientWidth));
  const dialogExceedsViewportRightPx = Math.max(0, Math.round(dialogRect.right - window.innerWidth));
  const dialogExceedsViewportBottomPx = Math.max(0, Math.round(dialogRect.bottom - window.innerHeight));

  const inlineForm = dialog.querySelector<HTMLElement>('[data-slot="workspace-modal-inline-add-form"]');
  const rows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-slot="workspace-repo-pick-row"]'));
  const listContainer = rows[0]?.parentElement ?? null;
  const repoListHorizontalOverflowPx = listContainer
    ? Math.max(0, Math.round(listContainer.scrollWidth - listContainer.clientWidth))
    : 0;

  const targets: Array<{ label: string; el: HTMLElement | null }> = [
    { label: 'dialog-header', el: dialog.querySelector<HTMLElement>('[data-slot="dialog-header"]') },
    { label: 'dialog-footer', el: dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]') },
    {
      label: 'inline-add-toggle',
      el: dialog.querySelector<HTMLElement>('[data-slot="workspace-modal-inline-add-toggle"]'),
    },
    { label: 'inline-add-form', el: inlineForm },
    { label: 'search-input', el: dialog.querySelector<HTMLElement>('input[aria-label="筛选已登记项目"]') },
    ...Array.from(
      dialog.querySelectorAll<HTMLElement>('[data-slot="dialog-footer"] button'),
    ).map((el, idx) => ({ label: `footer-btn-${idx}:${el.textContent?.trim() ?? ''}`, el })),
    ...rows.slice(0, 5).map((el, idx) => ({ label: `repo-row-${idx}`, el })),
  ];

  const violations: DialogOverflowViolation[] = [];
  for (const target of targets) {
    if (!target.el) continue;
    const rect = target.el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const overflowRightPx = Math.max(0, Math.round((rect.right - dialogRect.right) * 10) / 10);
    const overflowLeftPx = Math.max(0, Math.round((dialogRect.left - rect.left) * 10) / 10);
    const overflowBottomPx = Math.max(0, Math.round((rect.bottom - dialogRect.bottom) * 10) / 10);
    if (overflowRightPx > 1 || overflowLeftPx > 1 || overflowBottomPx > 1) {
      violations.push({
        label: target.label,
        overflowRightPx,
        overflowLeftPx,
        overflowBottomPx,
      });
    }
  }

  return {
    label,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    dialogWidth: Math.round(dialogRect.width),
    dialogHeight: Math.round(dialogRect.height),
    dialogHorizontalOverflowPx,
    dialogExceedsViewportRightPx,
    dialogExceedsViewportBottomPx,
    repoListHorizontalOverflowPx,
    inlineFormVisible: Boolean(inlineForm),
    rowCount: rows.length,
    violations,
  };
}

let renderSeq = 1;

async function renderScenario(options: {
  mode: 'manage' | 'create';
  theme: 'dark' | 'light';
  expandInlineAdd: boolean;
  label: string;
}): Promise<DialogLayoutSnapshot> {
  setTheme(options.theme);
  renderSeq += 1;
  const key = renderSeq;

  root.render(
    <I18nextProvider i18n={rendererI18n}>
      <LazyMotion features={domMax} strict>
        {options.mode === 'manage' ? (
          <ManageWorkspaceReposDialog
            key={key}
            open={true}
            onOpenChange={() => {}}
            workspace={SAMPLE_WORKSPACE}
            registeredRepos={SAMPLE_REPOS}
            onSubmit={async () => {}}
          />
        ) : (
          <CreateWorkspaceDialog
            key={key}
            open={true}
            onOpenChange={() => {}}
            registeredRepos={SAMPLE_REPOS}
            initialRepoIds={SAMPLE_WORKSPACE.repoIds}
            onSubmit={async () => {}}
          />
        )}
      </LazyMotion>
    </I18nextProvider>,
  );
  await settleFrames(6);

  if (options.expandInlineAdd) {
    const toggle = document.querySelector<HTMLButtonElement>(
      '[data-slot="workspace-modal-inline-add-toggle"]',
    );
    toggle?.click();
    await settleFrames(5);
  }

  return inspectDialogLayout(options.label);
}

declare global {
  interface Window {
    workspaceModalsLayoutTest?: {
      renderScenario: typeof renderScenario;
    };
  }
}

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  window.workspaceModalsLayoutTest = {
    renderScenario,
  };
});
