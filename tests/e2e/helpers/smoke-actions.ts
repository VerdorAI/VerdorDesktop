/**
 * 提供 E2E 场景共用的隔离守护进程启停、UI 远端连接交互与 Chromium 性能/动效探针辅助。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `e2e` 层），封装 `electron-smoke.e2e.ts` 与
 * `web-static.e2e.ts` 中可复用的进程管理、表单提交与浏览器内探针脚本，保持原有
 * DOM 选择器、超时配置与指标采集逻辑不变。
 *
 * ## 核心导出
 *
 * - 隔离守护进程管理：{@link IsolatedPersistentDaemon}、{@link startIsolatedPersistentDaemon}、
 *   {@link stopChildProcess}；
 * - 通用 UI 操作与探针：{@link connectRemoteViaForm}、{@link installE2eMotionObserver}、
 *   {@link measureVirtualScrollSweep}、{@link VirtualScrollMetrics}。
 *
 * @packageDocumentation
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readEndpointRecord } from '../../../src/main/daemon/locator';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { buildSanitizedChildEnv, getFreePort, waitFor, type CdpPageClient } from './cdp-electron';

// ==============================
// 导出隔离守护进程启停类型与工具
// ==============================

/**
 * 在隔离 `$HOME` 下运行的常驻 `VerdorDaemon` 测试实例描述。
 */
export interface IsolatedPersistentDaemon {
  /** 隔离的临时 HOME 目录路径（位于 `/tmp` 下以保证 UDS 路径长度低于 100 字节）。 */
  isolatedHome: string;

  /** 对应的 Verdor 运行时根目录（`<isolatedHome>/.verdor`），供 `VERDOR_HOME` 透传对齐。 */
  verdorHome: string;

  /** Direct TLS 监听端口。 */
  directPort: number;

  /** 守护进程子进程句柄。 */
  proc: ChildProcess;

  /** 由守护进程写入 `endpoint.json` 的真实 PID。 */
  pid: number;

  /** 守护进程本次启动生成的 `daemon_epoch`。 */
  daemonEpoch: string;
}

/**
 * 在 `/tmp` 短路径隔离环境下初始化 Direct TLS 配置并启动常驻 `VerdorDaemon`。
 *
 * @param daemonBin - `verdor` 可执行文件绝对路径
 * @param bearerToken - 写入 `auth.json` 的 Direct TLS Bearer 认证令牌
 * @returns 已完成就绪探测并读取到 `endpoint.json` 的 {@link IsolatedPersistentDaemon}
 * @throws 当子进程提前退出或 12 秒内未生成 `endpoint.json` 时抛出异常
 */
export async function startIsolatedPersistentDaemon(
  daemonBin: string,
  bearerToken: string,
): Promise<IsolatedPersistentDaemon> {
  // 使用 /tmp 短路径确保 <home>/.verdor/daemon/d-<hosthash>.sock.tmp.<pid> 低于 100 字节上限
  const isolatedHome = fs.mkdtempSync('/tmp/zd-e2e-');
  fs.chmodSync(isolatedHome, 0o700);

  const directPort = await getFreePort();
  const paths = resolveVerdorPaths({ homeDir: isolatedHome });
  fs.mkdirSync(paths.daemonDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(paths.verdorRootDir, 0o700);
  fs.chmodSync(paths.daemonDir, 0o700);

  const settingsFile = path.join(paths.daemonDir, 'settings.json');
  const authFile = path.join(paths.daemonDir, 'auth.json');
  fs.writeFileSync(
    settingsFile,
    `${JSON.stringify({ direct: { enabled: true, listen_addr: `127.0.0.1:${directPort}` } }, null, 2)}\n`,
    { mode: 0o600 },
  );
  fs.chmodSync(settingsFile, 0o600);

  fs.writeFileSync(
    authFile,
    `${JSON.stringify({ direct: { bearer_token: bearerToken } }, null, 2)}\n`,
    { mode: 0o600 },
  );
  fs.chmodSync(authFile, 0o600);

  let daemonStderr = '';
  const proc = spawn(
    daemonBin,
    ['daemon', '--foreground', '--home', isolatedHome],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: buildSanitizedChildEnv({ HOME: isolatedHome }),
    },
  );
  proc.stderr?.on('data', (chunk: Buffer) => {
    daemonStderr += chunk.toString('utf8');
  });

  const endpoint = await waitFor(
    () => {
      if (proc.exitCode !== null) {
        throw new Error(
          `Persistent VerdorDaemon exited early (code=${proc.exitCode}): ${daemonStderr}`,
        );
      }
      return readEndpointRecord(paths.endpointFile);
    },
    12_000,
    80,
    'isolated VerdorDaemon endpoint.json',
  );

  return {
    isolatedHome,
    verdorHome: paths.verdorRootDir,
    directPort,
    proc,
    pid: endpoint.pid,
    daemonEpoch: endpoint.daemon_epoch,
  };
}

