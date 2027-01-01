/**
 * `[Main]` 开发与测试直启 VerdorDesktop 的运行时硬隔离上下文解析与在线 `~/.verdor/` 护栏模块。
 *
 * @remarks
 * 对应 `design/0058`：
 * - 打包态（`isPackaged === true`）默认保持生产根 `~/.verdor/` 与系统 `verdor://` 协议注册；
 * - 非打包开发/测试直启（`isPackaged === false`）默认隔离落盘于 `<userData>/verdor-runtime/`，
 *   支持 `--verdor-home` / `VERDOR_HOME` 与 `--verdor-runtime-scope=project` / `VERDOR_RUNTIME_SCOPE=project`；
 * - 严禁在未显式声明 `VERDOR_ALLOW_LIVE_RUNTIME=1` 时触碰宿主机真实 `~/.verdor/`（黑名单权威源为
 *   `os.userInfo().homedir/.verdor`，绝不误杀 E2E 覆写的临时 `HOME`），同时无条件拒绝 `/`、`C:\` 与真实 `HOME`。
 */

import os from 'node:os';
import path from 'node:path';
import { canonicalPathForHash } from '../daemon/paths';

// ==============================
// 导出隔离上下文类型、专用错误类与解析入口
// ==============================

/** `[Main]` 桌面运行态档位：生产态或开发/测试硬隔离态。 */
export type DesktopRuntimeProfile = 'production' | 'isolated';

/** `[Main]` 开发/测试隔离态根目录来源作用域。 */
export type IsolatedRuntimeScope = 'userData' | 'project' | 'custom';

/** `[Main]` 测试子进程启动前需从宿主机环境剥离的 6 个 Verdor 隔离变量集合。 */
export const VERDOR_ISOLATION_ENV_KEYS = [
  'VERDOR_HOME',
  'VERDOR_RUNTIME_SCOPE',
  'VERDOR_PROJECT_ROOT',
  'VERDOR_ALLOW_LIVE_RUNTIME',
  'VERDOR_REGISTER_PROTOCOL_IN_DEV',
  'VERDOR_ISOLATED_SKIP_DEV_REPO_BIN',
] as const;

/**
 * `[Main]` 隔离态安全护栏触发时抛出的专用错误类。
 *
 * @remarks
 * 区别于普通的“未找到本地二进制”信号，调用方（如 `DesktopUpdaterService.safeResolveLocalBinary()`）
 * 必须透传本异常而不得静默吞为 `null` 触发意外联网下载。
 */
export class IsolatedRuntimeGuardError extends Error {
  public readonly code = 'VERDOR_ISOLATED_RUNTIME_GUARD';

  constructor(message: string) {
    super(message);
    this.name = 'IsolatedRuntimeGuardError';
  }
}

/** `[Main]` 桌面主进程启动期冻结的运行时隔离上下文。 */
export interface DesktopRuntimeContext {
  /** 当前运行态档位：打包态默认 `'production'`，非打包开发/测试态默认 `'isolated'`。 */
  readonly profile: DesktopRuntimeProfile;
  /** 隔离根来源（仅 `profile === 'isolated'` 时生效）。 */
  readonly scope: IsolatedRuntimeScope | null;
  /** 最终生效的 Verdor 运行时根目录（生产态为 `~/.verdor`，隔离态为独立绝对路径）。 */
  readonly verdorRootDir: string;
  /** 宿主机真实线上 `~/.verdor` 规范路径黑名单（权威来源为 `os.userInfo().homedir/.verdor`；开发态显式设置 `VERDOR_ALLOW_LIVE_RUNTIME=1` 时置空放行）。 */
  readonly forbiddenLiveVerdorRoots: readonly string[];
  /** 是否允许在当前实例注册系统 `verdor://` 协议。 */
  readonly allowDeepLinkProtocolRegistration: boolean;
  /** 若需调整 Electron `userData`（如 `project`/`custom` 作用域且未传 `--user-data-dir`），返回目标路径。 */
  readonly electronUserDataOverride: string | null;
}

/** `[Main]` {@link resolveDesktopRuntimeContext} 可选依赖注入参数（便于单测表驱动）。 */
export interface ResolveDesktopRuntimeContextOptions {
  readonly isPackaged?: boolean;
  readonly argv?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly currentUserDataDir?: string;
  readonly cwd?: string;
  /** 可选覆盖宿主机真实用户主目录（权威黑名单来源；未传时取 `os.userInfo().homedir`）。 */
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
}

