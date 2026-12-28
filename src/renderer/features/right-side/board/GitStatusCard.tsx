/**
 * `[Renderer]` 实况看板工作区首卡内的 Git 项目仓库与分支直达清单组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0009`、`spec/0007` 与 `spec/0008`；
 * 支持多挂载仓库状态聚合、活跃变更置顶、干净仓库折叠收纳及点击一键跳转右侧 Git 变更视图。
 */

import { useState } from 'react';
import { ChevronDown, ChevronRight, CircleCheck, GitBranch } from 'lucide-react';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { useBoardRepositories } from './useBoardRepositories';

// ==============================
// 导出看板至右侧 Git 变更跳转辅助
// ==============================

/**
 * 聚焦目标 Git 仓库并切入右侧协作面板的「变更」子视图（折叠已有详情 Sheet）。
 *
 * @param root - 目标仓库根路径；单仓或恢复全仓视角时传 `null`
 * @param paneIdx - 目标右侧面板索引（`0` 或 `1`）
 */
export function openBoardChanges(root: string | null, paneIdx: 0 | 1) {
  const workspace = useWorkspaceStore.getState();
  // 多仓即使点击当前仓也要指定目标，否则右栏会显示全部挂载。
  workspace.setGitTargetRoot(root);
  workspace.setGitSubView('changes');
  workspace.setDiffFilter('all');
  workspace.openRightSideForDiff(null, paneIdx);
  useUiStore.getState().collapsePaneSheet(paneIdx);
}

// ==============================
// 私有组件属性定义
// ==============================

interface GitStatusCardProps {
  git: LiveOverviewSnapshot['git'];
  scope: ReturnType<typeof useBoardRepositories>;
  paneIdx: 0 | 1;
  embedded?: boolean;
}

// ==============================
// 导出分支清单组件
// ==============================

/**
 * `[Renderer]` 工作区卡片内的无框项目与分支直达清单（`design/0011 v2`）。
 *
 * @remarks
 * - 去除生硬全宽分隔横线，以呼吸间距与统一左轴自然衔接上下文微轨；
 * - 宽屏内嵌多项目时自动切为 `grid-cols-2` 紧凑双列；
 * - 干净项目超过 1 个时使用 `VelvetCollapse`（CSS Grid `0fr ↔ 1fr`）替代原生 `<details>` 瞬切。
 */
export function GitStatusCard({ git, scope, paneIdx, embedded = false }: GitStatusCardProps) {
  const { t } = useAppTranslation('rightSide');
  const cache = useWorkspaceStore((state) => state.gitStatusByRoot);
  const [quietOpen, setQuietOpen] = useState(false);
  const { repos, focusRoot, unmounted } = scope;
  if (unmounted) return null;

  const multi = repos.length > 1;
  const targets = repos.length ? repos : [{ root: focusRoot, name: '', branch: '' }];
  const rows = targets.flatMap(({ root, name, branch }) => {
    const cached = cache[root];
    // 快照只属于聚焦仓；未加载的其它仓保留入口，不推断为干净。
    const snapshot = root === focusRoot && git.isGitRepo ? git : undefined;
    if (cached ? !cached.isGitRepo : !snapshot && !repos.length) return [];
    const status = cached ?? snapshot;
    const ahead = status?.ahead ?? 0;
    const behind = status?.behind ?? 0;
    const dirty = cached ? cached.dirty || cached.changes.length > 0 : Boolean(snapshot?.dirtyCount);
    const branchLabel =
      status?.branch ||
      branch ||
      (status ? t('board.gitStatus.detachedHead') : t('board.gitStatus.pendingSync'));
    return [{
      root,
      name,
      ahead,
      behind,
      dirty,
      branch: branchLabel,
      quiet: Boolean(status && !dirty && !ahead && !behind),
      hint: !status
        ? t('board.gitStatus.pendingSync')
        : dirty
          ? t('board.gitStatus.viewChanges')
          : t('board.gitStatus.clean'),
    }];
  });
  if (!rows.length) return null;

  const active = rows.filter((row) => !row.quiet);
  const quiet = rows.filter((row) => row.quiet);
  const wideMultiGrid = embedded && multi ? '@min-[520px]:grid @min-[520px]:grid-cols-2 @min-[520px]:gap-x-3' : '';

  function renderRow(row: (typeof rows)[number]) {
    const label = [row.name, row.branch, t('board.gitStatus.openRightChanges')].filter(Boolean).join(' · ');
    const highlighted = row.dirty || row.ahead > 0 || row.behind > 0;
    return (
      <button
        type="button"
        key={row.root}
        data-slot="board-git-row"
        title={label}
        aria-label={label}
        onClick={() => openBoardChanges(multi || row.root !== focusRoot ? row.root : null, paneIdx)}
        className="group/branch flex h-8 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs transition-colors duration-150 hover:bg-accent/55 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <GitBranch
          aria-hidden="true"
          className={`size-3.5 shrink-0 ${highlighted ? 'text-emphasis' : 'text-muted-foreground'}`}
        />
        {multi ? <strong className="flex-1 truncate font-medium text-foreground">{row.name}</strong> : null}
        <code
          className={
            multi
              ? 'max-w-[38%] truncate font-mono text-[11px] text-muted-foreground'
              : 'flex-1 truncate font-mono text-[11.5px] text-foreground/90'
          }
        >
          {row.branch}
        </code>
        {row.ahead > 0 ? <span className="shrink-0 font-mono text-[11px] text-emphasis tabular-nums">↑{row.ahead}</span> : null}
        {row.behind > 0 ? <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">↓{row.behind}</span> : null}
        {!multi && row.branch !== row.hint ? (
          <span className="shrink-0 text-[11px] text-muted-foreground">{row.hint}</span>
        ) : null}
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 ease-out group-hover/branch:translate-x-0.5 group-hover/branch:text-emphasis motion-reduce:transition-none"
        />
      </button>
    );
  }

  return (
    <div data-slot="board-git-card" className="mt-2.5">
      <div className={`-mx-1.5 -mb-1 ${wideMultiGrid}`}>
        {active.map(renderRow)}
        {quiet.length > 1 ? (
          <div data-slot="board-git-quiet-group" className={embedded && multi ? '@min-[520px]:col-span-2' : undefined}>
            <button
              type="button"
              data-slot="board-git-quiet-toggle"
              aria-expanded={quietOpen}
              onClick={() => setQuietOpen((prev) => !prev)}
              className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <CircleCheck aria-hidden="true" className="size-3.5 shrink-0 text-[var(--verdor-done,var(--emphasis))]" />
              <span className="truncate">
                {active.length
                  ? t('board.gitStatus.otherCleanCount', { count: quiet.length })
                  : t('board.gitStatus.cleanCount', { count: quiet.length })}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={`ml-auto size-3.5 shrink-0 opacity-65 transition-transform duration-150 ease-out motion-reduce:transition-none ${quietOpen ? 'rotate-180' : ''}`}
              />
            </button>
            <VelvetCollapse open={quietOpen}>
              <div inert={!quietOpen} className={wideMultiGrid || undefined}>
                {quiet.map(renderRow)}
              </div>
            </VelvetCollapse>
          </div>
        ) : (
          quiet.map(renderRow)
        )}
      </div>
    </div>
  );
}
