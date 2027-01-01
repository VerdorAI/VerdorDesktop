/**
 * `[Renderer]` 工作区独立三标签检查器容器与 `/nodes/$nodeId/workspace` 路由页面组件（`design/0007`、`design/0010`）。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, type InspectorTab } from '@/stores/workspace.store';
import { CheckpointsTab } from './CheckpointsTab';
import { GitChangesTab } from './GitChangesTab';
import { WorktreesTab } from './WorktreesTab';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link InspectorPanel} 组件属性。
 */
export interface InspectorPanelProps {
  /**
   * 是否在右上角展示关闭按钮（分栏/抽屉内嵌模式通常为 `true`，全页独立路由为 `false`）。
   *
   * @defaultValue true
   */
  showCloseButton?: boolean;

  /** 自定义关闭按钮点击回调；未传入时默认调用 `useUiStore.getState().setRightOpen(false)`。 */
  onClose?: () => void;

  /**
   * 面板外框视觉样式模式：`card` 渲染带圆角边框与轻微阴影的独立卡片；`flush` 用于平铺贴合父级抽屉或页面容器。
   *
   * @defaultValue 'card'
   */
  surface?: 'card' | 'flush';

  /** 可选附加根容器类名。 */
  className?: string;
}

/**
 * {@link WorkspacePage} 组件属性。
 */
export interface WorkspacePageProps {
  /** 可选附加页面容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 工作区独立三标签检查器面板（`变更 Diff` / `Worktree` / `检查点`）。
 *
 * @remarks
 * 架构定位与数据加载契约：
 * - 主要面向 `/nodes/$nodeId/workspace` 独立路由及历史兼容场景；主工作台对话页面的右侧协作面板由 `@/features/right-side` 的 `RightSideStack` 承担；
 * - 激活标签受控绑定至 {@link useWorkspaceStore} 的 `inspectorTab`；
 * - 依据当前激活会话的 `effectiveCwd`（其次 `workspaceRoot`，再次 store 中的 `workspaceRoot`）自动触发 `loadWorkspaceGit`，并通过 `lastLoadedRef` 防止重复拉取同一路径。
 *
 * @param props - 组件属性 {@link InspectorPanelProps}
 * @returns 检查器面板容器元素
 */
export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  showCloseButton = true,
  onClose,
  surface = 'card',
  className,
}) => {
  const inspectorTab = useWorkspaceStore((s) => s.inspectorTab);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const loadWorkspaceGit = useWorkspaceStore((s) => s.loadWorkspaceGit);
  const setRightOpen = useUiStore((s) => s.setRightOpen);

  const session = useSessionStore((s) => s.view.session);
  const targetRoot = session?.effectiveCwd || session?.workspaceRoot || workspaceRoot;

  const lastLoadedRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!targetRoot || lastLoadedRef.current === targetRoot) return;
    lastLoadedRef.current = targetRoot;
    void loadWorkspaceGit(targetRoot);
  }, [targetRoot, loadWorkspaceGit]);

  const changedCount = gitStatus?.changes?.length ?? 0;

  return (
    <div
      data-slot="inspector-panel"
      className={cn(
        'contain-panel flex h-full flex-col overflow-hidden bg-card text-card-foreground',
        surface === 'card' &&
          'rounded-2xl border border-border shadow-[0_1px_4px_rgba(0,0,0,0.04)]',
        className,
      )}
    >
      <Tabs
        value={inspectorTab}
        onValueChange={(value) => setInspectorTab(value as InspectorTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <TabsList>
            <TabsTrigger value="diff">
              <span>变更 Diff</span>
              {changedCount > 0 ? (
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {changedCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="worktrees">
              <span>独立工作目录</span>
              {worktrees.length > 0 ? (
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {worktrees.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="checkpoints">对话记录</TabsTrigger>
          </TabsList>

          {showCloseButton ? (
            <button
              type="button"
              onClick={onClose ?? (() => setRightOpen(false))}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              aria-label="关闭检查器面板"
              title="关闭面板"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <TabsContent value="diff">
            <GitChangesTab />
          </TabsContent>
          <TabsContent value="worktrees">
            <WorktreesTab />
          </TabsContent>
          <TabsContent value="checkpoints">
            <CheckpointsTab />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
};
InspectorPanel.displayName = 'InspectorPanel';

/**
 * `[Renderer]` 对应 `/nodes/$nodeId/workspace` 路由的独立全屏工作区检查页面。
 *
 * @remarks
 * 在主画布中居中限宽（`max-w-[920px]`）渲染隐藏关闭按钮的卡片态 {@link InspectorPanel}；
 * 所在路由下 `WorkbenchShell` 会自动隐藏右侧浮动 `RightSideStack`。
 *
 * @param props - 组件属性 {@link WorkspacePageProps}
 * @returns 独立工作区检查路由视图
 */
export const WorkspacePage: React.FC<WorkspacePageProps> = ({ className }) => (
  <div
    data-slot="workspace-page"
    className={cn(
      'contain-panel flex h-full w-full flex-col overflow-hidden bg-background p-4 sm:p-6',
      className,
    )}
  >
    <div className="mx-auto flex min-h-0 w-full max-w-[920px] flex-1 flex-col">
      <InspectorPanel showCloseButton={false} surface="card" className="min-h-0 flex-1" />
    </div>
  </div>
);
WorkspacePage.displayName = 'WorkspacePage';
