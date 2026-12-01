import type { ZephyrDesktopApi } from '../shared/types';

declare global {
  interface Window {
    zephyr: ZephyrDesktopApi;
  }
}

export {};
