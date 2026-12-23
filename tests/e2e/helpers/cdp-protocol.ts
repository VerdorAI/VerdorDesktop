/**
 * 提供 E2E 测试共用的异步等待原语与 Chrome DevTools Protocol (CDP) WebSocket 客户端。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `e2e` 层），使用 Node 22+ 内置 `WebSocket`
 * 直接与 Electron / Chromium 调试端口通信，避免引入额外浏览器驱动依赖。
 *
 * ## 核心导出
 *
 * - {@link getFreePort}、{@link sleep}、{@link waitFor}：端口分配与轮询等待原语；
 * - {@link CdpPageClient}：页面级 CDP 会话，支持 `Runtime.evaluate`、视口模拟与重载等待；
 * - {@link ConsoleEntry}、{@link PageExceptionEntry}：页面控制台与未捕获异常记录结构。
 *
 * ## 资源清理
 *
 * 使用 {@link CdpPageClient.connect} 建立调试会话后，应在 `afterAll` 或 `finally` 中
 * 调用 {@link CdpPageClient.close} 关闭 WebSocket 连接。
 *
 * @packageDocumentation
 */

import net from 'node:net';

// ==============================
// 导出通用网络与轮询原语
// ==============================

/**
 * 申请一个本机 `127.0.0.1` 临时可用的空闲 TCP 端口号。
 *
 * @returns 可用的回环 TCP 端口号
 * @throws 当无法分配或读取绑定端口时拒绝并抛出错误
 */
export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to allocate free TCP port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

/**
 * 延迟指定的毫秒数后完成 Promise。
 *
 * @param ms - 等待时长（毫秒）
 * @returns 延时完成后兑现的空 Promise
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 在超时上限内周期性轮询条件函数，直到返回非假值结果或超时抛出异常。
 *
 * @typeParam T - 条件满足时返回的结果类型
 * @param fn - 每次轮询执行的检查回调；返回 `null`、`undefined` 或 `false` 表示继续等待
 * @param timeoutMs - 超时时间（毫秒）
 * @param intervalMs - 轮询步进间隔（毫秒），默认 `80`
 * @param label - 超时异常提示中的等待目标描述，默认 `'condition'`
 * @returns 首个满足条件的非空非 `false` 返回值
 * @throws 当等待超时仍未就绪时抛出含 `label` 与末次异常信息的错误
 */
