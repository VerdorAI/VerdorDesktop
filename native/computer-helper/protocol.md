# Verdor Computer Helper Pipe Protocol (`protocol_version: 1`)

## 1. Transport & Process Lifecycle

- **Framing**: Newline-delimited JSON (NDJSON, UTF-8, one compact JSON object per `\n`-terminated line) over `stdin` (requests from Desktop main process) and `stdout` (responses from native helper).
- **No Network Ports**: The helper MUST NOT open any TCP/UDP sockets, HTTP listeners, or IPC ports outside its inherited `stdin`/`stdout` parent-child pipe.
- **Process Boundary**: Application discovery, first-time per-app user authorization (`computer_use.allowed_apps`), and safe no-shell launching (`verdor_computer_open_app`) live in the Electron main process (`src/main/computer/app-launcher.ts` & `computer-controller.ts`). The native helper remains strictly focused on session probing, window enumeration/binding, accessibility tree observation, and single-window action dispatch.
- **Logging Privacy Redaction**: Operational diagnostics go ONLY to `stderr`. **Zero plaintext user text, window titles, control labels/values, passwords, or screenshot bytes/Base64 may ever be written to `stderr`.**
- **Parent-Exit / Stdin EOF Contract**:
  - Reading `EOF` (or broken pipe) on `stdin` MUST immediately abort all queued/un-dispatched requests (marking them `not_dispatched`), clear in-memory snapshot refs, release the single-occupant graphical-session lock, and exit with status code `0`.
- **Monotonic Deadline Budget (`remaining_ms`)**:
  - Every request carries `remaining_ms` (> 0). Implementations MUST use a monotonic clock (`CLOCK_UPTIME_RAW` / `steady_clock` / `GetTickCount64`) and clamp each OS accessibility/UI call timeout to `min(remaining_ms, 5000)`. Requests whose budget has already expired MUST NOT dispatch OS side effects (`delivery: "not_dispatched"`, `error_code: "deadline_exceeded"`).

---

## 2. Envelope Format

### Request

```json
{
  "id": "req-1",
  "method": "handshake",
  "remaining_ms": 5000,
  "params": {}
}
```

- `id` (`string`, required): Caller correlation ID echoed in the response.
- `method` (`string`, required): One of `handshake`, `list_windows`, `bind_window`, `observe`, `act`, `cancel`, `poll_window_state`, `release`, `shutdown`.
- `remaining_ms` (`number`, required): Remaining wall-free monotonic milliseconds allowed for this call.
- `params` (`object`, required): Method-specific parameters object.

### Response

```json
{
  "id": "req-1",
  "ok": true,
  "result": { ... }
}
```

Or on transport/protocol/precondition RPC error:

```json
{
  "id": "req-1",
  "ok": false,
  "error": {
    "code": "invalid_request",
    "message": "Human-safe diagnostic message without user content"
  }
}
```

> **Note on `act` Responses**: `act` always returns an RPC envelope with `ok: true` and `result: { ok, delivery, error_code?, error_message?, bounds_dip?, action_point_dip? }` (unless the JSON envelope itself is malformed or parameters fail schema validation), so the caller always receives the unambiguous tri-state `delivery` (`"not_dispatched" | "dispatched" | "unknown"`).

---

## 3. Eligibility Denylist

`list_windows` MUST exclude, and `bind_window` MUST reject (`denied_target`), any window belonging to:

1. **Web Browsers**: Safari, Google Chrome, Chrome, Chromium, Arc, Firefox, Microsoft Edge, Brave, Opera, Vivaldi, Orion, Zen Browser (matched by bundle ID / executable name / app ID and normalized display name).
2. **Verdor Itself**: `dev.verdor.desktop`, `Verdor`, `VerdorDesktop`, `verdor-computer-helper`, as well as self PID and parent PID.
3. **Terminals & Shells**: Terminal, iTerm2, Warp, Alacritty, Kitty, WezTerm, Hyper, Ghostty, Konsole, xterm, `cmd.exe`, `powershell.exe`, `pwsh.exe`, `WindowsTerminal.exe`, `gnome-terminal`, `kgx`, `tilix`, `terminator`.
4. **System Settings & Auth/Credential Prompts**: macOS System Settings (`com.apple.systempreferences`), Windows Settings (`SystemSettings.exe`), Control Panel (`control.exe`), GNOME Settings (`gnome-control-center`), KDE System Settings, Keychain Access, 1Password, Bitwarden, KeePassXC, LastPass, Dashlane, OS credential/elevation dialogs (`SecurityAgent`, `CredentialUIBroker`).
5. **Elevated / Cross-Session Windows**: On Windows, processes running with elevated token (`TokenElevation`) or higher integrity level than the helper MUST be excluded from `list_windows` and rejected with `elevated_target`.

---

## 4. Methods

### 4.1 `handshake`

Params: `{}`

Result:

```json
{
  "protocol_version": 1,
  "platform": "darwin",
  "arch": "arm64",
  "session_type": "aqua",
  "helper_version": "0.1.0",
  "pid": 42100,
  "signing_subject": "dev.verdor.desktop.computer-helper",
  "capabilities": {
    "semantic_read": true,
    "semantic_write": true,
    "single_window_image": true,
    "overlay_positioning": true,
    "independent_stop_ready": true,
    "human_input_detection": true,
    "missing_requirements": []
  }
}
```

- `platform`: `"darwin" | "win32" | "linux"`
- `arch`: `"arm64" | "x64"`
- `session_type`: `"aqua" | "console" | "rdp" | "x11" | "wayland" | "headless"`
- **Linux `systemd-logind` Fallback**: On modern KDE Plasma / GNOME Wayland desktops, GUI apps run inside `user@<uid>.service/app.slice` where `GetSessionByPID` returns `NoSessionForPID`. The Linux helper MUST fall back to `org.freedesktop.login1.Manager.ListSessions` for the current `uid` to locate an active non-remote graphical (`wayland` / `x11`) session before declaring `headless`.
- **Occlusion Handling**: Being occluded by Verdor or another window does NOT prevent binding or semantic background execution on non-minimized windows; Desktop hides the visual DoF overlay while `occluded: true`.
- `signing_subject`: Code-signing identifier / subject on macOS (or `"ad-hoc"` / `"unsigned"`), certificate subject or `"unsigned"` on Windows, `"elf-unsigned"` / build identity on Linux.
- `capabilities.missing_requirements`: Machine-readable strings explaining degraded capabilities (e.g. `accessibility_permission`, `screen_recording_permission`, `console_graphical_session`, `screen_locked`, `x11_compositor_missing`, `wayland_window_bounds_unavailable`, `wayland_global_shortcuts_portal_missing`, `wayland_screencast_portal_missing`, `atspi_unavailable`, `independent_stop_entry_missing`).

### 4.2 `list_windows`

Params: `{}`

Result:

```json
{
  "windows": [
    {
      "fingerprint": "mac:4310:1734330000123:9081:1194022",
      "alias": "工单客户端 #9081",
      "app_id": "com.example.tickets",
      "app_name": "工单客户端",
      "pid": 4310,
      "launch_id": "1734330000123",
      "window_id": "9081",
      "window_title": "工单草稿",
      "disambiguator": "id=9081 · (120,140 820x620)",
      "bounds_dip": { "x": 120, "y": 140, "width": 820, "height": 620 },
      "focused": true,
      "occluded": false
    }
  ]
}
```

- `bounds_dip` may be `null` on Linux Wayland when global screen coordinates are unavailable.
- Duplicate-title windows MUST have distinct `fingerprint` and `disambiguator` values.

### 4.3 `bind_window`

Params:

```json
{
  "fingerprint": "mac:4310:1734330000123:9081:1194022",
  "lease_id": "lease-uuid-1",
  "local_lock_path": "/path/to/session.lock"
}
```

Behavior:

1. Rejects if graphical session is locked (`screen_locked`), headless (`session_unavailable`), denied (`denied_target`), or elevated (`elevated_target`).
2. Acquires the single-occupant graphical-session lock (`flock` in `0700` dir on POSIX, `CreateMutexW` + lock file on Windows). If another lease holds the lock, returns error `lock_busy`.
3. Binds the exact OS window instance (`PID + process launch timestamp/creation time + native handle/object + windowID/AT-SPI path`). **Never matches by window index or title alone.**

Result:

```json
{
  "bound": true,
  "target_alias": "工单客户端 #9081",
  "bounds_dip": { "x": 120, "y": 140, "width": 820, "height": 620 },
  "app_name": "工单客户端",
  "window_title": "工单草稿"
}
```

### 4.4 `observe`

Params:

```json
{
  "lease_id": "lease-uuid-1",
  "include_image": false,
  "max_image_bytes": 1048576,
  "bounds_only": false
}
```

Caps & Redaction:

- Tree traversal limits: max `320` nodes, max depth `18`, max `64 KiB` (`65536` bytes) serialized text, max `1 MiB` (`1048576` bytes) PNG image (`min(max_image_bytes, 1048576)`).
- Password / secure / protected controls MUST be emitted as `role: "password_field"`, with **`value` omitted** and `actions: []`.
- Each `observe` generates a new `snapshot_id` and invalidates all `ref` handles from prior snapshots.
- When `bounds_only` is `true`, skips AX/UIA/AT-SPI tree walk and image capture and only reports live `target_alive`, `frontmost`, and `bounds_dip`.
- When `include_image` is `true` and single-window proof/permission is unavailable or encoded PNG exceeds budget, omits `image_png_base64` and `image_mime_type`, sets `image_omitted_reason`, and still returns semantic `nodes[]`. Never falls back to full-screen capture + crop.

Result:

