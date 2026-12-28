/**
 * `[Main]` 本机桌面应用发现、安全黑名单过滤与无 Shell 注入启动器（`design/0062`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，用于支撑智能体自主发现并启动本机已安装桌面软件（`verdor_computer_open_app`）
 * 以及对任意软件标识执行统一安全黑名单校验（严禁启动或操作 Verdor 自身、浏览器、终端、密码管理器、
 * 系统安全/设置面板与远程桌面工具）。全部系统拉起命令均采用 `execFile` / `spawn(..., { shell: false })`，
 * 彻底杜绝命令行注入。
 */

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeComputerAppId } from '../../shared/types/computer';

const execFileAsync = promisify(execFile);

// ==============================
// 导出应用发现与安全启动契约
// ==============================

/** 本机已发现的可启动桌面应用条目。 */
export interface InstalledDesktopApp {
  /** 归一化后的稳定软件标识（macOS Bundle ID、Linux `.desktop` ID、Windows AppID）。 */
  readonly appId: string;
  /** 用户可读的应用显示名。 */
  readonly displayName: string;
  /** 额外匹配别名（如本地化名称、Bundle 目录名或 `StartupWMClass`）。 */
  readonly aliases: readonly string[];
  /** 平台原生拉起目标（macOS `.app` 路径、Linux `.desktop` 路径或 ID、Windows AppUserModelID）。 */
  readonly launchTarget: string;
  readonly shortcutTarget?: string;
  readonly requiresElevation?: boolean;
  /** 发现该应用的操作系统平台。 */
  readonly platform: NodeJS.Platform;
}

/** 按软件标识或显示名检索已安装应用的查询条件。 */
export interface FindInstalledAppQuery {
  readonly appId?: string;
  readonly appName?: string;
}

/** 可注入测试替身的桌面应用启动器接口。 */
export interface ComputerAppLauncher {
  findInstalledApp(query: FindInstalledAppQuery): Promise<InstalledDesktopApp | null>;
  launchApp(app: InstalledDesktopApp): Promise<void>;
}

// ==============================
// 导出安全黑名单与软件标识归一化
// ==============================

/** 严禁由智能体启动或操控的高危/受保护软件关键词（前缀、精确或子串匹配）。 */
const DENIED_EXACT_OR_PREFIX_IDS: readonly string[] = [
  // Verdor 自身
  'verdor',
  'verdordesktop',
  'verdor-desktop',
  'verdor-computer-helper',
  'dev.verdor.desktop',
  'com.verdor.desktop',
  'org.verdor.desktop',
  // 密码管理器与钥匙串
  'com.1password',
  'com.agilebits',
  '1password',
  'bitwarden',
  'com.bitwarden',
  'keepass',
  'keepassxc',
  'org.keepassxc',
  'com.apple.keychainaccess',
  'keychain',
  'lastpass',
  'dashlane',
  'enpass',
  'protonpass',
  'me.proton.pass',
  'seahorse',
  'org.gnome.seahorse',
  'kwallet',
  'org.kde.kwalletmanager',
  // 系统设置、认证与权限工具
  'com.apple.systempreferences',
  'com.apple.systemsettings',
  'com.apple.securityagent',
  'com.apple.activitymonitor',
  'com.apple.diskutility',
  'gnome-control-center',
  'org.gnome.settings',
  'systemsettings',
  'systemsettings5',
  'kdesystemsettings',
  'polkit',
  'regedit',
  'taskmgr',
  'mmc',
  'control',
  'ms-settings',
  'windows.immersivecontrolpanel',
  'consent',
  'credentialuibroker',
  'regsvr32',
  'msiexec',
  'certutil',
  'bitsadmin',
  'schtasks',
  // 终端与 Shell（命令执行必须走受审批工作区工具，绝不绕过终端窗口）
  'com.apple.terminal',
  'com.googlecode.iterm2',
  'dev.warp.warp-stable',
  'dev.warp.warp',
  'net.kovidgoyal.kitty',
  'org.alacritty',
  'com.github.wez.wezterm',
  'com.mitchellh.ghostty',
  'org.kde.konsole',
  'org.gnome.terminal',
  'org.gnome.console',
  'com.raggesilver.blackbox',
  'xfce4-terminal',
  'tilix',
  'terminator',
  'xterm',
  'urxvt',
  'foot',
  'rio',
  'tabby',
  'hyper',
  'microsoft.windowsterminal',
  'windowsterminal',
  'wt',
  'conhost',
  'cmd',
  'powershell',
  'pwsh',
  'bash',
  'zsh',
  'fish',
  'wsl',
  'wslhost',
  'git-bash',
  'git-cmd',
  'mintty',
  'cygwin',
  'msys2',
  // 浏览器（网页交互由受控 Browser Use 负责）
  'com.google.chrome',
  'google-chrome',
  'chromium',
  'org.chromium.chromium',
  'com.apple.safari',
  'org.mozilla.firefox',
  'firefox',
  'com.microsoft.edgemac',
  'microsoft-edge',
  'msedge',
  'com.brave.browser',
  'brave-browser',
  'company.thebrowser.browser',
  'company.thebrowser.dia',
  'com.vivaldi.vivaldi',
  'vivaldi',
  'com.operasoftware.opera',
  'opera',
  'app.zen-browser.zen',
  'zen-browser',
  'com.kagi.kagimacOS',
  'orion',
  // 远程桌面与投屏控制工具
  'teamviewer',
  'com.teamviewer',
  'anydesk',
  'com.philandro.anydesk',
  'rustdesk',
  'com.carriez.rustdesk',
  'todesk',
  'sunlogin',
  'mstsc',
  'vncviewer',
  'remmina',
  'org.remmina.remmina',
];

