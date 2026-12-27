/**
 * `[Renderer]` 独立插件窗口宿主轻壳（`plugin-window.html`）React 挂载入口。
 *
 * @packageDocumentation
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import { PluginWindowHostApp } from './PluginWindowHostApp';
import './plugin-window.css';

// 首帧同步标记透明窗口，杜绝首绘短暂白底与 iframe color-scheme 失配
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  const role = params.get('role');
  const preset = params.get('preset');
  if (role === 'popover' || preset === 'overlay') {
    document.documentElement.setAttribute('data-window-transparent', 'true');
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found in plugin-window.html');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <PluginWindowHostApp />
  </React.StrictMode>,
);
