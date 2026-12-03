import * as React from 'react';
import type { PluginViewDocumentDto } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { SduiNode } from './SduiNode';
import type { SduiActionContext } from './sduiStyles';

// ==============================
// 导出公共类型与渲染器属性
// ==============================

export type { SduiActionContext } from './sduiStyles';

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
  /** 当按钮、列表或表格行等交互节点触发动作时的统一派发回调。 */
  onAction: (action: SduiActionContext) => void;
  /** 追加至根容器的自定义 CSS 类名。 */
  className?: string;
}

// ==============================
// 导出声明式 SDUI 根渲染器组件
// ==============================

/**
 * `[Renderer]` 渲染 `ui.sdui@v1` 声明式视图文档的原生 React 根组件。
 *
 * @remarks
 * - **设计令牌对齐**：全部节点样式仅消费纸墨双主题语义 CSS 变量（`--primary`、`--muted`、`--verdor-amber` 等），
 *   严禁注入插件侧未受控的内联样式或外部 CSS；
 * - **安全表达式沙箱**：所有显隐条件、禁用条件与文本插值均在 {@link SduiNode} 内部交由白名单求值器处理，
 *   不执行任何插件侧动态脚本；
 * - **受控状态模式**：视图状态完全由 `state` 与 `onStateChange` 托管，确保视图增量补丁更新时保留本地交互上下文。
 *
 * @param props - 渲染器配置属性，详见 {@link SduiRendererProps}
 * @returns 渲染完成的声明式插件面板容器
 */
export const SduiRenderer: React.FC<SduiRendererProps> = ({
  document,
  state,
  onStateChange,
  onAction,
  className,
}) => {
  return (
    <div data-slot="sdui-renderer" data-view-id={document.viewId} className={cn('space-y-3', className)}>
      {document.title || document.subtitle ? (
        <div className="space-y-0.5">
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
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      ) : null}

      {document.footerActions.length > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
          {document.footerActions.map((act, idx) => (
            <SduiNode
              key={act.id || `footer-${idx}`}
              node={act}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