const DENIED_NAME_KEYWORDS: readonly string[] = [
  'verdor',
  '幽篁',
  '1password',
  'bitwarden',
  'keepass',
  'keychain',
  '钥匙串',
  '密码',
  'system settings',
  'system preferences',
  '系统设置',
  '系统偏好设置',
  '控制面板',
  '注册表',
  '任务管理器',
  '活动监视器',
  'terminal',
  'iterm',
  'konsole',
  'powershell',
  '命令提示符',
  '终端',
  'google chrome',
  'chromium',
  'safari',
  'firefox',
  'microsoft edge',
  'brave',
  'vivaldi',
  'opera',
  'arc browser',
  'teamviewer',
  'anydesk',
  'rustdesk',
  'todesk',
  '向日葵',
];

/**
 * 校验目标软件是否命中共用安全黑名单（Verdor 自身、浏览器、终端、密码管理器、系统设置与远程控制工具）。
 */
export function isDeniedComputerApp(appId?: string | null, appName?: string | null): boolean {
  const normId = normalizeComputerAppId(appId);
  const normName = normalizeComputerAppId(appName);
  const stripExe = (s: string) => s.replace(/\.exe$/i, '').replace(/\.desktop$/i, '');
  const idClean = stripExe(normId);
  const nameClean = stripExe(normName);

  for (const denied of DENIED_EXACT_OR_PREFIX_IDS) {
    const d = denied.toLowerCase();
    if (
      idClean === d ||
      idClean.startsWith(`${d}.`) ||
      idClean.startsWith(`${d}-`) ||
      idClean.endsWith(`.${d}`) ||
      nameClean === d
    ) {
      return true;
    }
  }

  for (const kw of DENIED_NAME_KEYWORDS) {
    const k = kw.toLowerCase();
    if (
      (normName && (normName === k || normName.includes(k))) ||
      (normId && normId === k)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 从窗口摘要提取稳定归一化的软件标识（优先使用辅助程序返回的 `appId`，缺失时回退归一化 `appName`）。
 */
export function deriveWindowAppId(win: { appId?: string; appName?: string }): string {
  const fromId = normalizeComputerAppId(win.appId);
  if (fromId) return fromId;
  return normalizeComputerAppId(win.appName);
}

// ==============================
// 导出跨平台默认应用启动器实现
// ==============================

const APP_CATALOG_CACHE_TTL_MS = 30_000;

/**
 * `[Main]` 跨平台（macOS / Linux / Windows）本机已安装桌面应用发现与安全启动器。
 */
export class DesktopAppLauncher implements ComputerAppLauncher {
  private readonly platform: NodeJS.Platform;
  private cachedAt = 0;
  private cachedApps: InstalledDesktopApp[] = [];

  public constructor(platform: NodeJS.Platform = process.platform) {
    this.platform = platform;
  }

  public async findInstalledApp(query: FindInstalledAppQuery): Promise<InstalledDesktopApp | null> {
    const qId = normalizeComputerAppId(query.appId);
    const qName = normalizeComputerAppId(query.appName);
    if (!qId && !qName) return null;

    const apps = await this.loadInstalledApps();
    const matched = matchInstalledApp(apps, qId, qName);
    if (matched) return matched;

    // 缓存未命中时刷新一次目录，避免刚安装的软件漏检。
    const fresh = await this.loadInstalledApps(true);
    return matchInstalledApp(fresh, qId, qName);
  }

  public async launchApp(app: InstalledDesktopApp): Promise<void> {
    if (isDeniedComputerApp(app.appId, app.displayName)) {
      throw new Error('该软件受系统安全保护，禁止自动启动');
    }
    if (this.platform === 'darwin') {
      if (app.launchTarget && app.launchTarget.endsWith('.app')) {
        await execFileAsync('open', [app.launchTarget], { timeout: 8_000 });
        return;
      }
      await execFileAsync('open', ['-b', app.appId], { timeout: 8_000 });
      return;
    }

    if (this.platform === 'linux') {
      const desktopId = app.appId.endsWith('.desktop') ? app.appId : `${app.appId}.desktop`;
      const launched = await tryDetachedLaunch('gtk-launch', [desktopId]);
      if (launched) return;
      if (app.launchTarget && fs.existsSync(app.launchTarget)) {
        const viaGio = await tryDetachedLaunch('gio', ['launch', app.launchTarget]);
        if (viaGio) return;
      }
      throw new Error('无法通过桌面启动器拉起该 Linux 应用，请确认已安装 gtk-launch 或 gio');
    }

    if (this.platform === 'win32') {
      if (app.shortcutTarget) {
        // 同步校验静态路径形态与安全黑名单，随后在单个 PowerShell 进程内原子完成
        // SafePath / .lnk 头与 LinkCLSID / RunAsUser / 目标一致性复验并传入安全工作目录，消除两进程 TOCTOU。
        const validated = parseDesktopShortcut({
          Link: app.launchTarget,
          Target: app.shortcutTarget,
          Flags: app.requiresElevation ? 0x2000 : 0,
        });
        if (!validated || validated.appId !== app.appId || validated.shortcutTarget !== app.shortcutTarget) {
          throw new Error('快捷方式目标无效或受系统安全保护，已拒绝启动');
        }
        const child = spawn(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', desktopLaunchScript], {
          env: {
            ...process.env,
            VERDOR_LNK: app.launchTarget,
            VERDOR_APP: app.shortcutTarget,
            VERDOR_RUNAS: app.requiresElevation ? '1' : '0',
          },
          shell: false,
          windowsHide: true,
          stdio: 'ignore',
          detached: true,
        });
        await new Promise<void>((resolve, reject) => {
          child.once('error', reject);
          child.once('spawn', () => {
            child.unref();
            resolve();
          });
        });
        return;
      }
      const target = app.launchTarget.trim();
      if (!target || /[\r\n\0"<>|&;]/.test(target)) {
        throw new Error('无效的 Windows 应用启动标识');
      }
      const child = spawn('explorer.exe', [`shell:AppsFolder\\${target}`], {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
      });
      child.unref();
      return;
    }

    throw new Error(`当前平台暂不支持自动启动桌面应用（${this.platform}）`);
  }

  // ==============================
  // 私有三端应用目录扫描
  // ==============================

  private async loadInstalledApps(forceRefresh = false): Promise<InstalledDesktopApp[]> {
    const now = Date.now();
    if (!forceRefresh && this.cachedApps.length > 0 && now - this.cachedAt < APP_CATALOG_CACHE_TTL_MS) {
      return this.cachedApps;
    }
    let discovered: InstalledDesktopApp[] = [];
    if (this.platform === 'darwin') {
      discovered = await scanMacApplications();
    } else if (this.platform === 'linux') {
      discovered = scanLinuxDesktopEntries();
    } else if (this.platform === 'win32') {
      discovered = (await Promise.all([scanWindowsStartApps(), scanDesktopShortcuts()])).flat();
    }
    this.cachedApps = discovered;
    this.cachedAt = now;
    return discovered;
  }
}

// ==============================
// 私有匹配算法与三端清单解析
// ==============================

/** @internal 供单测直接验证匹配优先级与安全过滤逻辑。 */
export function matchInstalledApp(
  apps: readonly InstalledDesktopApp[],
  qId: string,
  qName: string,
): InstalledDesktopApp | null {
  const normQId = normalizeComputerAppId(qId);
  const normQName = normalizeComputerAppId(qName);
  const stripSuffix = (v: string) => v.replace(/\.desktop$/i, '').replace(/\.app$/i, '').replace(/\.exe$/i, '');

  let best: { app: InstalledDesktopApp; score: number } | null = null;
  for (const app of apps) {
    let score = 0;
    const appIdClean = stripSuffix(app.appId);
    const displayNorm = normalizeComputerAppId(app.displayName);
    const aliasNorms = app.aliases.map((a) => normalizeComputerAppId(a)).filter(Boolean);

    if (normQId) {
      const qIdClean = stripSuffix(normQId);
      if (app.appId === normQId || appIdClean === qIdClean) {
        score = Math.max(score, 100);
      } else if (aliasNorms.some((a) => a === normQId || stripSuffix(a) === qIdClean)) {
        score = Math.max(score, 90);
      } else if (appIdClean.endsWith(`.${qIdClean}`)) {
        score = Math.max(score, 80);
      }
    }

    if (normQName) {
      const qNameClean = stripSuffix(normQName);
      if (displayNorm === normQName || stripSuffix(displayNorm) === qNameClean) {
        score = Math.max(score, 95);
      } else if (aliasNorms.some((a) => a === normQName || stripSuffix(a) === qNameClean)) {
        score = Math.max(score, 88);
      } else if (appIdClean === qNameClean || appIdClean.endsWith(`.${qNameClean}`)) {
        score = Math.max(score, 82);
      } else if (
        qNameClean.length >= 2 &&
        (displayNorm.includes(qNameClean) ||
          aliasNorms.some((a) => a.includes(qNameClean)) ||
          appIdClean.includes(qNameClean))
      ) {
        score = Math.max(score, 60);
      }
    }

    if (
      score > 0 &&
      (!best ||
        score > best.score ||
        (score === best.score && Boolean(app.requiresElevation) && !best.app.requiresElevation))
    ) {
      best = { app, score };
    }
  }
  return best?.app ?? null;
}

async function scanMacApplications(): Promise<InstalledDesktopApp[]> {
  const home = os.homedir();
  const roots = [
    '/Applications',
    '/System/Applications',
    '/System/Applications/Utilities',
    path.join(home, 'Applications'),
  ];
  const bundlePaths: string[] = [];
  for (const root of roots) {
    collectMacAppBundles(root, 0, 2, bundlePaths);
  }

  const out: InstalledDesktopApp[] = [];
  const seen = new Set<string>();
  for (const bundlePath of bundlePaths) {
    const baseName = path.basename(bundlePath, '.app');
    const info = await readMacInfoPlist(path.join(bundlePath, 'Contents', 'Info.plist'));
    const appId = normalizeComputerAppId(info.bundleId || baseName);
    if (!appId || seen.has(appId)) continue;
    seen.add(appId);

    const displayName = info.displayName || info.bundleName || baseName;
    const aliases = dedupeStrings([baseName, info.bundleName, info.displayName]);
    out.push({
      appId,
      displayName,
      aliases,
      launchTarget: bundlePath,
      platform: 'darwin',
    });
  }
  return out;
}

function collectMacAppBundles(dir: string, depth: number, maxDepth: number, out: string[]): void {
  if (depth > maxDepth) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.name.endsWith('.app') && (entry.isDirectory() || entry.isSymbolicLink())) {
      out.push(full);
      continue;
    }
    if (depth < maxDepth && entry.isDirectory()) {
      collectMacAppBundles(full, depth + 1, maxDepth, out);
    }
  }
}

async function readMacInfoPlist(plistPath: string): Promise<{
  bundleId: string;
  displayName: string;
  bundleName: string;
}> {
  try {
    const buf = fs.readFileSync(plistPath);
    if (buf.subarray(0, 6).toString('ascii') === 'bplist') {
      const { stdout } = await execFileAsync(
        'plutil',
        ['-convert', 'json', '-o', '-', plistPath],
        { timeout: 1_500, maxBuffer: 512 * 1024 },
      );
      const parsed = JSON.parse(stdout) as Record<string, unknown>;
      return {
        bundleId: typeof parsed.CFBundleIdentifier === 'string' ? parsed.CFBundleIdentifier : '',
        displayName:
          typeof parsed.CFBundleDisplayName === 'string' ? parsed.CFBundleDisplayName : '',
        bundleName: typeof parsed.CFBundleName === 'string' ? parsed.CFBundleName : '',
      };
    }
    const text = buf.toString('utf8');
    return {
      bundleId: extractXmlPlistString(text, 'CFBundleIdentifier'),
      displayName: extractXmlPlistString(text, 'CFBundleDisplayName'),
      bundleName: extractXmlPlistString(text, 'CFBundleName'),
    };
  } catch {
    return { bundleId: '', displayName: '', bundleName: '' };
  }
}

function extractXmlPlistString(xml: string, key: string): string {
  const re = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`);
  const m = re.exec(xml);
  return m?.[1]?.trim() ?? '';
}

/** @internal 供单测解析模拟 Linux `.desktop` 清单目录。 */
export function scanLinuxDesktopEntries(customDirs?: readonly string[]): InstalledDesktopApp[] {
  const home = os.homedir();
  const xdgDataHome = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const dirs = customDirs ?? [
    path.join(xdgDataHome, 'applications'),
    '/usr/local/share/applications',
    '/usr/share/applications',
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'share', 'applications'),
    '/var/lib/flatpak/exports/share/applications',
    '/var/lib/snapd/desktop/applications',
  ];

  const out: InstalledDesktopApp[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.desktop')) continue;
      const fullPath = path.join(dir, entry.name);
      const desktopId = normalizeComputerAppId(entry.name.slice(0, -'.desktop'.length));
      if (!desktopId || seen.has(desktopId)) continue;

      let content = '';
      try {
        content = fs.readFileSync(fullPath, 'utf8');
      } catch {
        continue;
      }
      const parsed = parseDesktopEntryFile(content);
      if (!parsed || parsed.type !== 'Application' || parsed.hidden || parsed.noDisplay) {
        continue;
      }
      seen.add(desktopId);
      const displayName = parsed.localizedName || parsed.name || desktopId;
      const aliases = dedupeStrings([
        parsed.name,
        parsed.localizedName,
        parsed.genericName,
        parsed.startupWmClass,
        desktopId,
      ]);
      out.push({
        appId: desktopId,
        displayName,
        aliases,
        launchTarget: fullPath,
        platform: 'linux',
      });
    }
  }
  return out;
}

function parseDesktopEntryFile(content: string): {
  type: string;
  name: string;
  localizedName: string;
  genericName: string;
  startupWmClass: string;
  noDisplay: boolean;
  hidden: boolean;
} | null {
  let inDesktopEntry = false;
  let type = '';
  let name = '';
  let localizedName = '';
  let genericName = '';
  let startupWmClass = '';
  let noDisplay = false;
  let hidden = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      if (inDesktopEntry) break;
      inDesktopEntry = line === '[Desktop Entry]';
      continue;
    }
    if (!inDesktopEntry) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    switch (key) {
      case 'Type':
        type = val;
        break;
      case 'Name':
        name = val;
        break;
      case 'Name[zh_CN]':
      case 'Name[zh]':
        if (!localizedName) localizedName = val;
        break;
      case 'GenericName':
        genericName = val;
        break;
      case 'StartupWMClass':
        startupWmClass = val;
        break;
      case 'NoDisplay':
        noDisplay = val.toLowerCase() === 'true';
        break;
      case 'Hidden':
        hidden = val.toLowerCase() === 'true';
        break;
    }
  }
  if (!type) return null;
  return { type, name, localizedName, genericName, startupWmClass, noDisplay, hidden };
}

function windowsPowerShell(): string {
  return path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

const POWERSHELL_SAFE_PATH_FN = String.raw`
function SafePath([string]$p) {
  if ([string]::IsNullOrWhiteSpace($p) -or $p -notmatch '^[A-Za-z]:\\' -or $p.Substring(2).Contains(':')) { return $false }
  $full = [IO.Path]::GetFullPath($p)
  if ($full -ne $p -or [IO.DriveInfo]::new($full.Substring(0,3)).DriveType -ne 'Fixed') { return $false }
  $part = $full.Substring(0,3)
  foreach ($leaf in $full.Substring(3).Split('\')) {
    if ([string]::IsNullOrEmpty($leaf)) { continue }
    $part = [IO.Path]::Combine($part,$leaf)
    if (![IO.File]::Exists($part) -and ![IO.Directory]::Exists($part)) { return $false }
    if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) { return $false }
  }
  return $true
}
$expectedLinkClsid = [Guid]'00021401-0000-0000-C000-000000000046'`;

// 固定脚本零插值：校验 [MS-SHLLINK] 魔数与 LinkCLSID、去重 Known Folder 桌面目录、规范化 8.3 短路径并逐级拒绝重解析点。
const desktopLinksScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
${POWERSHELL_SAFE_PATH_FN}
$shell = New-Object -ComObject WScript.Shell
$dirs = @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('CommonDesktopDirectory'),
  [IO.Path]::Combine($env:USERPROFILE,'Desktop'),
  [IO.Path]::Combine($env:PUBLIC,'Desktop')
) | Where-Object { ![string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique
$items = foreach ($dir in $dirs) {
  try {
    if (!(SafePath $dir)) { continue }
    foreach ($file in Get-ChildItem -LiteralPath $dir -File -Filter '*.lnk' | Select-Object -First 512) {
      try {
        if ($file.Extension -ne '.lnk' -or !(SafePath $file.FullName) -or $file.Length -gt 1048576) { continue }
        $bytes = [IO.File]::ReadAllBytes($file.FullName)
        if ($bytes.Length -lt 76 -or [BitConverter]::ToUInt32($bytes,0) -ne 76) { continue }
        if ([Guid]::new([byte[]]$bytes[4..19]) -ne $expectedLinkClsid) { continue }
        $link = $shell.CreateShortcut($file.FullName)
        $exe = $link.TargetPath
        if ($link.Arguments -or [string]::IsNullOrWhiteSpace($exe) -or $exe -notmatch '\.exe$' -or $exe -notmatch '^[A-Za-z]:\\' -or $exe.Substring(2).Contains(':') -or $exe.Contains('..') -or ![IO.File]::Exists($exe)) { continue }
        $canonExe = (Get-Item -LiteralPath $exe).FullName
        if (!(SafePath $canonExe)) { continue }
        [pscustomobject]@{ Link=$file.FullName; Target=$canonExe; Flags=[BitConverter]::ToUInt32($bytes,20) }
      } catch { continue }
    }
  } catch { continue }
}
ConvertTo-Json -InputObject @($items) -Compress`;

// 单进程原子复验与启动脚本：绝不直接执行 .lnk，亦不继承 .lnk 的不可信 WorkingDirectory 或 Verdor 当前目录。
const desktopLaunchScript = String.raw`
$ErrorActionPreference = 'Stop'
${POWERSHELL_SAFE_PATH_FN}
$lnk = $env:VERDOR_LNK
$expectedExe = $env:VERDOR_APP
$expectRunAs = ($env:VERDOR_RUNAS -eq '1')
if (!(SafePath $lnk) -or ![IO.File]::Exists($lnk)) { exit 2 }
$fi = Get-Item -LiteralPath $lnk
if ($fi.Extension -ne '.lnk' -or $fi.Length -gt 1048576) { exit 2 }
$bytes = [IO.File]::ReadAllBytes($lnk)
if ($bytes.Length -lt 76 -or [BitConverter]::ToUInt32($bytes,0) -ne 76) { exit 2 }
if ([Guid]::new([byte[]]$bytes[4..19]) -ne $expectedLinkClsid) { exit 2 }
$runAs = (([BitConverter]::ToUInt32($bytes,20) -band 0x2000) -ne 0)
if ($runAs -ne $expectRunAs) { exit 3 }
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($lnk)
$exe = $link.TargetPath
if ($link.Arguments -or [string]::IsNullOrWhiteSpace($exe) -or $exe -notmatch '\.exe$' -or $exe -notmatch '^[A-Za-z]:\\' -or $exe.Substring(2).Contains(':') -or $exe.Contains('..') -or ![IO.File]::Exists($exe)) { exit 3 }
$canonExe = (Get-Item -LiteralPath $exe).FullName
if (!(SafePath $canonExe) -or $canonExe -ne $expectedExe) { exit 3 }
$workDir = Split-Path -Parent $canonExe
if (!(SafePath $workDir)) { exit 3 }
if ($expectRunAs) {
  Start-Process -FilePath $canonExe -WorkingDirectory $workDir -Verb RunAs -ErrorAction Stop
} else {
  Start-Process -FilePath $canonExe -WorkingDirectory $workDir -ErrorAction Stop
}`;

/**
 * `[Main]` 解析并安全校验 Windows 开始菜单 `.lnk` 快捷方式扫描记录（`design/0062`）。
 *
 * @remarks
 * 拒绝相对路径、ADS 冒号、非 `.exe` 目标以及终端/提权代理类黑名单程序，
 * 通过时返回归一化的 {@link InstalledDesktopApp} 描述对象。
 *
 * @param raw - PowerShell 扫描输出的单条原始快捷方式记录
 * @returns 通过安全白名单校验的应用条目；非法或命中黑名单时返回 `null`
 */
export function parseDesktopShortcut(raw: unknown): InstalledDesktopApp | null {
  if (!raw || typeof raw !== 'object') return null;
  const { Link, Target, Flags } = raw as Record<string, unknown>;
  if (typeof Link !== 'string' || typeof Target !== 'string' || typeof Flags !== 'number' ||
      !Number.isInteger(Flags) || Flags < 0 || Flags > 0xffffffff || !/\.lnk$/i.test(Link) || !/\.exe$/i.test(Target)) return null;
  for (const value of [Link, Target]) {
    if (!/^[a-z]:\\/i.test(value) || path.win32.normalize(value) !== value || /[:~]|[. ]\\/.test(value.slice(2))) return null;
  }
  const name = path.win32.basename(Link).slice(0, -4);
  const exe = path.win32.basename(Target);
  const appId = normalizeComputerAppId(exe);
  if (
    !name ||
    !appId ||
    isDeniedComputerApp(exe, name) ||
    /^(cmd|conhost|powershell|powershell_ise|pwsh|wscript|cscript|mshta|rundll32|regsvr32|msiexec|certutil|bitsadmin|schtasks|wsl|wslhost|git-bash|git-cmd|mintty|cygwin|msys2|consent|credentialuibroker)\.exe$/i.test(
      exe,
    )
  ) {
    return null;
  }
  return { appId, displayName: name, aliases: [name, exe], platform: 'win32', launchTarget: Link,
    shortcutTarget: Target, requiresElevation: (Flags & 0x2000) !== 0 };
}

async function scanDesktopShortcuts(): Promise<InstalledDesktopApp[]> {
  try {
    const { stdout } = await execFileAsync(windowsPowerShell(),
      ['-NoProfile', '-NonInteractive', '-Command', desktopLinksScript],
      { timeout: 5_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    const rows: unknown = JSON.parse(stdout);
    return Array.isArray(rows) ? rows.map(parseDesktopShortcut).filter((app): app is InstalledDesktopApp => !!app) : [];
  } catch {
    return [];
  }
}

async function scanWindowsStartApps(): Promise<InstalledDesktopApp[]> {
  try {
    const { stdout } = await execFileAsync(
      windowsPowerShell(),
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-StartApps | ConvertTo-Json -Compress'],
      { timeout: 5_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
    );
    const parsed = JSON.parse(stdout.trim() || '[]') as unknown;
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const out: InstalledDesktopApp[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { Name?: unknown; AppID?: unknown };
      const rawName = typeof rec.Name === 'string' ? rec.Name.trim() : '';
      const rawAppId = typeof rec.AppID === 'string' ? rec.AppID.trim() : '';
      const normId = normalizeComputerAppId(rawAppId);
      if (!normId || !rawName || seen.has(normId)) continue;
      seen.add(normId);
      out.push({
        appId: normId,
        displayName: rawName,
        aliases: [rawName, rawAppId],
        launchTarget: rawAppId,
        platform: 'win32',
      });
    }
    return out;
  } catch {
    return [];
  }
}

function tryDetachedLaunch(cmd: string, args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, [...args], {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      let settled = false;
      child.once('error', () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      });
      child.once('spawn', () => {
        if (!settled) {
          settled = true;
          child.unref();
          resolve(true);
        }
      });
    } catch {
      resolve(false);
    }
  });
}

function dedupeStrings(values: readonly (string | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const trimmed = (v ?? '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
