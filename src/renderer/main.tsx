/**
 * `[Renderer]` 渲染进程 React 应用主入口模块。
 *
 * @remarks
 * 本模块仅运行于浏览器/Electron 沙盒渲染进程，负责定位宿主页中的 `#root` 挂载节点、
 * 加载全局 Tailwind CSS 样式并在 `React.StrictMode` 下挂载根组件 {@link App}。
 *
 * ## 生命周期与并发安全
 *
 * 开发模式下 `React.StrictMode` 会对组件树执行双次挂载与清理重放，所有在根组件子树中
 * 注册的平台订阅与 Store 副作用均应保持幂等清理。当宿主 HTML 缺失 `#root` 容器时，
 * 模块会立即同步抛出异常以阻断无效渲染。
 *
 * @packageDocumentation
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import 'streamdown/styles.css';
import { App } from '@/app/App';
import { syncDocumentFonts, watchBundledFontReady } from '@/lib/fonts';
import { useUiStore } from '@/stores/ui.store';
import '@/styles/globals.css';

// ==============================
// 根容器定位、首帧字体同步与 React 挂载
// ==============================

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

// 首帧挂载前先将当前默认/初始三域字体同步至 DOM Root，并监听内置等宽字体解码就绪校准终端与 Diff
syncDocumentFonts(useUiStore.getState().resolvedFonts);
watchBundledFontReady(() => {
  useUiStore.getState().bumpCodeFontRevision();
});

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