/**
 * 优雅终止指定子进程，超过宽限时间后发送 `SIGKILL` 强制退出。
 *
 * @param proc - 目标 Node 子进程实例；为空或已退出时直接返回
 * @param timeoutMs - 等待 `SIGTERM` 退出的毫秒数，默认 `4000`
 */
export async function stopChildProcess(
  proc: ChildProcess | null,
  timeoutMs = 4_000,
): Promise<void> {
  if (!proc || proc.exitCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // 忽略已退出进程抛出的错误
      }
      resolve();
    }, timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

// ==============================
// 导出页面交互与浏览器内探针辅助
// ==============================

/**
 * 通过连接页面「新建远端配置」表单填入 Connect-Web 地址与令牌并完成连接导航。
 *
 * @remarks
 * 使用原生 `HTMLInputElement.prototype.value` setter 触发 React 受控输入 `input` 事件，
 * 并在提交后等待 `[data-slot="workbench-shell"]` 挂载完成。
 *
 * @param page - 目标 CDP 页面客户端
 * @param connectUrl - 远端 Connect-Web 服务基址
 * @param bearerToken - 填入表单的认证令牌
 * @param waitLabel - 等待工作台挂载的诊断标签
 */
export async function connectRemoteViaForm(
  page: CdpPageClient,
  connectUrl: string,
  bearerToken: string,
  waitLabel = 'WorkbenchShell after Connect-Web handshake',
): Promise<void> {
  await page.evalJs(`
    const btn = Array.from(document.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('新建远端配置'),
    );
    if (!btn) throw new Error('Missing 新建远端配置 button');
    btn.click();
  `);

  await waitFor(
    () =>
      page.evalJs<boolean>(
        `return Boolean(document.querySelector('input[type="url"][placeholder="https://daemon.example.com:7443"]'));`,
      ),
    5_000,
    60,
    'Connect HTTPS url input',
  );

  await page.evalJs(`
    const setNativeValue = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // Hub 授权中心也有 URL 输入框，仅填写直连 Daemon 的地址。
    const urlInput = document.querySelector('input[type="url"][placeholder="https://daemon.example.com:7443"]');
    const tokenInput = document.querySelector('input[type="password"]');
    if (!urlInput || !tokenInput) throw new Error('Missing Connect form inputs');
    setNativeValue(urlInput, ${JSON.stringify(connectUrl)});
    setNativeValue(tokenInput, ${JSON.stringify(bearerToken)});
  `);

  await page.evalJs(`
    const submit = Array.from(document.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('保存并连接'),
    );
    if (!submit) throw new Error('Missing 保存并连接 button');
    submit.click();
  `);

  await waitFor(
    () =>
      page.evalJs<boolean>(
        `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
      ),
    10_000,
    80,
    waitLabel,
  );
}

/**
 * 1,000 条历史消息虚拟滚动压测采样结果。
 */
export interface VirtualScrollMetrics {
  /** 单次滚动步进等待两帧 `rAF` 期间观测到的最大耗时（毫秒）。 */
  maxFrameDeltaMs: number;

  /** 滚动期间 `PerformanceObserver` 捕获的大于 50ms 的长任务数量。 */
  sustainedLongTasksOver50ms: number;

  /** 滚动过程中错误出现入场模糊或半透明过渡态的次数（预期为 `0`）。 */
  enteringDuringScroll: number;

  /** 滚动全程同时挂载在 DOM 中的最大 `[data-slot="message-turn"]` 数量。 */
  maxRenderedTurnsDuringScroll: number;

  /** 滚动扫掠过程累计覆盖的独立虚拟项 `data-index` 数量。 */
  distinctIndicesSeen: number;
}

/**
 * 在 Chromium 内对 `[data-slot="virtual-list"]` 执行多停靠点滚动并采集长任务与虚拟化指标。
 *
 * @param page - 目标 CDP 页面客户端
 * @returns 滚动全程采集的 {@link VirtualScrollMetrics} 性能与 DOM 指标
 */
export async function measureVirtualScrollSweep(
  page: CdpPageClient,
): Promise<VirtualScrollMetrics> {
  return page.evalJs<VirtualScrollMetrics>(`
    const vl = document.querySelector('[data-slot="flow-timeline-viewport"], [data-slot="virtual-list"]');
    const longTaskDurations = [];
    let observer = null;
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            longTaskDurations.push(entry.duration);
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
      } catch {}
    }

    const maxScroll = Math.max(0, vl.scrollHeight - vl.clientHeight);
    const stops = [0, 0.15, 0.35, 0.55, 0.75, 0.9, 1.0, 0.4, 0.05];
    let maxDelta = 0;
    let enteringSeen = 0;
    let maxTurns = 0;
    const indicesSeen = new Set();

    for (const ratio of stops) {
      const t0 = performance.now();
      vl.scrollTop = Math.round(maxScroll * ratio);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const dt = performance.now() - t0;
      if (dt > maxDelta) maxDelta = dt;
      const timelineItems = document.querySelectorAll(
        '[data-slot="timeline-step"], [data-slot="git-timeline-item"], [role="listitem"]',
      );
      for (const el of timelineItems) {
        const cs = getComputedStyle(el);
        if (cs.filter !== 'none' || Number.parseFloat(cs.opacity) < 0.99) {
          enteringSeen += 1;
        }
      }
      const turns = document.querySelectorAll(
        '[data-slot="flow-timeline-block"] [data-block-kind="user_message"], [data-slot="message-turn"]',
      ).length;
      if (turns > maxTurns) maxTurns = turns;
      document.querySelectorAll('[data-flow-block-key], [data-index]').forEach((el) => {
        indicesSeen.add(el.getAttribute('data-flow-block-key') ?? el.getAttribute('data-index'));
      });
    }

    observer?.disconnect();
    return {
      maxFrameDeltaMs: Math.round(maxDelta * 10) / 10,
      sustainedLongTasksOver50ms: longTaskDurations.filter((d) => d > 50).length,
      enteringDuringScroll: enteringSeen,
      maxRenderedTurnsDuringScroll: maxTurns,
      distinctIndicesSeen: indicesSeen.size,
    };
  `);
}

/**
 * 在页面内安装 `MutationObserver`，记录 `motion/react` 驱动的时间轴入场与 `DiffFlipCounter` 瞬态翻页动效。
 *
 * @param page - 目标 CDP 页面客户端
 */
export async function installE2eMotionObserver(page: CdpPageClient): Promise<void> {
  await page.evalJs(`
    window.__e2eMotionLog = {
      sawTimelineEnter: false,
      sawDiffFlipTransition: false,
    };
    const scanNode = (node) => {
      if (!(node instanceof Element)) return;
      const all = [node, ...node.querySelectorAll('*')];
      for (const el of all) {
        const slot = el.getAttribute('data-slot');
        const inlineStyle = el.getAttribute('style') || '';
        const hasNonZeroBlur = /blur\\((?!0(?:px)?\\))[^)]+\\)/i.test(inlineStyle);
        const opacityMatch = inlineStyle.match(/opacity\\s*:\\s*([0-9.]+)/i);
        const hasSubUnityOpacity = opacityMatch ? Number.parseFloat(opacityMatch[1]) < 0.99 : false;
        const hasNonZeroTranslate = /translate(?:Y|3d)\\((?!0(?:px)?[,)])[^)]+\\)/i.test(inlineStyle);

        if (
          (slot === 'timeline-step' || slot === 'git-timeline-item') &&
          (hasNonZeroBlur || hasSubUnityOpacity || hasNonZeroTranslate)
        ) {
          window.__e2eMotionLog.sawTimelineEnter = true;
        }
        if (el.classList.contains('st-item') && el.getAttribute('data-reveal') === 'hidden') {
          window.__e2eMotionLog.sawTimelineEnter = true;
        }
        if (el.classList.contains('flip-slot') && el.querySelectorAll('.flip-num').length > 1) {
          window.__e2eMotionLog.sawDiffFlipTransition = true;
        }
        if (
          el.classList.contains('flip-num') &&
          (hasNonZeroBlur || hasSubUnityOpacity || hasNonZeroTranslate)
        ) {
          window.__e2eMotionLog.sawDiffFlipTransition = true;
        }
      }
    };
    window.__e2eObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof Element) {
          scanNode(m.target);
        }
        for (const added of m.addedNodes) {
          scanNode(added);
        }
      }
    });
    window.__e2eObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'data-reveal'],
    });
  `);
}
