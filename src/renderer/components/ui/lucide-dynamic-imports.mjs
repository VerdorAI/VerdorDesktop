/**
 * 隔离 `lucide-react/dynamicIconImports` 动态导入边界，避免 TypeScript 解析 3MB 声明文件拖慢 `tsc`，
 * 同时保留标准静态字面量 `import()` 供 Vite / Rolldown 与 Vitest 原生加载全套 2,465 枚 Lucide 图标。
 */
export async function loadLucideDynamicImportMap() {
  const mod = await import('lucide-react/dynamicIconImports');
  return mod.default ?? {};
}