export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs: number,
  intervalMs = 80,
  label = 'condition',
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result !== null && result !== undefined && result !== false) {
        return result;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Timed out waiting for ${label} after ${timeoutMs}ms${lastErr ? `: ${(lastErr as Error).message}` : ''}`,
  );
}

// ==============================
// 导出 CDP 页面调试客户端与记录类型
// ==============================

/**
 * CDP 捕获的浏览器控制台日志条目。
 */
export interface ConsoleEntry {
  /** 日志级别类型（如 `'log'`、`'warn'`、`'error'`）。 */
  type: string;

  /** 拼接后的控制台文本内容。 */
  text: string;
}

/**
 * CDP 捕获的页面未捕获运行时异常条目。
 */
export interface PageExceptionEntry {
  /** 异常概要文本。 */
  text: string;

  /** 异常堆栈或详细描述信息。 */
  description: string;
}

/**
 * 基于 Node 原生 `WebSocket` 的最小 Chrome DevTools Protocol (CDP) 页面客户端。
 *
 * @remarks
 * 连接建立时自动启用 `Runtime`、`Page` 与 `DOM` 域事件，并持续记录控制台日志及
 * 未捕获页面异常，供 E2E 断言验证零控制台报错与零白屏异常。
 */
export class CdpPageClient {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCdpCommand>();
  private readonly loadResolvers: Array<() => void> = [];

  /** 自连接建立起累计采集的控制台输出条目列表。 */
  public readonly consoleEntries: ConsoleEntry[] = [];

  /** 自连接建立起累计采集的未捕获页面异常列表。 */
  public readonly exceptions: PageExceptionEntry[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('close', () => {
      const pending = Array.from(this.pending.values());
      this.pending.clear();
      for (const entry of pending) {
        entry.reject(new Error('CDP WebSocket closed before command completed'));
      }
    });
    this.ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error && typeof msg.error === 'object') {
          const errObj = msg.error as { message?: string };
          entry.reject(new Error(errObj.message || 'CDP command failed'));
        } else {
          entry.resolve((msg.result as Record<string, unknown>) ?? {});
        }
        return;
      }

      const method = msg.method;
      const params = (msg.params as Record<string, unknown>) ?? {};
      if (method === 'Page.loadEventFired') {
        const resolvers = this.loadResolvers.splice(0, this.loadResolvers.length);
        for (const r of resolvers) r();
      } else if (method === 'Runtime.exceptionThrown') {
        const details = (params.exceptionDetails as Record<string, unknown>) ?? {};
        const exc = (details.exception as Record<string, unknown>) ?? {};
        this.exceptions.push({
          text: String(details.text ?? 'Uncaught exception'),
          description: String(exc.description ?? exc.value ?? details.text ?? ''),
        });
      } else if (method === 'Runtime.consoleAPICalled') {
        const args = Array.isArray(params.args) ? params.args : [];
        const text = args
          .map((arg) => {
            const rec = arg as Record<string, unknown>;
            if (typeof rec.value === 'string') return rec.value;
            if (rec.value !== undefined) return JSON.stringify(rec.value);
            return String(rec.description ?? rec.type ?? '');
          })
          .join(' ');
        this.consoleEntries.push({
          type: String(params.type ?? 'log'),
          text,
        });
      }
    });
  }

  /**
   * 连接到指定页面目标的 CDP WebSocket 端点并启用核心调试域。
   *
   * @param wsUrl - 目标页签的 `webSocketDebuggerUrl`
   * @returns 已初始化完成、可直接执行命令的 {@link CdpPageClient} 实例
   * @throws 当 10 秒内未能建立连接或握手出错时抛出异常
   */
  public static async connect(wsUrl: string): Promise<CdpPageClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP WebSocket timeout: ${wsUrl}`)), 10_000);
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        'error',
        (ev) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket error: ${String(ev)}`));
        },
        { once: true },
      );
    });

    const client = new CdpPageClient(ws);
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('DOM.enable');
    return client;
  }

  /**
   * 向底层 CDP 会话发送原始指令并等待响应载荷。
   *
   * @param method - CDP 协议方法名（如 `'Runtime.evaluate'`）
   * @param params - 协议参数对象，默认为空对象
   * @returns 协议响应的 `result` 字段映射
   */
  public send(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (reason) => {
          clearTimeout(timer);
          reject(reason);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /**
   * 在目标页面上下文中以异步 IIFE 方式求值脚本并按值返回序列化结果。
   *
   * @typeParam T - 期望的返回数据类型
   * @param expression - 作为异步函数体执行的 JavaScript 源码片段
   * @returns 求值后的纯 JSON 可序列化返回值
   * @throws 当页面脚本抛出未捕获或同步异常时抛出描述错误
   */
  public async evalJs<T = unknown>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const details = res.exceptionDetails as Record<string, unknown>;
      const exc = (details.exception as Record<string, unknown>) ?? {};
      throw new Error(
        `Page evaluation threw: ${String(exc.description ?? exc.value ?? details.text ?? 'unknown')}`,
      );
    }
    const result = (res.result as Record<string, unknown>) ?? {};
    return result.value as T;
  }

  /**
   * 通过 CDP 设备指标覆盖调整当前页面可视区尺寸。
   *
   * @param width - 视口宽度（CSS 像素）
   * @param height - 视口高度（CSS 像素）
   */
  public async setViewport(width: number, height: number): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: false,
    });
  }

  /**
   * 触发页面刷新并等待下一个 `Page.loadEventFired` 生命周期事件到达。
   *
   * @param ignoreCache - 是否绕过浏览器缓存强制重新加载，默认 `false`
   * @throws 当 15 秒内未收到 `Page.loadEventFired` 事件时超时抛出异常
   */
  public async reload(ignoreCache = false): Promise<void> {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for Page.loadEventFired')), 15_000);
      this.loadResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    await this.send('Page.reload', { ignoreCache });
    await loaded;
  }

  /**
   * 关闭 CDP WebSocket 连接（幂等且吞除关闭阶段连接已断开导致的异常）。
   */
  public close(): void {
    try {
      this.ws.close();
    } catch {
      // 忽略底层 socket 已关闭时的重复关闭异常
    }
  }
}

// ==============================
// 私有挂起指令状态类型
// ==============================

// 在途 CDP 指令回调挂起条目，按自增消息 id 索引
interface PendingCdpCommand {
  resolve: (value: Record<string, unknown>) => void; // 指令成功响应回调
  reject: (err: Error) => void;                      // 指令返回协议错误时的拒绝回调
}
