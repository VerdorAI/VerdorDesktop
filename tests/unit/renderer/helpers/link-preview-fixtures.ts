/**
 * 提供链接预览卡片与路由单元测试共用的数据夹具。
 *
 * @remarks
 * 本模块仅用于 `tests/unit/renderer/` 下的链接路由与 HoverCard 单元测试，
 * 不以 `.test.ts` 命名，避免被 Vitest 收集执行。
 *
 * ## 核心导出
 *
 * - {@link SAMPLE_PNG_DATA_URL}：最小 1x1 透明 PNG Data URL 夹具；
 * - {@link makeCard}：构建 {@link LinkCardData} 预览卡片数据对象。
 *
 * @packageDocumentation
 */

import type { LinkCardData } from '@shared/types/index';

/** 1x1 像素透明 PNG 占位图的 Base64 Data URL 夹具。 */
export const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * 构造统一 5 模板通用链接卡片夹具对象。
 *
 * @param overrides - 需要覆盖的卡片字段
 * @returns 完整的 {@link LinkCardData} 预览卡片数据
 */
export function makeCard(overrides: Partial<LinkCardData> = {}): LinkCardData {
  return {
    template: 'summary',
    label: 'verdor.dev',
    end: '#142',
    title: 'Verdor HoverCard Design',
    subtitle: 'Unified 5-template LinkCard',
    body: 'Preview card rendered across Electron and static Web adapters.',
    badges: [
      { text: 'Open', tone: 'primary' },
      { text: 'Pending', tone: 'amber' },
    ],
    fields: [
      { label: 'Author', value: 'xiao_lfeng', mono: true },
      { label: 'Diff', value: '+120 -18', mono: true },
    ],
    footerText: 'verdor.dev',
    footerIconDataUrl: SAMPLE_PNG_DATA_URL,
    ...overrides,
  };
}
