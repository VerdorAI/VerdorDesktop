/**
 * `[Renderer]` 单行标题就地编辑输入原语（`InlineTitleEditor`）。
 *
 * @remarks
 * 纯受控表现与键盘交互组件，不耦合任何业务领域 Store：
 * - 挂载后自动聚焦并全选初始文案，方便直接覆写或方向键微调；
 * - 完整守护中文 IME 组合输入态（`onCompositionStart/End` + `nativeEvent.isComposing` + `keyCode === 229`），
 *   拼音选词期间按 `Enter` / `Escape` 绝不误提交或误取消；
 * - `Enter` 提交、`Escape` 取消并阻断冒泡（防止触发外层全局 `Escape` 退出栈或悬浮抽屉关闭）、失焦自动提交且单次幂等防重；
 * - 显式声明 `select-text`、`data-no-drag="true"` 与 `WebkitAppRegion: 'no-drag'`，并阻断点击/双击冒泡，
 *   确保在 Electron 顶部拖拽栏内安全编辑且绝不误触 macOS 原生窗口缩放。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出组件 Props 契约
// ==============================

/**
 * {@link InlineTitleEditor} 的组件属性接口。
 */
export interface InlineTitleEditorProps {
  /** 进入编辑态时的初始文本（仅在挂载时初始化内部草稿）。 */
  readonly initialValue: string;
  /** 用户按 `Enter` 或失焦确认修改时的回调（单次挂载内最多触发一次）。 */
  readonly onCommit: (value: string) => void | Promise<void>;
  /** 用户按 `Escape` 放弃修改时的回调（单次挂载内最多触发一次）。 */
  readonly onCancel: () => void;
  /** 允许输入的最大字符数，默认 `160`。 */
  readonly maxLength?: number;
  /** 空草稿占位提示文案，默认 `'输入对话标题'`。 */
  readonly placeholder?: string;
  /** 无障碍读屏标签，默认 `'编辑对话标题'`。 */
  readonly ariaLabel?: string;
  /** 正在保存时禁用编辑输入，默认 `false`。 */
  readonly disabled?: boolean;
  /**
   * 是否按当前文本长度动态自适应宽度（通过隐藏镜像 `<span>` 与 CSS Grid 叠放实现），
   * 适用于顶部标题栏等非固定宽度的行内标题场景。
   *
   * @defaultValue false
   */
  readonly autoSize?: boolean;
  /** 自定义 `data-slot` 标记，默认 `'inline-title-editor'`。 */
  readonly dataSlot?: string;
  /** 外层容器类名（非 `autoSize` 模式下作用于 `<input>` 本身）。 */
  readonly className?: string;
  /** 附加至 `<input>` 元素的自定义样式类名。 */
  readonly inputClassName?: string;
  /** 可选附加内联样式（内部始终强制合并 `WebkitAppRegion: 'no-drag'`）。 */
  readonly style?: React.CSSProperties;
}

// ==============================
// 私有辅助与样式常量
// ==============================

const NO_DRAG_STYLE: React.CSSProperties = {
  WebkitAppRegion: 'no-drag',
} as React.CSSProperties;

const BASE_INPUT_CLASS =
  'min-w-0 w-full select-text rounded-md border border-emphasis/55 bg-background/95 text-foreground placeholder:text-muted-foreground/60 transition-[border-color,box-shadow,background-color] duration-150 ease-out focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-wait disabled:opacity-65';

function isImeComposingKeyEvent(
  event: React.KeyboardEvent<HTMLInputElement>,
  composingRef: React.RefObject<boolean>,
): boolean {
  return (
    composingRef.current ||
    Boolean(event.nativeEvent?.isComposing) ||
    event.keyCode === 229
  );
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 轻量单行就地重命名输入框组件。
 */
export const InlineTitleEditor: React.FC<InlineTitleEditorProps> = ({
  initialValue,
  onCommit,
  onCancel,
  maxLength = 160,
  placeholder,
  ariaLabel,
  disabled = false,
  autoSize = false,
  dataSlot = 'inline-title-editor',
  className,
  inputClassName,
  style,
}) => {
  const { t } = useAppTranslation('common');
  const resolvedPlaceholder = placeholder ?? t('ui.inlineTitle.placeholder');
  const resolvedAriaLabel = ariaLabel ?? t('ui.inlineTitle.ariaLabel');
  const [draft, setDraft] = React.useState(initialValue);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const composingRef = React.useRef(false);
  const settledRef = React.useRef(false);

  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (typeof el.select === 'function') {
      el.select();
    }
  }, []);

  const stopPointerPropagation = React.useCallback((event: React.SyntheticEvent) => {
    event.stopPropagation();
  }, []);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        if (isImeComposingKeyEvent(event, composingRef)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (settledRef.current || disabled) return;
        settledRef.current = true;
        onCancel();
        return;
      }

      if (event.key === 'Enter') {
        if (isImeComposingKeyEvent(event, composingRef)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (settledRef.current || disabled) return;
        settledRef.current = true;
        void onCommit(draft);
      }
    },
    [disabled, draft, onCancel, onCommit],
  );

  const handleBlur = React.useCallback(() => {
    if (settledRef.current || disabled) return;
    settledRef.current = true;
    void onCommit(draft);
  }, [disabled, draft, onCommit]);

  const mergedStyle = React.useMemo<React.CSSProperties>(
    () => (style ? { ...NO_DRAG_STYLE, ...style } : NO_DRAG_STYLE),
    [style],
  );

  const inputElement = (
    <input
      ref={inputRef}
      type="text"
      data-slot={dataSlot}
      data-no-drag="true"
      aria-label={resolvedAriaLabel}
      aria-busy={disabled || undefined}
      disabled={disabled}
      maxLength={maxLength}
      placeholder={resolvedPlaceholder}
      value={draft}
      style={mergedStyle}
      onChange={(event) => setDraft(event.target.value)}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
      }}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      onClick={stopPointerPropagation}
      onDoubleClick={stopPointerPropagation}
      onMouseDown={stopPointerPropagation}
      className={cn(
        BASE_INPUT_CLASS,
        autoSize ? 'col-start-1 row-start-1' : className,
        inputClassName,
      )}
    />
  );

  if (!autoSize) {
    return inputElement;
  }

  return (
    <span
      data-slot={`${dataSlot}-sizer`}
      data-no-drag="true"
      style={mergedStyle}
      onClick={stopPointerPropagation}
      onDoubleClick={stopPointerPropagation}
      onMouseDown={stopPointerPropagation}
      className={cn('inline-grid min-w-0 max-w-full items-center', className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none invisible col-start-1 row-start-1 min-w-0 overflow-hidden whitespace-pre border border-transparent',
          inputClassName,
        )}
      >
        {draft ? `${draft} ` : resolvedPlaceholder}
      </span>
      {inputElement}
    </span>
  );
};
InlineTitleEditor.displayName = 'InlineTitleEditor';
