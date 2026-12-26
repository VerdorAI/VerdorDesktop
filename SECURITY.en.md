# Security Policy

[简体中文](./SECURITY.md) · **English**

The **Verdor Desktop & Web Dual-Runtime Workbench (`VerdorDesktop`)** adheres to **least-privilege isolation**, **zero-trust sandboxing**, and **zero-credential persistence in the renderer process**, safeguarding local workspaces, OS keychain credentials, cross-device links, and third-party plugin/artifact sandboxes.

## Client & Process Security Baseline

1. **Strict Electron Sandboxing & Four-Layer Isolation**:
   - All managed `BrowserWindow` instances lock `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`;
   - `src/preload/` exposes only strictly allowlisted bridges via `contextBridge` — `window.verdor` (main workbench) and the minimal isolated `window.verdorComputerControl` (computer-control overlay). Exposing raw `ipcRenderer`, `IpcRendererEvent`, or generic arbitrary-channel forwarders is strictly forbidden;
   - `src/renderer/` must never access `window.verdor`, Node, or Electron APIs directly; all host calls go through `@/platform` under runtime capability gates. `src/shared/` maintains zero Node / Electron / DOM dependencies.
2. **CSP, Privileged Schemes & Plugin/Artifact Sandboxes**:
   - The top-level `index.html` enforces a strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'`); `src/main/app/permissions.ts` grants only `local-fonts` and `clipboard-sanitized-write` to the same-origin main window, denying privilege escalation from plugin or preview partitions;
   - `ui.iframe@v1` plugin views run inside `<iframe sandbox="allow-scripts">` on per-`(daemonId, pluginId)` 26-char hashed isolated `verdor-plugin://` origins, validating `postMessage` on both `event.source` and `event.origin`;
   - Web artifacts run on per-artifact 26-char hashed isolated `verdor-artifact://` origins in Electron (pre-intercepting path traversal before `new URL()` normalization, enforcing `Cache-Control: no-store` on HTML responses) and on opaque-origin `/artifact-sandbox.html` without `allow-same-origin` in Web SPA mode;
   - `src/main/app/network-guard.ts` centrally holds `session.defaultSession.webRequest.onBeforeRequest` and `will-download` guards, traversing ancestor frame chains to block `<iframe srcdoc>`/`data:` egress bypasses, enforcing the 7 read-only HTTPS CDN allowlist / strict offline mode, and requiring an OS "Save As" confirmation dialog for all artifact downloads.
3. **Credential Isolation, Local Communication Checks & Supply-Chain Verification**:
   - Model API keys, OAuth refresh tokens, `vhub_` node tokens, and `vdir_` direct tokens are **never persisted in the renderer process or `localStorage`**;
   - `~/.verdor/desktop/` enforces directory mode `0700`, file mode `0600`, and `lstatSync` symlink rejection: `DesktopStore` stores only non-secret preferences, remote profiles, and window bounds; Hub sessions (`hub_session.enc.json`) and direct credentials (`direct_credentials.enc.json`) are persisted encrypted only when OS `safeStorage` is available, falling back explicitly to process memory otherwise;
   - Remote and multi-device links enforce Direct TLS leaf-certificate SHA-256 pinning, TOFU public-key verification (`known_daemons.json`, refusing silent fallback on corruption), direct-endpoint SSRF filtering, and ECDSA P-256 signature validation. Public `verdor://` deep-link secrets are held briefly in a main-process single-use memory slot and redacted from all logs;
   - Bundled baseline daemon binaries (`resources/bin/verdor.gz`), on-demand downloads, and Track-B in-app self-replacing updates enforce dual SHA-256 + Ed25519 offline public-key verification and anti-downgrade checks (env-var public-key overrides are disabled in packaged builds);
   - Native helper binaries (`native/`, computer control and macOS notch island) listen on zero network ports, communicate strictly over parent-child `stdin`/`stdout` NDJSON pipes, never print user plaintext/passwords/screenshots to `stderr`, and terminate automatically when the parent exits.

## Responsible Vulnerability Disclosure

If you discover a sandbox escape, Preload/IPC privilege escalation, XSS, path traversal, SSRF, credential leak, signature verification bypass, or native helper escalation risk in `VerdorDesktop`, **please do not disclose exploit details in a public Issue or Pull Request**.

Please contact us privately through either channel:

1. **GitHub Security Advisories (Recommended)**: Submit a private vulnerability report at the [VerdorDesktop Security Advisories page](https://github.com/VerdorAI/VerdorDesktop/security/advisories/new);
2. **Security Response Email**: Send details (including affected versions, OS/runtime mode, and minimal reproduction steps) to <gm@x-lf.cn> (preferably with `[VerdorDesktop Security]` in the subject line).

We will acknowledge receipt within **72 hours**, verify the issue promptly, and coordinate remediation, regression tests, and security advisories.
