#!/usr/bin/env node
/**
 * `[TestFixture]` 跨平台 Computer Use 原生辅助程序可控替身（`protocol_version: 1`）。
 *
 * @remarks
 * 严格实现 `native/computer-helper/protocol.md` 定义的 NDJSON stdin/stdout 管道协议，
 * 内置双同名 `"工单草稿"` 原生与 Electron 夹具窗口、密码脱敏字段、禁用名单过滤，
 * 并通过环境变量 `VERDOR_FAKE_HELPER_SCENARIO` 与 `VERDOR_FAKE_HELPER_STATE_FILE`
 * 支持故障注入与派发计数审计（`design/0062` / `plan/0066`）。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const PROTOCOL_VERSION = 1;
const HELPER_VERSION = '0.1.0-fake';
const MAX_NODES = 320;
const MAX_DEPTH = 18;
const MAX_TEXT_BYTES = 65536;
const MAX_IMAGE_BYTES = 1048576;

// 最小合法 1x1 透明 PNG（67 字节）
const FIXTURE_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const DENIED_APP_ENTRIES = [
  { app_id: 'com.apple.Safari', app_name: 'Safari', window_title: 'Safari' },
  { app_id: 'com.google.Chrome', app_name: 'Google Chrome', window_title: 'Chrome' },
  { app_id: 'company.thebrowser.Browser', app_name: 'Arc', window_title: 'Arc' },
  { app_id: 'org.mozilla.firefox', app_name: 'Firefox', window_title: 'Firefox' },
  { app_id: 'com.microsoft.edgemac', app_name: 'Microsoft Edge', window_title: 'Edge' },
  { app_id: 'com.brave.Browser', app_name: 'Brave', window_title: 'Brave' },
  { app_id: 'dev.verdor.desktop', app_name: 'Verdor', window_title: 'Verdor' },
  { app_id: 'com.apple.Terminal', app_name: 'Terminal', window_title: 'Terminal' },
  { app_id: 'com.googlecode.iterm2', app_name: 'iTerm2', window_title: 'iTerm2' },
  { app_id: 'dev.warp.Warp-Stable', app_name: 'Warp', window_title: 'Warp' },
  { app_id: 'org.alacritty', app_name: 'Alacritty', window_title: 'Alacritty' },
  { app_id: 'net.kovidgoyal.kitty', app_name: 'Kitty', window_title: 'Kitty' },
  { app_id: 'com.github.wez.wezterm', app_name: 'WezTerm', window_title: 'WezTerm' },
  { app_id: 'cmd.exe', app_name: 'cmd', window_title: 'Command Prompt' },
  { app_id: 'powershell.exe', app_name: 'powershell', window_title: 'PowerShell' },
  { app_id: 'gnome-terminal', app_name: 'gnome-terminal', window_title: 'Terminal' },
  { app_id: 'com.apple.systempreferences', app_name: 'System Settings', window_title: 'System Settings' },
  { app_id: 'com.apple.keychainaccess', app_name: 'Keychain Access', window_title: 'Keychain Access' },
  { app_id: 'com.1password.1password', app_name: '1Password', window_title: '1Password' },
  { app_id: 'com.bitwarden.desktop', app_name: 'Bitwarden', window_title: 'Bitwarden' },
  { app_id: 'org.keepassxc.keepassxc', app_name: 'KeePassXC', window_title: 'KeePassXC' },
];

function loadScenarioConfig() {
  const raw = (process.env.VERDOR_FAKE_HELPER_SCENARIO ?? '').trim();
  if (!raw) return {};
  try {
    if (raw.startsWith('{')) {
      return JSON.parse(raw);
    }
    if (fs.existsSync(raw)) {
      return JSON.parse(fs.readFileSync(raw, 'utf8'));
    }
  } catch (err) {
    logStderr(`failed to parse scenario config (${err instanceof Error ? err.message : 'parse_error'})`);
  }
  return {};
}

function logStderr(msg) {
  process.stderr.write(`[verdor-fake-helper] ${msg}\n`);
}

function createWindowControls(prefix) {
  return [
    {
      internalId: `${prefix}_desc_1`,
      role: 'text_field',
      label: '说明',
      value: '待审核草稿',
      actions: ['set_value'],
      bounds_dip: { x: 140, y: 210, width: 460, height: 90 },
    },
    {
      internalId: `${prefix}_pw_1`,
      role: 'password_field',
      label: '密码',
      value: 'super-secret-fixture-password',
      actions: [],
      bounds_dip: { x: 140, y: 310, width: 320, height: 32 },
    },
    {
      internalId: `${prefix}_save_btn_1`,
      role: 'button',
      label: '暂存',
      actions: ['press'],
      bounds_dip: { x: 360, y: 480, width: 92, height: 34 },
    },
    {
      internalId: `${prefix}_send_btn_1`,
      role: 'button',
      label: '发送',
      actions: ['press'],
      bounds_dip: { x: 470, y: 480, width: 92, height: 34 },
    },
  ];
}

function createInitialWindows() {
  return [
    {
      fingerprint: 'fake:41001:1734330001000:w_ticket_a',
      alias: '工单客户端 #a',
      app_id: 'com.verdor.fixture.native-ticket',
      app_name: '工单客户端',
      app_kind: 'native',
      pid: 41001,
      launch_id: '1734330001000',
      window_id: 'w_ticket_a',
      window_title: '工单草稿',
      disambiguator: 'id=w_ticket_a · (100,120 780x560)',
      bounds_dip: { x: 100, y: 120, width: 780, height: 560 },
      focused: true,
      occluded: false,
      elevated: false,
      controls: createWindowControls('w_ticket_a'),
    },
    {
      fingerprint: 'fake:41001:1734330001000:w_ticket_b',
      alias: '工单客户端 #b',
      app_id: 'com.verdor.fixture.native-ticket',
      app_name: '工单客户端',
      app_kind: 'native',
      pid: 41001,
      launch_id: '1734330001000',
      window_id: 'w_ticket_b',
      window_title: '工单草稿',
      disambiguator: 'id=w_ticket_b · (920,120 780x560)',
      bounds_dip: { x: 920, y: 120, width: 780, height: 560 },
      focused: false,
      occluded: false,
      elevated: false,
      controls: createWindowControls('w_ticket_b'),
    },
    {
      fingerprint: 'fake:42001:1734330002000:w_electron_a',
      alias: '工单桌面端 #a',
      app_id: 'com.verdor.fixture.electron-ticket',
      app_name: '工单桌面端',
      app_kind: 'electron',
      pid: 42001,
      launch_id: '1734330002000',
      window_id: 'w_electron_a',
      window_title: '工单草稿',
      disambiguator: 'id=w_electron_a · (140,160 840x600)',
      bounds_dip: { x: 140, y: 160, width: 840, height: 600 },
      focused: true,
      occluded: false,
      elevated: false,
      controls: createWindowControls('w_electron_a'),
    },
    {
      fingerprint: 'fake:42001:1734330002000:w_electron_b',
      alias: '工单桌面端 #b',
      app_id: 'com.verdor.fixture.electron-ticket',
      app_name: '工单桌面端',
      app_kind: 'electron',
      pid: 42001,
      launch_id: '1734330002000',
      window_id: 'w_electron_b',
      window_title: '工单草稿',
      disambiguator: 'id=w_electron_b · (1000,160 840x600)',
      bounds_dip: { x: 1000, y: 160, width: 840, height: 600 },
      focused: false,
      occluded: false,
      elevated: false,
      controls: createWindowControls('w_electron_b'),
    },
    {
      fingerprint: 'fake:49999:1734330099000:w_elevated_admin',
      alias: '管理员工具 #admin',
      app_id: 'com.verdor.fixture.elevated-admin',
      app_name: '管理员工具',
      app_kind: 'native',
      pid: 49999,
      launch_id: '1734330099000',
      window_id: 'w_elevated_admin',
      window_title: '管理员配置',
      disambiguator: 'id=w_elevated_admin · elevated',
      bounds_dip: { x: 200, y: 200, width: 700, height: 500 },
      focused: false,
      occluded: false,
      elevated: true,
      controls: createWindowControls('w_elevated_admin'),
    },
  ];
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

class SessionFileLock {
  constructor() {
    this.heldPath = null;
  }

  acquire(requestedPath, leaseId) {
    const targetPath =
      requestedPath && requestedPath.trim() !== ''
        ? path.resolve(requestedPath)
        : path.join(os.tmpdir(), `verdor-fake-helper-${process.getuid?.() ?? 'user'}`, 'session.lock');

    if (this.heldPath === targetPath) {
      return { ok: true };
    }
    this.release();

    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Ignore chmod failures on shared temp dirs
    }

    try {
      const lstat = fs.lstatSync(targetPath);
      if (lstat.isSymbolicLink()) {
        return { ok: false, code: 'invalid_lock_path', message: 'Refusing symlink lock file' };
      }
    } catch {
      // File does not exist yet
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(
          targetPath,
          fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_RDWR,
          0o600,
        );
        try {
          fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, lease_id: leaseId }), 'utf8');
        } finally {
          fs.closeSync(fd);
        }
        this.heldPath = targetPath;
        return { ok: true };
      } catch (err) {
        if (err && err.code === 'EEXIST') {
          try {
            const owner = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
            if (owner && isPidAlive(owner.pid) && owner.pid !== process.pid) {
              return {
                ok: false,
                code: 'lock_busy',
                message: 'Another Computer Use lease holds the graphical session lock',
              };
            }
            fs.unlinkSync(targetPath);
            continue;
          } catch {
            return {
              ok: false,
              code: 'lock_busy',
              message: 'Graphical session lock already held',
            };
          }
        }
        return { ok: false, code: 'lock_io_failed', message: 'Failed to acquire session lock' };
      }
    }
    return { ok: false, code: 'lock_busy', message: 'Graphical session lock busy' };
  }

  release() {
    if (!this.heldPath) return;
    try {
      const raw = fs.readFileSync(this.heldPath, 'utf8');
      const owner = JSON.parse(raw);
      if (owner && owner.pid === process.pid) {
        fs.unlinkSync(this.heldPath);
      }
    } catch {
      try {
        fs.unlinkSync(this.heldPath);
      } catch {
        // Already removed
      }
    }
    this.heldPath = null;
  }

  isHeld() {
    return this.heldPath !== null;
  }
}

const scenario = loadScenarioConfig();
const windows = createInitialWindows();
const sessionLock = new SessionFileLock();
const requestStates = new Map(); // request_id -> 'cancelled_pre_dispatch' | 'dispatched' | 'unknown'
const pendingTimers = new Map(); // request_id -> { timer, finish }
const dispatchCounts = {};
const dispatchLog = [];

let aborted = false;
let boundLease = null; // { lease_id, window_id, fingerprint, launch_id }
let activeSnapshot = null; // { snapshot_id, refs: Map<ref, { internalId, role, actions, value }>, observe_count }
let observeCount = 0;

function recordDispatch(windowId, label, action, requestId = '') {
  const counterKey = `${windowId}:${label}:${action}`;
  dispatchCounts[counterKey] = (dispatchCounts[counterKey] ?? 0) + 1;
  dispatchLog.push({
    request_id: requestId,
    window_id: windowId,
    label,
    action,
  });
}

function persistState() {
  const statePath = process.env.VERDOR_FAKE_HELPER_STATE_FILE;
  if (!statePath) return;
  try {
    fs.mkdirSync(path.dirname(path.resolve(statePath)), { recursive: true });
    const tmp = `${statePath}.tmp-${process.pid}`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          pid: process.pid,
          lock_held: sessionLock.isHeld(),
          aborted,
          counts: dispatchCounts,
          dispatches: dispatchLog,
        },
        null,
        2,
      ),
      'utf8',
    );
    fs.renameSync(tmp, statePath);
  } catch (err) {
    logStderr(`state persist failed: ${err instanceof Error ? err.message : 'io_error'}`);
  }
}

function writeOut(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function writeSuccess(id, result) {
  writeOut({ id, ok: true, result });
}

function writeError(id, code, message) {
  writeOut({ id, ok: false, error: { code, message } });
}

function opaqueRef(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function buildHandshakeResult() {
  const missing = [];
  let platform = process.platform;
  let sessionType = process.platform === 'darwin' ? 'aqua' : process.platform === 'win32' ? 'console' : 'x11';
  let overlayPositioning = true;
  let independentStopReady = true;
  let semanticWrite = true;
  let semanticRead = true;

  if (scenario.x11_no_compositor) {
    platform = 'linux';
    sessionType = 'x11';
    overlayPositioning = false;
    missing.push('x11_compositor_missing');
  }
  if (scenario.wayland_no_bounds) {
    platform = 'linux';
    sessionType = 'wayland';
    overlayPositioning = false;
    missing.push('wayland_window_bounds_unavailable');
  }
  if (scenario.missing_stop_entry) {
    independentStopReady = false;
    semanticWrite = false;
    missing.push('independent_stop_entry_missing');
  }
  if (scenario.simulate_screen_lock) {
    semanticRead = false;
    semanticWrite = false;
    overlayPositioning = false;
    missing.push('screen_locked');
  }

  return {
    protocol_version: PROTOCOL_VERSION,
    platform,
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    session_type: sessionType,
    helper_version: HELPER_VERSION,
    pid: process.pid,
    signing_subject: 'dev.verdor.fake-computer-helper',
    capabilities: {
      semantic_read: semanticRead,
      semantic_write: semanticWrite,
      single_window_image: !scenario.simulate_screen_lock,
      overlay_positioning: overlayPositioning,
      independent_stop_ready: independentStopReady,
      human_input_detection: true,
      missing_requirements: missing,
    },
  };
}

function findWindowByFingerprint(fp) {
  return windows.find((w) => w.fingerprint === fp) ?? null;
}

function findBoundWindow() {
  if (!boundLease) return null;
  const w = windows.find((item) => item.window_id === boundLease.window_id) ?? null;
  if (!w) return null;
  if (w.launch_id !== boundLease.launch_id || w.fingerprint !== boundLease.fingerprint) {
    return null;
  }
  return w;
}

function isDeniedFingerprintOrApp(fp) {
  const lower = String(fp ?? '').toLowerCase();
  for (const denied of DENIED_APP_ENTRIES) {
    if (
      lower === `denied:${denied.app_id.toLowerCase()}` ||
      lower === denied.app_id.toLowerCase() ||
      lower === denied.app_name.toLowerCase() ||
      lower.includes(`:${denied.app_id.toLowerCase()}:`)
    ) {
      return true;
    }
  }
  return false;
}

function applyPreActScenarioMutations(win) {
  if (scenario.simulate_window_swap && !win._swapped) {
    win._swapped = true;
    win.launch_id = `${win.launch_id}_swapped`;
    win.fingerprint = `fake:${win.pid}:${win.launch_id}:${win.window_id}`;
  }
  if (scenario.mutate_before_dispatch && !win._mutatedBeforeDispatch) {
    win._mutatedBeforeDispatch = true;
    const cfg = typeof scenario.mutate_before_dispatch === 'object' ? scenario.mutate_before_dispatch : {};
    if (cfg.rebuild_control) {
      const targetLabel = cfg.control_label ?? '说明';
      const ctrl = win.controls.find((c) => c.label === targetLabel);
      if (ctrl) {
        ctrl.internalId = `${ctrl.internalId}_rebuilt_${Date.now()}`;
      }
    } else {
      const targetLabel = cfg.control_label ?? '说明';
      const ctrl = win.controls.find((c) => c.label === targetLabel);
      if (ctrl) {
        ctrl.value = cfg.new_value ?? '外部已变更值';
      }
    }
  }
}

function handleObserve(id, params) {
  if (scenario.simulate_screen_lock) {
    writeError(id, 'screen_locked', 'Graphical session is locked');
    return;
  }
  const leaseId = String(params.lease_id ?? '');
  if (!boundLease || boundLease.lease_id !== leaseId) {
    writeError(id, 'invalid_lease', 'Lease is not bound');
    return;
  }
  const win = findBoundWindow();
  if (!win) {
    writeError(id, 'target_lost', 'Bound window instance is no longer present');
    return;
  }
  if (win.elevated || scenario.simulate_elevated_window) {
    writeError(id, 'elevated_target', 'Refusing elevated/UAC target window');
    return;
  }

  observeCount += 1;
  if (scenario.simulate_dynamic_refresh && observeCount >= 2 && !win._dynamicAdded) {
    const dyn = scenario.simulate_dynamic_refresh;
    if (!dyn.target_window_id || dyn.target_window_id === win.window_id) {
      win._dynamicAdded = true;
      const ctrl = dyn.add_control ?? { role: 'button', label: '确认归档', actions: ['press'] };
      win.controls.push({
        internalId: `${win.window_id}_dyn_${observeCount}`,
        role: ctrl.role,
        label: ctrl.label,
        value: ctrl.value,
        actions: ctrl.actions ?? ['press'],
        bounds_dip: { x: 250, y: 480, width: 96, height: 34 },
      });
    }
  }

  const snapshotId = opaqueRef('snap');
  const waylandNoBounds = Boolean(scenario.wayland_no_bounds);
  const winBounds = waylandNoBounds ? null : win.bounds_dip;
  const frontmost = !scenario.simulate_takeover;

  if (params.bounds_only) {
    writeSuccess(id, {
      snapshot_id: snapshotId,
      target_alive: true,
      frontmost,
      bounds_dip: winBounds,
      nodes: [],
      truncated: false,
    });
    return;
  }

  const refMap = new Map();
  const nodes = [];
  let textBytes = 0;
  let truncated = false;
  let truncatedReason = undefined;

  for (const ctrl of win.controls) {
    if (nodes.length >= MAX_NODES) {
      truncated = true;
      truncatedReason = 'max_nodes';
      break;
    }
    const isPassword = ctrl.role === 'password_field';
    const role = isPassword ? 'password_field' : ctrl.role;
    const label = ctrl.label;
    const val = isPassword ? undefined : ctrl.value;
    const acts = isPassword ? [] : [...(ctrl.actions ?? [])];
    const est = Buffer.byteLength(role) + Buffer.byteLength(label) + (val ? Buffer.byteLength(val) : 0) + 64;
    if (textBytes + est > MAX_TEXT_BYTES) {
      truncated = true;
      truncatedReason = 'max_text_bytes';
      break;
    }
    textBytes += est;

    const ref = opaqueRef('r');
    const nodeObj = {
      ref,
      role,
      label,
      actions: acts,
    };
    if (!isPassword && val !== undefined) {
      nodeObj.value = val;
    }
    if (!waylandNoBounds && ctrl.bounds_dip) {
      nodeObj.bounds_dip = ctrl.bounds_dip;
    }
    nodes.push(nodeObj);
    refMap.set(ref, {
      internalId: ctrl.internalId,
      role,
      actions: acts,
      label,
    });
  }

  activeSnapshot = {
    snapshot_id: snapshotId,
    refs: refMap,
  };

  const result = {
    snapshot_id: snapshotId,
    target_alive: true,
    frontmost,
    bounds_dip: winBounds,
    nodes,
    truncated,
  };
  if (truncatedReason) {
    result.truncated_reason = truncatedReason;
  }

  if (params.include_image) {
    const budget = Math.min(Number(params.max_image_bytes ?? MAX_IMAGE_BYTES) || MAX_IMAGE_BYTES, MAX_IMAGE_BYTES);
    if (FIXTURE_PNG_BYTES.length <= budget) {
      result.image_png_base64 = FIXTURE_PNG_BYTES.toString('base64');
      result.image_mime_type = 'image/png';
    } else {
      result.image_omitted_reason = 'image_exceeds_max_bytes';
    }
  }

  writeSuccess(id, result);
}

function executeActImmediately(id, params) {
  const leaseId = String(params.lease_id ?? '');
  const requestId = String(params.request_id ?? '');
  const snapshotId = String(params.snapshot_id ?? '');
  const ref = String(params.ref ?? '');
  const action = String(params.action ?? '');
  const value = params.value;
  const expectedValue = params.expected_value;
  const prepareOnly = Boolean(params.prepare_only);

  if (aborted) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'helper_aborted',
      error_message: 'Helper is shutting down',
    });
    return;
  }

  const existingState = requestStates.get(requestId);
  if (existingState === 'cancelled_pre_dispatch') {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'cancelled',
      error_message: 'Request was cancelled before dispatch',
    });
    return;
  }
  if (existingState === 'dispatched' || existingState === 'unknown') {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'duplicate_request',
      error_message: 'Request ID already consumed',
    });
    return;
  }

  if (scenario.simulate_screen_lock) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'screen_locked',
      error_message: 'Screen is locked',
    });
    return;
  }
  if (scenario.missing_stop_entry && (action === 'set_value' || action === 'press')) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'independent_stop_required',
      error_message: 'Independent stop entry is missing; writes disabled',
    });
    return;
  }
  if (!boundLease || boundLease.lease_id !== leaseId) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'invalid_lease',
      error_message: 'Lease is not bound',
    });
    return;
  }

  const rawWin = windows.find((item) => item.window_id === boundLease.window_id);
  if (rawWin) {
    applyPreActScenarioMutations(rawWin);
  }

  const win = findBoundWindow();
  if (!win) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'target_lost',
      error_message: 'Bound window instance lost or replaced',
    });
    return;
  }
  if (win.elevated || scenario.simulate_elevated_window) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'elevated_target',
      error_message: 'Target window is elevated',
    });
    return;
  }
  if (scenario.simulate_takeover) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'user_intervened',
      error_message: 'User took over target window',
    });
    return;
  }

  if (!activeSnapshot || activeSnapshot.snapshot_id !== snapshotId) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'stale_snapshot',
      error_message: 'Snapshot is stale or superseded',
    });
    return;
  }

  if (action === 'click' || action === 'scroll' || action === 'type' || action === 'key') {
    let actionPoint = null;
    if (typeof params.ratio_x === 'number' && typeof params.ratio_y === 'number') {
      actionPoint = {
        x: Math.round(win.bounds_dip.x + params.ratio_x * win.bounds_dip.width),
        y: Math.round(win.bounds_dip.y + params.ratio_y * win.bounds_dip.height),
      };
    }
    if (prepareOnly) {
      writeSuccess(id, {
        ok: true,
        delivery: 'not_dispatched',
        bounds_dip: win.bounds_dip,
        action_point_dip: actionPoint,
      });
      return;
    }
    requestStates.set(requestId, 'dispatched');
    activeSnapshot = null;
    recordDispatch(win.window_id, action, action, requestId);
    persistState();
    writeSuccess(id, {
      ok: true,
      delivery: 'dispatched',
      bounds_dip: win.bounds_dip,
      action_point_dip: actionPoint,
    });
    return;
  }

  const refEntry = activeSnapshot.refs.get(ref);
  if (!refEntry) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'control_rebuilt',
      error_message: 'Referenced control missing from snapshot',
    });
    return;
  }
  if (refEntry.role === 'password_field') {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'password_field_forbidden',
      error_message: 'Password fields cannot be targeted',
    });
    return;
  }

  const liveCtrl = win.controls.find((c) => c.internalId === refEntry.internalId);
  if (!liveCtrl) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'control_rebuilt',
      error_message: 'Control was rebuilt or destroyed before dispatch',
    });
    return;
  }
  if (liveCtrl.role === 'password_field') {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'password_field_forbidden',
      error_message: 'Password fields cannot be targeted',
    });
    return;
  }
  if (!liveCtrl.actions.includes(action)) {
    writeSuccess(id, {
      ok: false,
      delivery: 'not_dispatched',
      error_code: 'action_not_allowed',
      error_message: 'Control does not allow action',
    });
    return;
  }
  if (action === 'set_value') {
    if (typeof value !== 'string') {
      writeSuccess(id, {
        ok: false,
        delivery: 'not_dispatched',
        error_code: 'missing_value',
        error_message: 'set_value requires string value',
      });
      return;
    }
    if (expectedValue !== undefined && liveCtrl.value !== expectedValue) {
      writeSuccess(id, {
        ok: false,
        delivery: 'not_dispatched',
        error_code: 'value_changed_before_dispatch',
        error_message: 'Control value changed before dispatch',
      });
      return;
    }
  }

  const elemBounds = scenario.wayland_no_bounds ? undefined : liveCtrl.bounds_dip;
  const actionPoint = elemBounds
    ? { x: elemBounds.x + elemBounds.width / 2, y: elemBounds.y + elemBounds.height / 2 }
    : undefined;

  if (prepareOnly) {
    const prep = {
      ok: true,
      delivery: 'not_dispatched',
    };
    if (elemBounds) prep.bounds_dip = elemBounds;
    if (actionPoint) prep.action_point_dip = actionPoint;
    writeSuccess(id, prep);
    return;
  }

  // Serialized dispatch point: mark request_id dispatched & consume snapshot before OS side effect
  requestStates.set(requestId, 'dispatched');
  activeSnapshot = null;
  recordDispatch(win.window_id, liveCtrl.label, action, requestId);

  if (action === 'set_value') {
    liveCtrl.value = value;
  }

  if (scenario.drop_response_after_dispatch) {
    requestStates.set(requestId, 'unknown');
    persistState();
    if (scenario.drop_response_after_dispatch === 'silence') {
      return;
    }
    writeSuccess(id, {
      ok: false,
      delivery: 'unknown',
      error_code: 'post_dispatch_unknown',
      error_message: 'Response lost or timed out after crossing dispatch point',
    });
    return;
  }

  persistState();
  const out = {
    ok: true,
    delivery: 'dispatched',
  };
  if (elemBounds) out.bounds_dip = elemBounds;
  if (actionPoint) out.action_point_dip = actionPoint;
  writeSuccess(id, out);
}

function handleLine(rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed) return;

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    writeError('', 'invalid_request', 'Malformed NDJSON line');
    return;
  }

  const id = String(req?.id ?? '');
  const method = String(req?.method ?? '');
  const remainingMs = Number(req?.remaining_ms ?? 5000);
  const params = req?.params && typeof req.params === 'object' ? req.params : {};

  if (!id || !method) {
    writeError(id, 'invalid_request', 'Missing id or method');
    return;
  }
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    if (method === 'act') {
      writeSuccess(id, {
        ok: false,
        delivery: 'not_dispatched',
        error_code: 'deadline_exceeded',
        error_message: 'Request deadline expired',
      });
    } else {
      writeError(id, 'deadline_exceeded', 'Request deadline expired');
    }
    return;
  }

  switch (method) {
    case 'handshake':
      writeSuccess(id, buildHandshakeResult());
      return;

    case 'list_windows': {
      if (scenario.simulate_screen_lock) {
        writeError(id, 'screen_locked', 'Graphical session is locked');
        return;
      }
      const eligible = windows
        .filter((w) => !w.elevated)
        .map((w) => ({
          fingerprint: w.fingerprint,
          alias: w.alias,
          app_id: w.app_id,
          app_name: w.app_name,
          pid: w.pid,
          launch_id: w.launch_id,
          window_id: w.window_id,
          window_title: w.window_title,
          disambiguator: w.disambiguator,
          bounds_dip: scenario.wayland_no_bounds ? null : w.bounds_dip,
          focused: w.focused,
          occluded: w.occluded,
        }));
      writeSuccess(id, { windows: eligible });
      return;
    }

    case 'bind_window': {
      const fp = String(params.fingerprint ?? '');
      const leaseId = String(params.lease_id ?? '');
      const lockPath = typeof params.local_lock_path === 'string' ? params.local_lock_path : undefined;
      if (!fp || !leaseId) {
        writeError(id, 'invalid_params', 'bind_window requires fingerprint and lease_id');
        return;
      }
      if (scenario.simulate_screen_lock) {
        writeError(id, 'screen_locked', 'Graphical session is locked');
        return;
      }
      if (isDeniedFingerprintOrApp(fp)) {
        writeError(id, 'denied_target', 'Target application is excluded by Computer Use policy');
        return;
      }
      if (boundLease && boundLease.lease_id !== leaseId) {
        writeError(id, 'lock_busy', 'Another active lease is already bound');
        return;
      }
      const targetWin = findWindowByFingerprint(fp);
      if (!targetWin) {
        writeError(id, 'window_not_found', 'Exact target window instance not found');
        return;
      }
      if (targetWin.elevated || scenario.simulate_elevated_window) {
        writeError(id, 'elevated_target', 'Refusing elevated/UAC target window');
        return;
      }
      const lockRes = sessionLock.acquire(lockPath, leaseId);
      if (!lockRes.ok) {
        writeError(id, lockRes.code, lockRes.message);
        return;
      }
      boundLease = {
        lease_id: leaseId,
        window_id: targetWin.window_id,
        fingerprint: targetWin.fingerprint,
        launch_id: targetWin.launch_id,
      };
      activeSnapshot = null;
      requestStates.clear();
      persistState();
      writeSuccess(id, {
        bound: true,
        target_alias: targetWin.alias,
        bounds_dip: scenario.wayland_no_bounds ? null : targetWin.bounds_dip,
        app_name: targetWin.app_name,
        window_title: targetWin.window_title,
      });
      return;
    }

    case 'observe':
      if (!params.lease_id) {
        writeError(id, 'invalid_params', 'observe requires lease_id');
        return;
      }
      handleObserve(id, params);
      return;

    case 'act': {
      const leaseId = String(params.lease_id ?? '');
      const requestId = String(params.request_id ?? '');
      const snapshotId = String(params.snapshot_id ?? '');
      const ref = String(params.ref ?? '');
      const action = String(params.action ?? '');
      const isSemantic = action === 'press' || action === 'set_value';
      if (!leaseId || !requestId || !snapshotId || !action || (isSemantic && !ref)) {
        writeError(id, 'invalid_params', 'act requires lease_id, request_id, snapshot_id, and valid action parameters');
        return;
      }
      const delayMs = Number(scenario.delay_dispatch_ms ?? 0);
      if (delayMs > 0 && !params.prepare_only && !requestStates.has(requestId)) {
        const timer = setTimeout(() => {
          pendingTimers.delete(requestId);
          executeActImmediately(id, params);
        }, delayMs);
        pendingTimers.set(requestId, {
          timer,
          finishCancelled: () => {
            writeSuccess(id, {
              ok: false,
              delivery: 'not_dispatched',
              error_code: 'cancelled',
              error_message: 'Request cancelled before dispatch',
            });
          },
        });
        return;
      }
      executeActImmediately(id, params);
      return;
    }

    case 'cancel': {
      const requestId = String(params.request_id ?? '');
      if (!requestId) {
        writeError(id, 'invalid_params', 'cancel requires request_id');
        return;
      }
      const pending = pendingTimers.get(requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingTimers.delete(requestId);
        requestStates.set(requestId, 'cancelled_pre_dispatch');
        pending.finishCancelled();
        writeSuccess(id, {
          request_id: requestId,
          cancelled: true,
          delivery: 'not_dispatched',
        });
        return;
      }
      const cur = requestStates.get(requestId);
      if (cur === 'dispatched') {
        writeSuccess(id, { request_id: requestId, cancelled: false, delivery: 'dispatched' });
        return;
      }
      if (cur === 'unknown') {
        writeSuccess(id, { request_id: requestId, cancelled: false, delivery: 'unknown' });
        return;
      }
      requestStates.set(requestId, 'cancelled_pre_dispatch');
      writeSuccess(id, { request_id: requestId, cancelled: true, delivery: 'not_dispatched' });
      return;
    }

    case 'poll_window_state': {
      const leaseId = String(params.lease_id ?? '');
      if (!boundLease || boundLease.lease_id !== leaseId) {
        writeError(id, 'invalid_lease', 'Lease is not bound');
        return;
      }
      if (scenario.simulate_screen_lock) {
        writeSuccess(id, {
          alive: false,
          frontmost: false,
          bounds_dip: null,
          screen_locked: true,
          user_intervened: true,
          intervention_reason: 'screen_locked',
          is_minimized: false,
          occluded: true,
          human_click_hint_seq: 0,
          human_click_point_dip: null,
        });
        return;
      }
      const win = findBoundWindow();
      if (!win) {
        writeSuccess(id, {
          alive: false,
          frontmost: false,
          bounds_dip: null,
          screen_locked: false,
          user_intervened: true,
          intervention_reason: 'window_closed',
          is_minimized: false,
          occluded: true,
          human_click_hint_seq: 0,
          human_click_point_dip: null,
        });
        return;
      }
      if (scenario.simulate_takeover || scenario.simulate_double_click_takeover) {
        writeSuccess(id, {
          alive: true,
          frontmost: !scenario.simulate_takeover,
          bounds_dip: scenario.wayland_no_bounds ? null : win.bounds_dip,
          screen_locked: false,
          user_intervened: true,
          intervention_reason: scenario.simulate_double_click_takeover
            ? 'human_double_click_takeover'
            : 'user_takeover',
          is_minimized: Boolean(win.is_minimized || scenario.simulate_minimized),
          occluded: Boolean(win.occluded || scenario.simulate_occluded),
          human_click_hint_seq: Number(scenario.human_click_hint_seq ?? 0),
          human_click_point_dip: scenario.human_click_point_dip ?? null,
        });
        return;
      }
      writeSuccess(id, {
        alive: true,
        frontmost: scenario.simulate_background ? false : true,
        bounds_dip: scenario.wayland_no_bounds ? null : win.bounds_dip,
        screen_locked: false,
        user_intervened: false,
        intervention_reason: '',
        is_minimized: Boolean(win.is_minimized || scenario.simulate_minimized),
        occluded: Boolean(win.occluded || scenario.simulate_occluded),
        human_click_hint_seq: Number(scenario.human_click_hint_seq ?? 0),
        human_click_point_dip: scenario.human_click_point_dip ?? null,
      });
      return;
    }

    case 'release': {
      const leaseId = String(params.lease_id ?? '');
      if (boundLease && (!leaseId || boundLease.lease_id === leaseId)) {
        boundLease = null;
        activeSnapshot = null;
        requestStates.clear();
        sessionLock.release();
        persistState();
        writeSuccess(id, { released: true });
        return;
      }
      if (!boundLease) {
        sessionLock.release();
        persistState();
        writeSuccess(id, { released: true });
        return;
      }
      writeSuccess(id, { released: false });
      return;
    }

    case 'shutdown': {
      aborted = true;
      for (const [, pending] of pendingTimers) {
        clearTimeout(pending.timer);
      }
      pendingTimers.clear();
      boundLease = null;
      activeSnapshot = null;
      sessionLock.release();
      persistState();
      writeSuccess(id, { shutting_down: true });
      process.exit(0);
    }

    default:
      writeError(id, 'method_not_found', 'Unknown RPC method');
  }
}

persistState();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  handleLine(line);
});

rl.on('close', () => {
  aborted = true;
  for (const [, pending] of pendingTimers) {
    clearTimeout(pending.timer);
  }
  pendingTimers.clear();
  boundLease = null;
  activeSnapshot = null;
  sessionLock.release();
  persistState();
  logStderr('stdin EOF received; released locks and exiting cleanly');
  process.exit(0);
});
