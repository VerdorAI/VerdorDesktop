/**
 * 提供右侧栏壳层单元测试所需的 DOM 事件目标模拟夹具。
 *
 * @remarks
 * 本模块仅用于 `tests/unit/renderer/` 下的右侧栏壳层与外部点击豁免测试，
 * 不以 `.test.ts` 命名，避免被 Vitest 收集执行。
 *
 * ## 核心导出
 *
 * - {@link createMockElement}：构造仅实现 `closest()` 匹配判断的模拟 {@link EventTarget}。
 *
 * @packageDocumentation
 */

/**
 * 构造用于外部点击折叠豁免测试的轻量模拟 DOM 元素。
 *
 * @param matchedSelectors - 预设命中的 CSS 选择器列表
 * @returns 实现最小 `closest()` 接口的模拟 {@link EventTarget}
 */
export function createMockElement(matchedSelectors: readonly string[]): EventTarget {
  const matched = new Set(matchedSelectors);
  return {
    closest(selector: string) {
      return matched.has(selector) ? { selector } : null;
    },
  } as unknown as EventTarget;
}