```json
{
  "snapshot_id": "snap_a1b2c3d4",
  "target_alive": true,
  "frontmost": true,
  "bounds_dip": { "x": 120, "y": 140, "width": 820, "height": 620 },
  "nodes": [
    {
      "ref": "r_9f8e7d6c5b4a",
      "role": "text_field",
      "label": "说明",
      "value": "待审核草稿",
      "actions": ["set_value"],
      "bounds_dip": { "x": 160, "y": 240, "width": 400, "height": 80 }
    },
    {
      "ref": "r_1a2b3c4d5e6f",
      "role": "password_field",
      "label": "密码",
      "actions": []
    },
    {
      "ref": "r_deadbeef0001",
      "role": "button",
      "label": "发送",
      "actions": ["press"],
      "bounds_dip": { "x": 500, "y": 540, "width": 90, "height": 34 }
    }
  ],
  "truncated": false
}
```

### 4.5 `act`

Params:

```json
{
  "lease_id": "lease-uuid-1",
  "request_id": "act-req-1",
  "snapshot_id": "snap_a1b2c3d4",
  "ref": "r_9f8e7d6c5b4a",
  "action": "set_value",
  "value": "已复核，请确认。",
  "expected_value": "待审核草稿",
  "prepare_only": false
}
```

Strict Pre-Dispatch Verification & Atomic Dispatch Point:

1. Verify `request_id` was neither previously dispatched (`duplicate_request`) nor cancelled (`cancelled`).
2. Verify `lease_id` matches the active lease and `snapshot_id` matches the latest unconsumed snapshot (`stale_snapshot`).
3. Re-verify `screen_locked == false`, active local graphical session, target not elevated (`elevated_target`), and bound window still alive and matching the exact bound instance fingerprint (`target_lost`). Semantic actions (`press`, `set_value`) and process/window-targeted background dispatches operate without requiring the bound window to be frontmost or stealing physical mouse/keyboard focus; physical cursor injection is strictly forbidden when the bound window is backgrounded or occluded, and when used on an unoccluded foreground custom control MUST restore the prior physical cursor position immediately.
4. Re-verify `ref` exists in the live OS window tree, matches its captured `role` (never `password_field`), still supports `action` (`press` or `set_value`, `control_rebuilt` if changed/gone), and if `expected_value` is present, its live value equals `expected_value` (`value_changed_before_dispatch`).
5. If `prepare_only == true`, return `{ ok: true, delivery: "not_dispatched", bounds_dip, action_point_dip }` without consuming `request_id` or calling OS mutation APIs.
6. **Serialized Dispatch Point**: Acquire the dispatch mutex, verify `request_id` was not cancelled in the meantime, atomically mark `request_id` as `dispatched`, invalidate `snapshot_id` / refs so subsequent actions require a fresh `observe`, and then invoke the platform API (`AXPress`/`AXValue`, UIA `Invoke`/`SetValue`, AT-SPI `DoAction`/`SetTextContents`).
7. If the OS API enters an ambiguous/timeout state after crossing the dispatch point, return `delivery: "unknown"` so the caller never blindly retries.

Result:

```json
{
  "ok": true,
  "delivery": "dispatched",
  "bounds_dip": { "x": 160, "y": 240, "width": 400, "height": 80 },
  "action_point_dip": { "x": 360, "y": 280 }
}
```

### 4.6 `cancel`

Params: `{ "request_id": "act-req-1", "lease_id": "lease-uuid-1", "reason": "user_cancelled" }`

Result:

```json
{
  "request_id": "act-req-1",
  "cancelled": true,
  "delivery": "not_dispatched"
}
```

- If `request_id` has not crossed the serialized dispatch point, it is marked cancelled immediately (`cancelled: true, delivery: "not_dispatched"`).
- If `request_id` already crossed the dispatch point, returns `cancelled: false` and the recorded delivery state (`"dispatched"` or `"unknown"`).

### 4.7 `poll_window_state`

Params: `{ "lease_id": "lease-uuid-1" }`

Result:

```json
{
  "alive": true,
  "frontmost": true,
  "bounds_dip": { "x": 120, "y": 140, "width": 820, "height": 620 },
  "screen_locked": false,
  "user_intervened": false,
  "intervention_reason": "",
  "is_minimized": false,
  "occluded": false,
  "human_click_hint_seq": 0,
  "human_click_point_dip": null
}
```

- Focus switching away from the bound window or background control value updates MUST NOT set `user_intervened: true`.
- Within the bound window, a single physical click increments `human_click_hint_seq` (with `human_click_point_dip`) so the client displays a non-intrusive reminder; a double-click (or second click within `1500ms`) sets `user_intervened: true` with `intervention_reason: "human_double_click_takeover"`.

### 4.8 `release`

Params: `{ "lease_id": "lease-uuid-1", "reason": "turn_finished" }`

Result: `{ "released": true }`

Clears all refs, snapshots, and pending un-dispatched requests for the lease and releases the graphical-session lock.

### 4.9 `shutdown`

Params: `{ "reason": "desktop_closing" }`

Result: `{ "shutting_down": true }`

Aborts un-dispatched actions, clears all state, releases locks, flushes `stdout`, and exits with code `0`.
