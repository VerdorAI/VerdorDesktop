/**
 * `[Renderer]` Tailwind CSS 类名条件组合与冲突合并工具模块。
 *
 * @remarks
 * 本模块仅依赖 `clsx` 与 `tailwind-merge`，无任何 DOM、React 或 Electron 进程依赖。
 */

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// ==============================
// 类名合并工具函数
// ==============================

/**
 * 合并多个条件类名片段并智能消解 Tailwind CSS 工具类冲突。
 *
 * @remarks
 * 先使用 `clsx` 展开字符串、数组、对象映射及假值占位，再交由 `twMerge` 按 Tailwind
 * 样式权重规则覆盖同维度冲突类（如后者 `px-4` 覆盖前者 `px-2`）。
 *
 * @param inputs - 待合并的类名片段列表，允许传入 `undefined`、`null`、`false` 或嵌套结构
 * @returns 去重且冲突消解后的类名字符串；当全部输入为空时返回空字符串
 *
 * @example
 * ```ts
 * cn('px-2 py-1 text-sm', isActive && 'bg-accent', 'px-4');
 * // => 'py-1 text-sm bg-accent px-4'
 * ```
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
