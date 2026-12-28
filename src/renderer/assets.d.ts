/**
 * `[Renderer]` Vite 静态资源模块（`.png` / `.svg?url` / `.css`）类型声明文件。
 */

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.svg?url' {
  const src: string;
  export default src;
}

declare module '*.css' {
  const styles: Record<string, string>;
  export default styles;
}
