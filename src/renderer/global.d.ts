import type { ZephyrDesktopApi } from '@shared/contracts/desktop-api';

/**
 * Safe ambient Window view used by the dual-runtime platform adapter (`src/renderer/platform/`).
 * Always treats `zephyr` as optional so static Web builds never assume preload injection.
 */
export interface ZephyrAmbientWindow {
  zephyr?: ZephyrDesktopApi;
}

declare global {
  interface Window {
    /**
     * Present in Electron preload; undefined in standalone static Web runtime.
     * New code MUST use `getZephyrClient()` / `detectRuntime()` instead of `window.zephyr`.
     */
    zephyr?: ZephyrDesktopApi;
  }
}

export {};
