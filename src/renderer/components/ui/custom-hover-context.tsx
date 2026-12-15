import * as React from 'react';

// ==============================
// 自定义悬浮层原生 Tooltip 抑制上下文与 DOM 守护
// ==============================

const SUPPRESSED_TITLE_ATTR = 'data-verdor-suppressed-title';
const SUPPRESSED_ARIA_ATTR = 'data-verdor-suppressed-aria';

/**
 * 标记当前 React 子树是否已被自定义悬浮预览层（`LinkHoverCard`、`SessionDetailHoverCard`、
 * `StatusColorLegendHoverCard`、`Tooltip` 等）接管。
 *
 * @remarks
 * 对应缺陷 `BUG 0121` 与 `BUG 0061`：当子树处于自定义悬浮触发区内且悬浮能力启用时，
 * 通用展示组件应抑制浏览器原生 `title` Tooltip（同时保留 `aria-label` / `aria-description` 无障碍语义），
 * 杜绝原生黑底提示压在自定义 HoverCard / Tooltip 上方造成双重提示与遮挡；
 * 仅在无自定义悬浮层或降级禁用（如移动端粗指针 `hoverDisabled`）时才回退原生 `title`。
 */
export const CustomHoverSurfaceContext = React.createContext<boolean>(false);

/**
 * {@link CustomHoverSurfaceProvider} 组件属性。
 */
export interface CustomHoverSurfaceProviderProps {
  /**
   * 当前自定义悬浮层是否处于启用态。
   * 为 `false` 时不主动抑制原生 `title`（允许降级态回退，同时仍尊重更外层已激活的自定义悬浮层）。
   *
   * @defaultValue true
   */
  readonly active?: boolean;
  /** 子节点内容。 */
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 声明当前触发区子树由自定义悬浮层接管，自动向下广播原生 `title` 抑制策略。
 */
export const CustomHoverSurfaceProvider: React.FC<CustomHoverSurfaceProviderProps> = ({
  active = true,
  children,
}) => {
  const outerActive = React.useContext(CustomHoverSurfaceContext);
  const effectiveActive = outerActive || active;
  return (
    <CustomHoverSurfaceContext.Provider value={effectiveActive}>
      {children}
    </CustomHoverSurfaceContext.Provider>
  );
};
CustomHoverSurfaceProvider.displayName = 'CustomHoverSurfaceProvider';

/**
 * `[Renderer]` 查询当前组件是否位于已启用的自定义悬浮触发区子树中（应抑制浏览器原生 `title` Tooltip）。
 */
export function useSuppressNativeTitle(): boolean {
  return React.useContext(CustomHoverSurfaceContext);
}

/**
 * `[Renderer]` 根据自定义悬浮层上下文解析最终应挂载到 DOM 的原生 `title` 属性。
 *
 * @param title - 期望展示的提示文案
 * @param suppressed - 是否处于自定义悬浮层接管态（通常取自 {@link useSuppressNativeTitle}）
 * @returns 抑制态返回 `undefined`，否则返回原 `title`
 */
export function resolveNativeTitle(
  title: string | undefined,
  suppressed: boolean,
): string | undefined {
  return suppressed ? undefined : title;
}

/**
 * `[Renderer]` 触发区 DOM 防御性抑制：暂存并移除指定根元素及其后代上的所有原生 `title` 属性，
 * 防止任意业务或第三方子元素在自定义悬浮层弹出时叠加浏览器原生 Tooltip。
 *
 * @remarks
 * 原文案无损暂存于 `data-verdor-suppressed-title`，并在缺少显式 `aria-label` / `aria-description`
 * 时补充 `aria-description` 以维持读屏无障碍语义；指针离开或组件卸载后通过
 * {@link restoreNativeTitlesInSubtree} 完整还原。
 */
export function suppressNativeTitlesInSubtree(root: HTMLElement | null): void {
  if (!root) return;
  const targets: HTMLElement[] = [];
  if (root.hasAttribute('title')) {
    targets.push(root);
  }
  const descendants = root.querySelectorAll<HTMLElement>('[title]');
  for (let i = 0; i < descendants.length; i += 1) {
    const el = descendants[i];
    if (el) targets.push(el);
  }

  for (const el of targets) {
    const rawTitle = el.getAttribute('title');
    if (rawTitle === null) continue;
    el.setAttribute(SUPPRESSED_TITLE_ATTR, rawTitle);
    el.removeAttribute('title');
    if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-description') && rawTitle) {
      el.setAttribute('aria-description', rawTitle);
      el.setAttribute(SUPPRESSED_ARIA_ATTR, '1');
    }
  }
}

/**
 * `[Renderer]` 还原经 {@link suppressNativeTitlesInSubtree} 暂存的原生 `title` 属性并清理临时属性。
 */
export function restoreNativeTitlesInSubtree(root: HTMLElement | null): void {
  if (!root) return;
  const targets: HTMLElement[] = [];
  if (root.hasAttribute(SUPPRESSED_TITLE_ATTR)) {
    targets.push(root);
  }
  const descendants = root.querySelectorAll<HTMLElement>(`[${SUPPRESSED_TITLE_ATTR}]`);
  for (let i = 0; i < descendants.length; i += 1) {
    const el = descendants[i];
    if (el) targets.push(el);
  }

  for (const el of targets) {
    const saved = el.getAttribute(SUPPRESSED_TITLE_ATTR);
    el.removeAttribute(SUPPRESSED_TITLE_ATTR);
    if (saved !== null && !el.hasAttribute('title')) {
      el.setAttribute('title', saved);
    }
    if (el.getAttribute(SUPPRESSED_ARIA_ATTR) === '1') {
      el.removeAttribute(SUPPRESSED_ARIA_ATTR);
      el.removeAttribute('aria-description');
    }
  }
}

/**
 * `[Renderer]` 为自定义悬浮触发器提供 DOM 级原生 `title` 兜底守护，
 * 在指针进入触发区时自动暂存并清除子孙元素上的意外原生 `title`，离开或禁用/卸载时无损还原。
 */
export function useSuppressNativeTitleDomGuard(active: boolean) {
  const activeRootRef = React.useRef<HTMLElement | null>(null);

  const restore = React.useCallback(() => {
    if (activeRootRef.current) {
      restoreNativeTitlesInSubtree(activeRootRef.current);
      activeRootRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    if (!active) {
      restore();
    }
  }, [active, restore]);

  React.useEffect(() => restore, [restore]);

  const suppressTarget = React.useCallback(
    (el: HTMLElement | null) => {
      if (!active || !el) return;
      if (activeRootRef.current && activeRootRef.current !== el) {
        restoreNativeTitlesInSubtree(activeRootRef.current);
      }
      activeRootRef.current = el;
      suppressNativeTitlesInSubtree(el);
    },
    [active],
  );

  const handleMouseEnter = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      suppressTarget(event.currentTarget);
    },
    [suppressTarget],
  );

  const handleMouseLeave = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      restoreNativeTitlesInSubtree(event.currentTarget);
      if (activeRootRef.current === event.currentTarget) {
        activeRootRef.current = null;
      }
    },
    [],
  );

  return {
    suppressTarget,
    handleMouseEnter,
    handleMouseLeave,
    restore,
  };
}
