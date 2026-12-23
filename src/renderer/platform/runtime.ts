/**
 * `[Renderer]` 双运行时（Electron / 纯 Web）探测与全局 `VerdorClient` 单例管理模块。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，自动根据 `window.verdor` Preload 注入是否存在及可选的
 * 模拟运行时覆写，惰性实例化并缓存 {@link ElectronIpcAdapter} 或 {@link WebConnectAdapter}。
 * 在纯浏览器与无 DOM 测试环境中绝不抛出 `window.verdor is undefined` 异常。
 */

import type {
  RuntimeProfile,
  VerdorClient,
  VerdorDesktopApi,
} from '@shared/contracts/desktop-api';
import {
  createPlatformCapabilities,
  type PlatformCapabilities,
  type RuntimeKind,
} from './capabilities';
import { createElectronAdapter, type ElectronIpcAdapter } from './electron-adapter';
import { createWebAdapter, type WebConnectAdapter } from './web-adapter';

// ==============================
// 私有运行态单例缓存与全局桥接读取
// ==============================

let simulatedRuntimeOverride: RuntimeKind | null = null;
let runtimeProfileOverrideForTests: RuntimeProfile | null = null;
let cachedClient: VerdorClient | null = null;
let cachedClientRuntime: RuntimeKind | null = null;

function getAmbientElectronBridge(): VerdorDesktopApi | undefined {
  const g = globalThis as { window?: { verdor?: VerdorDesktopApi } };
  if (typeof g.window === 'undefined') return undefined;
  return g.window.verdor;
}

// ==============================
// 公开运行时探测与客户端获取入口
// ==============================

/**
 * 探测当前渲染进程运行在 Electron 桌面环境还是纯浏览器静态 Web SPA 环境。
 *
 * @remarks
 * 若先前通过 {@link setSimulatedRuntimeOverride} 设置了非空模拟覆写值，则优先返回该覆写值；
 * 否则检测全局 `window.verdor` Preload 桥接对象是否存在。
 *
 * @returns 当前生效的运行时标识（`'electron'` 或 `'web'`）
 */
export function detectRuntime(): RuntimeKind {
  if (simulatedRuntimeOverride !== null) {
    return simulatedRuntimeOverride;
  }
  return Boolean(getAmbientElectronBridge()) ? 'electron' : 'web';
}

/**
 * 设置或清除模拟运行时覆写值（`'electron' | 'web' | null`）。
 *
 * @remarks
 * **仅限单元测试与自动化测试矩阵调用，严禁暴露给生产 UI。**
 * 传入 `'electron'` 或 `'web'` 可在无真实 Electron Preload 的测试环境中切换平台能力探测结果；
 * 传入 `null` 恢复真实宿主探测。
 *
 * @internal
 * @param runtime - 期望强制模拟的运行时类型，或传入 `null` 取消覆写
 */
export function setSimulatedRuntimeOverride(runtime: RuntimeKind | null): void {
  simulatedRuntimeOverride = runtime;
}

/**
 * 读取当前生效的模拟运行时覆写设置（仅限单元测试校验）。
 *
 * @internal
 * @returns 已设置的模拟运行时标识；未覆写时返回 `null`
 */
export function getSimulatedRuntimeOverride(): RuntimeKind | null {
  return simulatedRuntimeOverride;
}

/**
 * 获取指定或当前激活运行时的平台能力矩阵。
 *
 * @param runtime - 可选显式运行时标识
 * @defaultValue `runtime` 默认取 {@link detectRuntime} 的探测结果
 * @returns 不可变的 {@link PlatformCapabilities} 能力矩阵
 */
export function getPlatformCapabilities(runtime?: RuntimeKind): PlatformCapabilities {
  return createPlatformCapabilities(runtime ?? detectRuntime());
}

/**
 * 同步读取当前桌面/Web 运行态档位（`'production'` 正式态 | `'isolated'` 开发隔离态）。
 *
 * @remarks
 * - Electron 运行时读取 Preload 静态只读快照 `window.verdor.runtimeProfile`；
 * - 纯 Web 运行时由构建环境决定（Vite 开发态为 `'isolated'`，生产构建与测试默认安全态为 `'production'`）。
 */
export function getRuntimeProfile(): RuntimeProfile {
  if (runtimeProfileOverrideForTests !== null) {
    return runtimeProfileOverrideForTests;
  }
  const bridge = getAmbientElectronBridge();
  if (detectRuntime() === 'electron' && bridge?.runtimeProfile) {
    return bridge.runtimeProfile === 'isolated' ? 'isolated' : 'production';
  }
  const metaEnv = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env;
  if (metaEnv?.DEV === true && metaEnv?.MODE !== 'test') {
    return 'isolated';
  }
  return 'production';
}

/**
 * 在单元测试中显式覆盖 {@link getRuntimeProfile} 返回值（传 `null` 恢复真实探测）。
 *
 * @internal
 */
export function setRuntimeProfileForTests(profile: RuntimeProfile | null): void {
  runtimeProfileOverrideForTests = profile;
}

/**
 * 获取当前运行时对应的单例 {@link VerdorClient} 实例。
 *
 * @remarks
 * 当模拟运行时切换或首次调用时按需创建适配器并缓存；即使处于纯 Web 模式或
 * `simulatedRuntimeOverride === 'electron'` 但缺少真实 `window.verdor` 桥接，
 * 也会安全回退至 `WebConnectAdapter`，绝不抛出 `window.verdor is undefined`。
 *
 * @returns 当前运行时活跃的 {@link VerdorClient} 单例
 *
 * @example
 * ```ts
 * import { getVerdorClient } from '@/platform';
 *
 * const client = getVerdorClient();
 * const state = await client.getConnectionState();
 * ```
 */
export function getVerdorClient(): VerdorClient {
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

// ==============================
// 单元测试专用客户端注入与重置辅助（@internal）
// ==============================

/**
 * 在单元测试中强制替换全局缓存的 {@link VerdorClient} 单例。
 *
 * @internal
 * @param client - Mock 客户端实例；传入 `null` 清空当前缓存
 */
export function setVerdorClientForTests(client: VerdorClient | null): void {
  cachedClient = client;
  cachedClientRuntime = client ? detectRuntime() : null;
}

/**
 * 重置测试期间注入的客户端单例缓存及模拟运行时覆写。
 *
 * @remarks
 * **仅限单元测试调用，严禁暴露给生产 UI。**
 *
 * @internal
 */
export function resetVerdorClientForTests(): void {
  cachedClient = null;
  cachedClientRuntime = null;
  simulatedRuntimeOverride = null;
  runtimeProfileOverrideForTests = null;
}