/**
 * `[Main]` 解析宿主机真实线上 `~/.verdor` 规范路径黑名单（权威来源为 `os.userInfo().homedir/.verdor`）。
 */
export function resolveForbiddenLiveVerdorRoots(options?: {
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
}): readonly string[] {
  const platform = options?.platform ?? process.platform;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const authoritativeHome = resolveAuthoritativeHomeDir(options?.homeDir);
  if (!authoritativeHome) {
    return [];
  }
  const liveRoot = pathMod.join(authoritativeHome, '.verdor');
  const canonical = canonicalPathForHash(liveRoot, platform);
  return canonical ? [canonical] : [];
}

/**
 * `[Main]` 判断候选路径是否落入任一禁止根内部、与之相等或将其包含在内（支持符号链接穿透检测）。
 */
export function isPathInForbiddenRoots(
  candidatePath: string,
  forbiddenRoots: readonly string[],
  options?: { readonly platform?: NodeJS.Platform; readonly allowParentOverlap?: boolean },
): boolean {
  if (!candidatePath?.trim() || forbiddenRoots.length === 0) {
    return false;
  }
  const platform = options?.platform ?? process.platform;
  const sep = platform === 'win32' ? '\\' : '/';
  const canonicalCandidate = canonicalPathForHash(candidatePath, platform);
  if (!canonicalCandidate) {
    return false;
  }

  for (const rawForbidden of forbiddenRoots) {
    const forbidden = canonicalPathForHash(rawForbidden, platform);
    if (!forbidden) {
      continue;
    }
    if (canonicalCandidate === forbidden) {
      return true;
    }
    const forbiddenPrefix = forbidden.endsWith(sep) ? forbidden : `${forbidden}${sep}`;
    if (canonicalCandidate.startsWith(forbiddenPrefix)) {
      return true;
    }
    if (options?.allowParentOverlap) {
      const candidatePrefix = canonicalCandidate.endsWith(sep)
        ? canonicalCandidate
        : `${canonicalCandidate}${sep}`;
      if (forbidden.startsWith(candidatePrefix)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * `[Main]` 在 Electron 主进程启动最早期解析并校验当前实例的运行时隔离上下文（零写盘）。
 *
 * @throws {@link IsolatedRuntimeGuardError} 当非打包态误指向线上 `~/.verdor/`、危险根或非法路径时抛出
 */
export function resolveDesktopRuntimeContext(
  options: ResolveDesktopRuntimeContextOptions = {},
): DesktopRuntimeContext {
  const platform = options.platform ?? process.platform;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const argv = options.argv ?? process.argv;
  const env = options.env ?? process.env;
  const isPackaged = options.isPackaged ?? false;
  const cwd = options.cwd ?? process.cwd();
  const authoritativeHome = resolveAuthoritativeHomeDir(options.homeDir);
  const forbiddenLiveVerdorRoots = resolveForbiddenLiveVerdorRoots({
    homeDir: authoritativeHome,
    platform,
  });

  const cliVerdorHome = readCliOption(argv, '--verdor-home');
  const cliScope = readCliOption(argv, '--verdor-runtime-scope');
  const hasCliUserDataDir = hasCliOption(argv, '--user-data-dir');
  const explicitVerdorHome = (cliVerdorHome || env.VERDOR_HOME || '').trim();

  if (isPackaged) {
    const verdorRootDir = explicitVerdorHome
      ? resolvePathForPlatform(explicitVerdorHome, cwd, platform)
      : pathMod.join(authoritativeHome, '.verdor');
    return {
      profile: 'production',
      scope: null,
      verdorRootDir,
      forbiddenLiveVerdorRoots,
      allowDeepLinkProtocolRegistration: true,
      electronUserDataOverride: null,
    };
  }

  // 非打包开发/测试态：按 --verdor-home/VERDOR_HOME -> scope=project -> 默认 <userData>/verdor-runtime 解析
  let scope: IsolatedRuntimeScope;
  let verdorRootDir: string;

  if (explicitVerdorHome) {
    scope = 'custom';
    verdorRootDir = resolvePathForPlatform(explicitVerdorHome, cwd, platform);
  } else {
    const rawScope = (cliScope || env.VERDOR_RUNTIME_SCOPE || '').trim().toLowerCase();
    if (rawScope === 'project') {
      scope = 'project';
      const projectRootRaw = (env.VERDOR_PROJECT_ROOT || '').trim() || cwd;
      const projectRoot = resolvePathForPlatform(projectRootRaw, cwd, platform);
      verdorRootDir = pathMod.join(projectRoot, '.verdor-runtime');
    } else if (rawScope === '' || rawScope === 'userdata') {
      scope = 'userData';
      const baseUserData = options.currentUserDataDir?.trim()
        ? resolvePathForPlatform(options.currentUserDataDir.trim(), cwd, platform)
        : pathMod.join(os.tmpdir(), 'verdor-desktop-dev');
      verdorRootDir = pathMod.join(baseUserData, 'verdor-runtime');
    } else {
      throw new IsolatedRuntimeGuardError(
        `非法的 VERDOR_RUNTIME_SCOPE="${rawScope}"，仅支持 "userData" 或 "project"。`,
      );
    }
  }

  const canonicalTarget = canonicalPathForHash(verdorRootDir, platform);
  const canonicalHome = authoritativeHome
    ? canonicalPathForHash(authoritativeHome, platform)
    : '';

  // 无条件拒绝危险根（文件系统根目录 /、C:\ 及宿主机真实 HOME 本身）
  if (
    isFilesystemRoot(canonicalTarget, platform) ||
    (canonicalHome && canonicalTarget === canonicalHome)
  ) {
    throw new IsolatedRuntimeGuardError(
      `开发/测试模式拒绝将危险路径作为运行时根目录: ${verdorRootDir}`,
    );
  }

  const allowLiveRuntime = (env.VERDOR_ALLOW_LIVE_RUNTIME || '').trim() === '1';
  const targetsLiveRoot = isPathInForbiddenRoots(verdorRootDir, forbiddenLiveVerdorRoots, {
    platform,
    allowParentOverlap: true,
  });
  if (!allowLiveRuntime && targetsLiveRoot) {
    throw new IsolatedRuntimeGuardError(
      `开发/测试模式禁止复用线上 ~/.verdor 运行时（解析结果: ${verdorRootDir}）；请移除 VERDOR_HOME 使用默认隔离目录，或显式设置 VERDOR_ALLOW_LIVE_RUNTIME=1 确认风险。`,
    );
  }

  // 仅当同时满足「显式指向线上根」与「显式确认 VERDOR_ALLOW_LIVE_RUNTIME=1」时才放行下游线上护栏，
  // 防止终端残留环境变量把默认隔离启动的护栏静默清空。
  const allowLiveForTarget = allowLiveRuntime && targetsLiveRoot;

  // 直连线上 ~/.verdor 且未传 --user-data-dir 时，严禁向生产 ~/.verdor/electron-user-data 倾倒 Chromium 缓存，
  // 统一落入临时目录，避免污染生产目录结构。
  const electronUserDataOverride = hasCliUserDataDir
    ? null
    : allowLiveForTarget
      ? pathMod.join(os.tmpdir(), 'verdor-desktop-dev-live-userdata')
      : scope === 'project' || scope === 'custom'
        ? pathMod.join(verdorRootDir, 'electron-user-data')
        : null;

  const allowDeepLinkProtocolRegistration =
    (env.VERDOR_REGISTER_PROTOCOL_IN_DEV || '').trim() === '1';

  return {
    profile: 'isolated',
    scope,
    verdorRootDir,
    forbiddenLiveVerdorRoots: allowLiveForTarget ? [] : forbiddenLiveVerdorRoots,
    allowDeepLinkProtocolRegistration,
    electronUserDataOverride,
  };
}

// ==============================
// 私有命令行与安全路径辅助
// ==============================

function resolveAuthoritativeHomeDir(override?: string): string {
  if (override?.trim()) {
    return override.trim();
  }
  try {
    const info = os.userInfo();
    if (info?.homedir?.trim()) {
      return info.homedir.trim();
    }
  } catch {
    // 某些受限容器无 /etc/passwd 记录时回退 os.homedir()
  }
  return os.homedir();
}

function readCliOption(argv: readonly string[], flagName: string): string | null {
  const prefix = `${flagName}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      break;
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
    if (arg === flagName && i + 1 < argv.length) {
      return argv[i + 1] ?? '';
    }
  }
  return null;
}

function hasCliOption(argv: readonly string[], flagName: string): boolean {
  const prefix = `${flagName}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      break;
    }
    if (arg === flagName || arg.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function resolvePathForPlatform(raw: string, cwd: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    return path.win32.resolve(cwd, raw);
  }
  return path.posix.resolve(cwd, raw);
}

function isFilesystemRoot(canonicalPath: string, platform: NodeJS.Platform): boolean {
  if (!canonicalPath) {
    return true;
  }
  if (platform === 'win32') {
    return /^[a-z]:\\?$/.test(canonicalPath) || canonicalPath === '\\\\';
  }
  return canonicalPath === '/';
}
