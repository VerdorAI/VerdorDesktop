/**
 * `[Renderer]` DOM Root 字体 CSS 变量同步与内置 `.woff2` 首帧就绪监听（`design/0024`）。
 */

import { BUNDLED_CODE_FONT_FAMILY } from './presets';
import type { ResolvedFontState } from './resolver';

// ==============================
// 导出 DOM 同步与首帧字体就绪校准函数
// ==============================

/**
 * 将解析后的三域字体栈、代码字号与连字变量原子写入 `document.documentElement`。
 *
 * @remarks
 * 在无 DOM 测试环境中安全空操作；`--font-prose` 在未显式自定义时写入 `var(--font-ui)`，
 * 同时写入 `data-prose-font-custom`、`data-code-scale`、`data-code-ligatures` 供样式层响应。
 */
export function syncDocumentFonts(state: ResolvedFontState): void {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  const root = document.documentElement;
  root.style.setProperty('--font-ui', state.ui);
  root.style.setProperty('--font-prose', state.isProseCustom ? state.prose : 'var(--font-ui)');
  root.style.setProperty('--font-code', state.code);
  root.style.setProperty('--ui-font-size', `${state.uiFontSizePx}px`);
  root.style.setProperty('--ui-font-delta', `${state.uiFontDeltaPx}px`);
  root.style.setProperty('--prose-font-size', `${state.proseFontSizePx}px`);
  root.style.setProperty('--prose-line-height', String(state.proseLineHeight));
  root.style.setProperty('--code-font-size', `${state.codeFontSizePx}px`);
  root.style.setProperty('--code-line-height', `${state.codeLineHeightPx}px`);
  root.style.setProperty(
    '--code-font-ligatures',
    state.codeLigatures ? 'contextual common-ligatures' : 'none',
  );
  root.style.setProperty(
    '--code-font-features',
    state.codeLigatures ? '"calt" 1, "liga" 1' : '"calt" 0, "liga" 0',
  );

  root.setAttribute('data-ui-scale', state.uiScale);
  root.setAttribute('data-ui-font-size', String(state.uiFontSizePx));
  root.setAttribute('data-prose-font-size', String(state.proseFontSizePx));
  root.setAttribute('data-prose-font-custom', state.isProseCustom ? 'true' : 'false');
  root.setAttribute('data-code-scale', state.codeScale);
  root.setAttribute('data-code-ligatures', state.codeLigatures ? 'on' : 'off');
}

/**
 * 监听内置 `"Verdor JetBrains Mono"` `.woff2` 首次解码就绪，仅触发一次度量校准回调。
 *
 * @remarks
 * 用于确保 `@xterm/xterm` 在异步字库加载完毕后清理纹理图集并重跑 `fit`，
 * 消除首屏字符偏窄或光标微偏。返回幂等取消函数，安全兼容 React StrictMode 双挂载。
 */
export function watchBundledFontReady(onReady: () => void): () => void {
  if (typeof document === 'undefined' || !document.fonts?.ready) {
    return () => {};
  }

  let cancelled = false;
  let notified = false;
  const triggerOnce = () => {
    if (cancelled || notified) return;
    notified = true;
    onReady();
  };

  // 主动请求加载 Regular 字重并在 font set 就绪后同步通知
  const loadPromise =
    typeof document.fonts.load === 'function'
      ? document.fonts.load(`400 12px "${BUNDLED_CODE_FONT_FAMILY}"`).catch(() => [])
      : Promise.resolve([]);

  void Promise.all([loadPromise, document.fonts.ready]).then(() => {
    triggerOnce();
  });

  return () => {
    cancelled = true;
  };
}
