/**
 * `[Renderer]` 自带防重入锁与加载微调图标的异步操作按钮组件。
 */

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link AsyncActionButton} 异步防重入按钮属性。
 */
export interface AsyncActionButtonProps extends Omit<ButtonProps, 'onClick'> {
  /**
   * 点击事件处理器；当返回 Promise（或具备 `.then` 方法的异步对象）时，
   * 按钮会自动进入忙碌锁定态直至 Promise 落定（`finally`）。
   */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;

  /**
   * 外部受控加载状态，会与内部异步锁状态取逻辑或合并计算忙碌态。
   *
   * @defaultValue false
   */
  loading?: boolean;

  /**
   * 忙碌期间替换按钮子内容的文本或节点；省略时继续显示原 `children`。
   */
  loadingText?: React.ReactNode;

  /**
   * 忙碌期间是否隐藏前置旋转加载图标（`Loader2`）。
   *
   * @defaultValue false
   */
  hideSpinner?: boolean;
}

// ==============================
// 导出异步动作按钮组件
// ==============================

/**
 * `[Renderer]` 自动管理异步防重入锁的动作按钮组件。
 *
 * @remarks
 * 基于 {@link Button} 封装，适用于触发 IPC 调用、Daemon 请求或 git/worktree 变更等耗时操作：
 * - 当 `onClick` 返回 Promise 时自动禁用按钮并设置 `aria-busy="true"`，防止双击重复提交；
 * - 内部维护 `mountedRef` 追踪组件挂载态，若在 Promise 落定前组件已卸载则跳过状态回写；
 * - 同步回调（非 Promise 返回值）不会触发内部锁定态；
 * - `ref` 透传至底层 `<button>` DOM 元素。
 *
 * @defaultValue `loading = false`、`hideSpinner = false`
 *
 * @example
 * ```tsx
 * <AsyncActionButton
 *   variant="outline"
 *   loadingText="正在测试..."
 *   onClick={async () => {
 *     await testDaemonConnection();
 *   }}
 * >
 *   测试连接
 * </AsyncActionButton>
 * ```
 */
export const AsyncActionButton = React.forwardRef<HTMLButtonElement, AsyncActionButtonProps>(
  (
    {
      onClick,
      loading = false,
      loadingText,
      hideSpinner = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    const [pending, setPending] = React.useState(false);
    const mountedRef = React.useRef(true);

    React.useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    const isBusy = loading || pending;

    const handleClick = React.useCallback(
      (event: React.MouseEvent<HTMLButtonElement>) => {
        if (isBusy || disabled || !onClick) return;
        const result = onClick(event);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          setPending(true);
          Promise.resolve(result).finally(() => {
            if (mountedRef.current) {
              setPending(false);
            }
          });
        }
      },
      [isBusy, disabled, onClick],
    );

    return (
      <Button
        ref={ref}
        data-slot="async-action-button"
        aria-busy={isBusy || undefined}
        disabled={disabled || isBusy}
        onClick={handleClick}
        {...props}
      >
        {isBusy && !hideSpinner ? (
          <Loader2 className="size-3.5 shrink-0 spin-slow" strokeWidth={1.75} />
        ) : null}
        {isBusy && loadingText !== undefined ? loadingText : children}
      </Button>
    );
  },
);
AsyncActionButton.displayName = 'AsyncActionButton';
