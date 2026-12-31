/**
 * `[Renderer]` `ui.sdui@v1` 声明式插件视图根渲染器组件模块（对应 `spec/0005`、`design/0078` 与 `design/0091`）。
 */

import * as React from 'react';
import type { PluginViewDocumentDto } from '@shared/types/index';
import { cn } from '@/lib/utils';
import {
  SduiHostContext,
  type SduiActionHandler,
  type SduiHostContextValue,
} from './primitives/context';
import {
  extractImageResolveDataKey,
  SduiRemoteImageProvider,
} from './primitives/SduiRemoteImageResolver';
import { SduiNode } from './SduiNode';
import {
  mergeSduiHostState,
  useSduiHostActivity,
  type SduiHostActivitySnapshot,
} from './hostActivity';
import type { SduiActionContext } from './sduiStyles';

// ==============================
// 导出公共类型与渲染器属性
// ==============================

export type { SduiActionContext } from './sduiStyles';
export type { SduiActionHandler } from './primitives/context';

/**
 * {@link SduiRenderer} 声明式插件视图渲染器的输入属性。
 */
export interface SduiRendererProps {
  /** 经协议归一化后的 `ui.sdui@v1` 视图文档树（含标题、根节点与底部动作栏）。 */
  document: PluginViewDocumentDto;
  /** 由外部 Store 托管的当前视图局部状态字典（受控状态，随增量补丁或输入同步更新）。 */
  state: Record<string, unknown>;
  /** 当表单输入、开关或选项卡变更本地状态时的受控回调。 */
  onStateChange: (stateKey: string, value: unknown) => void;
  /** 当按钮、列表或表格行等交互节点触发动作时的统一派发回调（确认成功返回 `true`，失败返回 `false`）。 */
  onAction: SduiActionHandler;
  /** 可选宿主面板作用域上下文（供 `dataKey` 切片拉取与本地跳转消费）。 */
  hostContext?: SduiHostContextValue;
  /** 可选外部注入的 `$host` 只读脱敏活动摘要（供独立窗口壳与单测直传）。 */
  hostActivityOverride?: Partial<SduiHostActivitySnapshot>;
  /** 是否以全出血无框 `edge` 模式渲染（去除外层卡片间距，由 `toolbar` 与原语直接接管边界）。 */
  edgeChrome?: boolean;
  /** 追加至根容器的自定义 CSS 类名。 */
  className?: string;
}

// ==============================
// 私有布局判定辅助
// ==============================

function rootLeadsWithFramelessBar(rootKind: string | undefined, firstChildKind: string | undefined): boolean {
  if (!rootKind) return false;
  if (
    rootKind === 'toolbar' ||
    rootKind === 'diff_viewer' ||
    rootKind === 'git_graph' ||
    rootKind === 'file_preview' ||
    rootKind === 'comment_thread' ||
    rootKind === 'entity_sidebar'
  ) {
    return true;
  }
  return (
    rootKind === 'stack' &&
    (firstChildKind === 'toolbar' ||
      firstChildKind === 'diff_viewer' ||
      firstChildKind === 'comment_thread' ||
      firstChildKind === 'entity_sidebar')
  );
}

const EMPTY_SDUI_STATE: Record<string, unknown> = {};
const NOOP_STATE_CHANGE = () => {};

// ==============================
// 导出声明式 SDUI 根渲染器组件
// ==============================

/**
 * `[Renderer]` 渲染 `ui.sdui@v1` 声明式视图文档的原生 React 根组件。
 *
 * @remarks
 * - **设计令牌对齐**：全部节点样式仅消费双主题语义 CSS 变量（`--primary`、`--muted`、`--verdor-amber` 等），
 *   严禁注入插件侧未受控的内联样式或外部 CSS；
 * - **全出血无框工艺（`chromeMode: 'edge'`）**：在 `edge` 模式下取消外层默认 `space-y-3` 间隙，使 `toolbar`、
 *   `diff_viewer`、`file_tree` 等原语 100% 贴边满铺；
 * - **宿主只读 `$host` 投影**：自动合并 {@link useSduiHostActivity} 产出的脱敏活动快照（`design/0091`）；
 * - **安全表达式沙箱**：所有显隐条件、禁用条件与文本插值均在 {@link SduiNode} 内部交由白名单求值器处理，
 *   不执行任何插件侧动态脚本。
 *
 * @param props - 渲染器配置属性，详见 {@link SduiRendererProps}
 * @returns 渲染完成的声明式插件面板容器
 */
export const SduiRenderer: React.FC<SduiRendererProps> = ({
  document,
  state = EMPTY_SDUI_STATE,
  onStateChange = NOOP_STATE_CHANGE,
  onAction,
  hostContext,
  hostActivityOverride,
  edgeChrome = false,
  className,
}) => {
  const hostActivity = useSduiHostActivity(undefined, hostActivityOverride);
  const effectiveState = React.useMemo(
    () => mergeSduiHostState(state, hostActivity),
    [hostActivity, state],
  );
  const isEdge = Boolean(edgeChrome || document.chromeMode === 'edge');
  const leadsWithFrameless = rootLeadsWithFramelessBar(
    document.root?.kind,
    document.root?.children?.[0]?.kind,
  );
  const showDocumentHeader =
    Boolean(document.title || document.subtitle) && (!isEdge || !leadsWithFrameless);

  const content = (
    <div
      data-slot="sdui-renderer"
      data-view-id={document.viewId}
      data-chrome-mode={isEdge ? 'edge' : 'default'}
      className={cn(isEdge ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'space-y-3', className)}
    >
      {showDocumentHeader ? (
        <div
          className={cn(
            'space-y-0.5',
            isEdge && 'border-b border-border/60 px-3.5 py-2',
          )}
        >
          {document.title ? (
            <div className="text-[13px] font-semibold text-foreground">{document.title}</div>
          ) : null}
          {document.subtitle ? (
            <div className="text-[11.5px] text-muted-foreground">{document.subtitle}</div>
          ) : null}
        </div>
      ) : null}

      {document.root ? (
        <SduiNode
          node={document.root}
          isRoot
          state={effectiveState}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      ) : null}

      {document.footerActions.length > 0 ? (
        <div
          className={cn(
            'flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5',
            isEdge && 'px-3 pb-2.5',
          )}
        >
          {document.footerActions.map((act, idx) => (
            <SduiNode
              key={act.id || `footer-${idx}`}
              node={act}
              state={effectiveState}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ))}
        </div>
      ) : null}
    </div>
  );

  const resolvedHostContext = React.useMemo<SduiHostContextValue>(
    () =>
      hostContext ?? {
        pluginId: '',
        workspaceRoot: '',
        sessionId: '',
        viewId: document.viewId || 'main',
        slot: 'compact',
        paneIdx: 0,
        edgeChrome: isEdge,
      },
    [document.viewId, hostContext, isEdge],
  );

  const rootImageResolveDataKey = React.useMemo(
    () => extractImageResolveDataKey(document.root?.propsJson),
    [document.root?.propsJson],
  );

  return (
    <SduiHostContext.Provider value={resolvedHostContext}>
      <SduiRemoteImageProvider resolveDataKey={rootImageResolveDataKey}>
        {content}
      </SduiRemoteImageProvider>
    </SduiHostContext.Provider>
  );
};
