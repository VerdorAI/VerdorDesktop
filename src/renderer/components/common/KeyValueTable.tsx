/**
 * `[Renderer]` 通用两列键值对元数据表格与一键复制值组件。
 */

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出行数据与 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link KeyValueTable} 单行键值对数据项定义。
 */
export interface KeyValueRow {
  /** 可选显式 React 列表键名与复制反馈跟踪键；省略时回退为行索引字符串。 */
  key?: string;

  /** 左侧字段标签内容。 */
  label: React.ReactNode;

  /** 右侧主值展示内容。 */
  value: React.ReactNode;

  /** 提供时将在值右侧渲染紧凑型一键复制按钮，并复制此纯文本内容。 */
  copyValue?: string;

  /**
   * 右侧值是否采用等宽与等宽数字（`font-mono tabular`）样式。
   *
   * @defaultValue true
   */
  mono?: boolean;

  /** 可选位于左侧标签下方的轻量补充说明文本。 */
  hint?: React.ReactNode;
}

/**
 * `[Renderer]` {@link KeyValueTable} 键值对信息列表组件属性。
 */
export interface KeyValueTableProps {
  /** 待渲染的键值对行数组。 */
  items: readonly KeyValueRow[];

  /**
   * 是否启用更紧凑的单元格内边距。
   *
   * @defaultValue false
   */
  dense?: boolean;

  /**
   * `items` 为空数组时显示的兜底提示内容。
   *
   * @defaultValue '暂无数据'
   */
  emptyText?: React.ReactNode;

  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
}

// ==============================
// 导出键值对信息表组件
// ==============================

/**
 * `[Renderer]` 用于展示节点状态、诊断指标与配置摘要的键值对卡片表格。
 *
 * @remarks
 * - 为传入 `copyValue` 的行提供内联复制按钮，写入成功后保留 1600ms 对勾反馈态；
 * - 剪贴板写入在非安全上下文或无头测试环境中失败时静默降级，不向上抛错。
 *
 * @defaultValue `dense = false`、`emptyText = '暂无数据'`
 *
 * @example
 * ```tsx
 * <KeyValueTable
 *   dense
 *   items={[
 *     { key: 'endpoint', label: 'gRPC 地址', value: '127.0.0.1:50051', copyValue: '127.0.0.1:50051' },
 *     { key: 'protocol', label: '协议版本', value: 'verdor.core.v1' },
 *   ]}
 * />
 * ```
 */
export function KeyValueTable({
  items,
  dense = false,
  emptyText,
  className,
}: KeyValueTableProps) {
  const { t } = useAppTranslation('common');
  const resolvedEmptyText = emptyText ?? t('states.noData');
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const handleCopy = React.useCallback(async (rowKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(rowKey);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === rowKey ? null : current));
      }, 1600);
    } catch {
      // 在非安全上下文或无头测试环境中剪贴板写入可能受限，静默降级忽略异常。
    }
  }, []);

  if (items.length === 0) {
    return (
      <div
        data-slot="key-value-table"
        className={cn(
          'rounded-lg border border-border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground',
          className,
        )}
      >
        {resolvedEmptyText}
      </div>
    );
  }

  return (
    <div
      data-slot="key-value-table"
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-card divide-y divide-border',
        className,
      )}
    >
      {items.map((item, index) => {
        const rowKey = item.key ?? `${index}`;
        const isMono = item.mono ?? true;
        const isCopied = copiedKey === rowKey;

        return (
          <div
            key={rowKey}
            className={cn(
              'flex items-start justify-between gap-4',
              dense ? 'px-3 py-2' : 'px-4 py-2.5',
            )}
          >
            <div className="min-w-0 shrink-0">
              <div className="text-[12.5px] font-medium text-muted-foreground">{item.label}</div>
              {item.hint ? (
                <div className="mt-0.5 text-[11.5px] text-muted-foreground/75">{item.hint}</div>
              ) : null}
            </div>
            <div className="flex min-w-0 items-center justify-end gap-1.5 text-right">
              <div
                className={cn(
                  'min-w-0 break-all select-text text-foreground',
                  isMono ? 'font-mono text-[12px] tabular' : 'text-[13px]',
                )}
              >
                {item.value}
              </div>
              {item.copyValue !== undefined ? (
                <button
                  type="button"
                  onClick={() => void handleCopy(rowKey, item.copyValue!)}
                  aria-label={t('keyValue.copyFieldValue')}
                  title={isCopied ? t('actions.copied') : t('actions.copy')}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  {isCopied ? (
                    <Check className="size-3.5 text-emphasis" strokeWidth={1.75} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
