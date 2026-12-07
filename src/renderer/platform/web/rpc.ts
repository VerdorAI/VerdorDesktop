/**
 * `[Renderer]` 纯 Web 适配器的 Connect-Web Transport 构造与 JSON 一元 RPC 请求封装模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部网络传输辅助层（`@internal`），
 * 负责基地址规范化、注入 Bearer 鉴权拦截器的 Connect-Web `Transport` 构建以及
 * 基于 `fetch` 的 Connect Protocol v1 JSON POST 请求调用。
 */

import type { Interceptor, Transport } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import type { ConnectHttpsRemoteConfig } from '@shared/types/index';
import { HUB_RELAY_VIRTUAL_HOST } from './hub-relay-fetch';

// ==============================
// 内部连接端点配置接口（@internal）
// ==============================

/**
 * Connect-Web RPC 调用所需的当前活跃端点与认证上下文。
 *
 * @internal
 */
export interface ConnectEndpointConfig {
  /** 规范化（去除尾部斜杠）后的远端 Connect HTTPS 基础 URL；未连接时为 `null`。 */
  readonly baseUrl: string | null;
  /** 可选 Bearer 鉴权令牌（仅内存持有，不持久化）。 */
  readonly bearerToken: string | null;
  /** 可选自定义 `fetch` 实现，供单元测试或自定义凭据注入使用。 */
  readonly fetchImpl?: typeof globalThis.fetch;
}

// ==============================
// 内部 Transport 与一元 RPC 请求辅助（@internal）
// ==============================

/**
 * 去除远端基础 URL 首尾空白与末尾多余斜杠。
 *
 * @internal
 * @param rawUrl - 原始输入 URL 字符串
 * @returns 规范化后的 URL 字符串
 */
export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

/**
 * 判断目标 URL 是否指向仅存在于 Noise 加密隧道内部的虚拟中继主机 `verdor-relay.internal`。
 *
 * @internal
 */
export function isVirtualRelayUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return (
      hostname === HUB_RELAY_VIRTUAL_HOST ||
      hostname.endsWith(`.${HUB_RELAY_VIRTUAL_HOST}`)
    );
  } catch {
    return rawUrl.toLowerCase().includes(HUB_RELAY_VIRTUAL_HOST);
  }
}

/**
 * 安全解析给定端点应使用的 `fetch` 函数，严防虚拟中继地址回落至普通明网 `globalThis.fetch`。
 *
 * @internal
 * @throws `Error` 当端点未连接、虚拟中继地址缺少专属加密 `fetchImpl` 或环境缺失 `fetch` 时立即抛出
 */
export function resolveEndpointFetcher(
  endpoint: ConnectEndpointConfig,
  targetUrl?: string,
): typeof globalThis.fetch {
  if (!endpoint.baseUrl) {
    throw new Error('当前 Web 客户端尚未连接至远端节点');
  }

  const effectiveUrl = targetUrl ?? endpoint.baseUrl;
  if (isVirtualRelayUrl(effectiveUrl)) {
    if (
      typeof endpoint.fetchImpl !== 'function' ||
      endpoint.fetchImpl === globalThis.fetch
    ) {
      throw new Error('连接已关闭：加密中继通道不可用，已阻止向普通网络回落请求');
    }
    return endpoint.fetchImpl;
  }

  const fetcher = endpoint.fetchImpl ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new Error('当前运行环境缺少 fetch API，无法发起 Connect-Web RPC 请求');
  }
  return fetcher;
}

/**
 * 创建携带 Bearer Authorization 拦截器的 Connect-Web 传输实例。
 *
 * @internal
 * @param config - Connect HTTPS 远程节点连接配置
 * @param fetchImpl - 可选注入的 `fetch` 实现
 * @returns 基于 JSON 编码的 Connect-Web {@link Transport} 实例
 */
export function createAuthTransport(
  config: ConnectHttpsRemoteConfig,
  fetchImpl?: typeof globalThis.fetch,
): Transport {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (
    isVirtualRelayUrl(baseUrl) &&
    (typeof fetchImpl !== 'function' || fetchImpl === globalThis.fetch)
  ) {
    throw new Error('连接已关闭：加密中继通道不可用，已阻止向普通网络回落请求');
  }
  const token = config.bearerToken;

  const authInterceptor: Interceptor = (next) => async (req) => {
    if (token) {
      req.header.set('Authorization', `Bearer ${token}`);
    }
    return next(req);
  };

  return createConnectTransport({
    baseUrl,
    useBinaryFormat: false,
    interceptors: [authInterceptor],
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

/**
 * 发起单次 Connect Protocol v1 JSON 一元（Unary）RPC 请求。
 *
 * @remarks
 * 当 `endpoint.baseUrl` 为空（尚未连接）、虚拟中继端点缺少加密 `fetchImpl`、
 * 运行环境缺失 `fetch` 函数或服务端返回非 2xx HTTP 状态码时，抛出带上下文说明的 `Error`。
 *
 * @internal
 * @typeParam TReq - 请求体对象类型
 * @typeParam TRes - 期望响应 JSON 类型
 * @param endpoint - 当前活跃 Connect 端点与认证配置
 * @param service - 完整 Protobuf 服务名（如 `'verdor.core.v1.SessionService'`）
 * @param method - RPC 方法名（如 `'CreateSession'`）
 * @param payload - 请求载荷对象
 * @returns 解析后的 JSON 响应对象
 */
export async function invokeConnectUnary<TReq extends object, TRes>(
  endpoint: ConnectEndpointConfig,
  service: string,
  method: string,
  payload: TReq,
): Promise<TRes> {
  if (!endpoint.baseUrl) {
    throw new Error('当前 Web 客户端尚未连接至远端 Connect HTTPS Daemon 节点');
  }

  const targetUrl = `${endpoint.baseUrl}/${service}/${method}`;
  const fetcher = resolveEndpointFetcher(endpoint, targetUrl);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
  };
  if (endpoint.bearerToken) {
    headers.Authorization = `Bearer ${endpoint.bearerToken}`;
  }

  const response = await fetcher(targetUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `Connect RPC ${service}/${method} 失败 (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  return (await response.json()) as TRes;
}
