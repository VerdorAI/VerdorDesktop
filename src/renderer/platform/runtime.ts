import type { ZephyrClient, ZephyrDesktopApi } from '@shared/contracts/desktop-api';
import {
  createPlatformCapabilities,
  type PlatformCapabilities,
  type RuntimeKind,
} from './capabilities';
import { createElectronAdapter } from './electron-adapter';
import { createWebAdapter } from './web-adapter';

let simulatedRuntimeOverride: RuntimeKind | null = null;
let cachedClient: ZephyrClient | null = null;
let cachedClientRuntime: RuntimeKind | null = null;

function getAmbientElectronBridge(): ZephyrDesktopApi | undefined {
  const g = globalThis as { window?: { zephyr?: ZephyrDesktopApi } };
  if (typeof g.window === 'undefined') return undefined;
  return g.window.zephyr;
}

/**
 * Detects whether the renderer is hosted inside Electron (preload injected `window.zephyr`)
 * or running as a standalone static Web SPA. Respects optional simulated runtime override
 * used by Settings preview and unit tests.
 */
export function detectRuntime(): RuntimeKind {
  if (simulatedRuntimeOverride !== null) {
    return simulatedRuntimeOverride;
  }
  return Boolean(getAmbientElectronBridge()) ? 'electron' : 'web';
}

/**
 * Sets or clears a simulated runtime override (`'electron' | 'web' | null`).
 * Primarily used by Settings runtime preview and unit tests.
 */
export function setSimulatedRuntimeOverride(runtime: RuntimeKind | null): void {
  simulatedRuntimeOverride = runtime;
}

export function getSimulatedRuntimeOverride(): RuntimeKind | null {
  return simulatedRuntimeOverride;
}

export function getPlatformCapabilities(runtime?: RuntimeKind): PlatformCapabilities {
  return createPlatformCapabilities(runtime ?? detectRuntime());
}

/**
 * Returns the active singleton `ZephyrClient` for the current runtime.
 * Never throws `window.zephyr is undefined` when running in pure Web mode.
 */
export function getZephyrClient(): ZephyrClient {
  const runtime = detectRuntime();
  if (cachedClient && cachedClientRuntime === runtime) {
    return cachedClient;
  }

  const bridge = getAmbientElectronBridge();
  if (runtime === 'electron' && bridge) {
    cachedClient = createElectronAdapter(bridge);
    cachedClientRuntime = 'electron';
    return cachedClient;
  }

  cachedClient = createWebAdapter();
  cachedClientRuntime = runtime;
  return cachedClient;
}

export function setZephyrClientForTests(client: ZephyrClient | null): void {
  cachedClient = client;
  cachedClientRuntime = client ? detectRuntime() : null;
}

export function resetZephyrClientForTests(): void {
  cachedClient = null;
  cachedClientRuntime = null;
  simulatedRuntimeOverride = null;
}
