import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
#if canImport(Darwin)
import Darwin
#endif

private typealias AXUIElementGetWindowFn = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError

private let resolvedAXGetWindow: AXUIElementGetWindowFn? = {
    let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)
    guard let sym = dlsym(rtldDefault, "_AXUIElementGetWindow") else {
        return nil
    }
    return unsafeBitCast(sym, to: AXUIElementGetWindowFn.self)
}()

func getCGWindowID(for axWindow: AXUIElement) -> CGWindowID? {
    guard let fn = resolvedAXGetWindow else { return nil }
    var wid: CGWindowID = 0
    let err = fn(axWindow, &wid)
    if err == .success && wid != 0 {
        return wid
    }
    return nil
}

// MARK: - Strict Eligibility Denylist

enum EligibilityPolicy {
    private static let deniedBundleIDs: Set<String> = [
        // Browsers
        "com.apple.safari",
        "com.apple.safaritechnologypreview",
        "com.google.chrome",
        "com.google.chrome.canary",
        "com.google.chrome.beta",
        "com.google.chrome.dev",
        "org.chromium.chromium",
        "company.thebrowser.browser", // Arc
        "org.mozilla.firefox",
        "org.mozilla.firefoxdeveloperedition",
        "org.mozilla.nightly",
        "com.microsoft.edgemac",
        "com.microsoft.edgemac.beta",
        "com.microsoft.edgemac.dev",
        "com.brave.browser",
        "com.brave.browser.beta",
        "com.operasoftware.opera",
        "com.vivaldi.vivaldi",
        "com.kagi.kagimacos", // Orion
        "app.zen-browser.zen",
        // Verdor itself
        "dev.verdor.desktop",
        "dev.verdor.computer-helper",
        // Terminals
        "com.apple.terminal",
        "com.googlecode.iterm2",
        "dev.warp.warp-stable",
        "dev.warp.warp",
        "org.alacritty",
        "net.kovidgoyal.kitty",
        "com.github.wez.wezterm",
        "co.zeit.hyper",
        "com.mitchellh.ghostty",
        "com.panic.prompt",
        // System Settings & Auth / Password Managers
        "com.apple.systempreferences",
        "com.apple.keychainaccess",
        "com.1password.1password",
        "com.agilebits.onepassword7",
        "com.bitwarden.desktop",
        "org.keepassxc.keepassxc",
        "com.lastpass.lastpass",
        "com.dashlane.dashlane",
        "com.apple.securityagent",
        "com.apple.localauthentication.uiagent"
    ]

    private static let deniedAppNames: Set<String> = [
        "safari",
        "safari technology preview",
        "google chrome",
        "chrome",
        "chromium",
        "arc",
        "firefox",
        "microsoft edge",
        "edge",
        "brave",
        "brave browser",
        "opera",
        "vivaldi",
        "orion",
        "zen",
        "zen browser",
        "verdor",
        "verdor desktop",
        "terminal",
        "iterm",
        "iterm2",
        "warp",
        "alacritty",
        "kitty",
        "wezterm",
        "hyper",
        "ghostty",
        "system settings",
        "system preferences",
        "keychain access",
        "1password",
        "bitwarden",
        "keepassxc",
        "lastpass",
        "dashlane"
    ]

    static func isDenied(bundleID: String?, appName: String?) -> Bool {
        if let bid = bundleID?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !bid.isEmpty {
            if deniedBundleIDs.contains(bid) || bid.hasPrefix("dev.verdor.") {
                return true
            }
        }
        if let name = appName?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !name.isEmpty {
            if deniedAppNames.contains(name) {
                return true
            }
        }
        return false
    }
}

// MARK: - Bound Window & Snapshot State

struct SnapshotNodeEntry {
    let ref: String
    let element: AXUIElement
    let canonicalRole: String
    let allowedActions: [String]
    let baselineValue: String?
    let boundsDip: BoundsDIP?
}

struct ActiveSnapshot {
    let snapshotId: String
    let refs: [String: SnapshotNodeEntry]
    let focusedElementHash: UInt?
    let trackedValues: [(AXUIElement, String)]
}

struct BoundWindowContext {
    let leaseId: String
    let fingerprint: String
    let targetAlias: String
    let appId: String
    let appName: String
    let windowTitle: String
    let pid: pid_t
    let launchId: String
    let cgWindowID: CGWindowID
    let appElement: AXUIElement
    let windowElement: AXUIElement
}

// MARK: - AX Window Engine

final class AXWindowEngine {
    private let sessionLock: GraphicalSessionLock
    private let requestRegistry: RequestRegistry
    private let selfPID: pid_t = ProcessInfo.processInfo.processIdentifier
    let verdorParentPID: pid_t = getppid()
    let clickWatcher: HumanWindowClickWatcher

    private(set) var bound: BoundWindowContext?
    private(set) var currentSnapshot: ActiveSnapshot?

    init(sessionLock: GraphicalSessionLock, requestRegistry: RequestRegistry) {
        self.sessionLock = sessionLock
        self.requestRegistry = requestRegistry
        self.clickWatcher = HumanWindowClickWatcher(
            selfPID: ProcessInfo.processInfo.processIdentifier,
            verdorParentPID: getppid()
        )
    }

    // MARK: - List Windows

    func listWindows(deadline: MonotonicDeadline) -> Result<ListWindowsResult, HelperCallError> {
        let sec = SessionSecurity.inspect()
        guard sec.onConsole else {
            return .failure(HelperCallError(code: "session_unavailable", message: "No active local console graphical session"))
        }
        guard !sec.screenLocked else {
            return .failure(HelperCallError(code: "screen_locked", message: "Graphical session is locked"))
        }
        guard sec.axTrusted else {
            return .failure(HelperCallError(code: "accessibility_permission_missing", message: "Accessibility permission not granted"))
        }

        let cgInfoMap = loadCGWindowInfoMap()
        let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let timeoutSec = min(deadline.osTimeoutSeconds, 1.5)

        var descriptors: [WindowDescriptor] = []
        for app in NSWorkspace.shared.runningApplications {
            if deadline.isExpired { break }
            guard app.activationPolicy == .regular else { continue }
            let pid = app.processIdentifier
            if pid == selfPID || pid == verdorParentPID { continue }

            let bundleID = app.bundleIdentifier ?? ""
            let appName = app.localizedName ?? bundleID
            if EligibilityPolicy.isDenied(bundleID: bundleID, appName: appName) {
                continue
            }

            let launchId = resolveLaunchId(app: app, pid: pid)
            let appEl = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(appEl, timeoutSec)

            guard let axWindows = copyAXElementArray(appEl, attribute: kAXWindowsAttribute as CFString), !axWindows.isEmpty else {
                continue
            }

            let focusedAXWin = copyAXElement(appEl, attribute: kAXFocusedWindowAttribute as CFString)

            for axWin in axWindows {
                if isAXMinimized(axWin) { continue }
                guard let wid = getCGWindowID(for: axWin) else { continue }
                let cgInfo = cgInfoMap[wid]
                if let info = cgInfo, info.ownerPID != pid { continue }

                let bounds = cgInfo?.bounds ?? readAXBounds(axWin) ?? BoundsDIP(x: 0, y: 0, width: 0, height: 0)
                if bounds.width <= 1 || bounds.height <= 1 { continue }

                let title = copyAXString(axWin, attribute: kAXTitleAttribute as CFString)
                    ?? cgInfo?.title
                    ?? ""
                let axHash = CFHash(axWin)
                let fingerprint = "mac:\(pid):\(launchId):\(wid):\(axHash)"
                let alias = "\(appName.isEmpty ? "App" : appName) #\(wid)"
                let disambiguator = "id=\(wid) · (\(Int(bounds.x)),\(Int(bounds.y)) \(Int(bounds.width))x\(Int(bounds.height)))"
                let isFocused = (frontPID == pid) && (focusedAXWin != nil && CFEqual(focusedAXWin!, axWin))
                let isOccluded = !(cgInfo?.isOnscreen ?? true)

                descriptors.append(
                    WindowDescriptor(
                        fingerprint: fingerprint,
                        alias: alias,
                        appId: bundleID.isEmpty ? "pid.\(pid)" : bundleID,
                        appName: appName.isEmpty ? "Unknown" : appName,
                        pid: pid,
                        launchId: launchId,
                        windowId: String(wid),
                        windowTitle: title,
                        disambiguator: disambiguator,
                        boundsDip: bounds,
                        focused: isFocused,
                        occluded: isOccluded
                    )
                )
            }
        }

        return .success(ListWindowsResult(windows: descriptors))
    }

    // MARK: - Bind Window

    func bindWindow(
        fingerprint: String,
        leaseId: String,
        localLockPath: String?,
        deadline: MonotonicDeadline
    ) -> Result<BindWindowResult, HelperCallError> {
        let sec = SessionSecurity.inspect()
        guard sec.onConsole else {
            return .failure(HelperCallError(code: "session_unavailable", message: "No active local console graphical session"))
        }
        guard !sec.screenLocked else {
            return .failure(HelperCallError(code: "screen_locked", message: "Screen is locked"))
        }
        guard sec.axTrusted else {
            return .failure(HelperCallError(code: "accessibility_permission_missing", message: "Accessibility permission not granted"))
        }

        if let existing = bound, existing.leaseId != leaseId {
            return .failure(HelperCallError(code: "lock_busy", message: "Another active lease is already bound"))
        }

        guard let parsed = parseMacFingerprint(fingerprint) else {
            return .failure(HelperCallError(code: "invalid_fingerprint", message: "Malformed window fingerprint"))
        }
        guard parsed.pid != selfPID && parsed.pid != verdorParentPID else {
            return .failure(HelperCallError(code: "denied_target", message: "Cannot bind Verdor or helper window"))
        }

        guard let app = NSRunningApplication(processIdentifier: parsed.pid), !app.isTerminated else {
            return .failure(HelperCallError(code: "window_not_found", message: "Target process is no longer running"))
        }
        let bundleID = app.bundleIdentifier ?? ""
        let appName = app.localizedName ?? bundleID
        if EligibilityPolicy.isDenied(bundleID: bundleID, appName: appName) {
            return .failure(HelperCallError(code: "denied_target", message: "Target application is excluded by Computer Use policy"))
        }

        let actualLaunchId = resolveLaunchId(app: app, pid: parsed.pid)
        guard actualLaunchId == parsed.launchId else {
            return .failure(HelperCallError(code: "target_lost", message: "Target process launch instance changed"))
        }

        let appEl = AXUIElementCreateApplication(parsed.pid)
        AXUIElementSetMessagingTimeout(appEl, min(deadline.osTimeoutSeconds, 1.5))
        // 静默请求 Chromium/Electron 类应用开启语义无障碍树暴露；不支持的自绘软件会安全忽略。
        _ = AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)

        guard let axWindows = copyAXElementArray(appEl, attribute: kAXWindowsAttribute as CFString) else {
            return .failure(HelperCallError(code: "window_not_found", message: "Unable to query application windows"))
        }

        var matchedWindow: AXUIElement?
        for candidate in axWindows {
            if let wid = getCGWindowID(for: candidate),
               wid == parsed.cgWindowID,
               CFHash(candidate) == parsed.axHash {
                matchedWindow = candidate
                break
            }
        }

        guard let targetWin = matchedWindow else {
            return .failure(HelperCallError(code: "window_not_found", message: "Exact target window instance not found"))
        }

        do {
            try sessionLock.acquire(requestedPath: localLockPath)
        } catch let lockErr as GraphicalSessionLock.LockError {
            return .failure(HelperCallError(code: lockErr.code, message: lockErr.message))
        } catch {
            return .failure(HelperCallError(code: "lock_io_failed", message: "Failed to acquire session lock"))
        }

        let cgMap = loadCGWindowInfoMap()
        let bounds = cgMap[parsed.cgWindowID]?.bounds ?? readAXBounds(targetWin) ?? BoundsDIP(x: 0, y: 0, width: 0, height: 0)
        let title = copyAXString(targetWin, attribute: kAXTitleAttribute as CFString)
            ?? cgMap[parsed.cgWindowID]?.title
            ?? ""
        let alias = "\(appName.isEmpty ? "App" : appName) #\(parsed.cgWindowID)"

        let boundCtx = BoundWindowContext(
            leaseId: leaseId,
            fingerprint: fingerprint,
            targetAlias: alias,
            appId: bundleID.isEmpty ? "pid.\(parsed.pid)" : bundleID,
            appName: appName.isEmpty ? "Unknown" : appName,
            windowTitle: title,
            pid: parsed.pid,
            launchId: actualLaunchId,
            cgWindowID: parsed.cgWindowID,
            appElement: appEl,
            windowElement: targetWin
        )
        self.bound = boundCtx
        self.currentSnapshot = nil
        self.requestRegistry.reset()

        // 严格遵守非抢占原则：绑定时不强行将目标窗口拉至前台，仅启动受控窗内只读点击监听器（单击提醒、双击接管）。
        let liveBounds = loadCGWindowInfoMap()[parsed.cgWindowID]?.bounds ?? bounds
        self.clickWatcher.start(windowID: parsed.cgWindowID, pid: parsed.pid, bounds: liveBounds)

        return .success(
            BindWindowResult(
                bound: true,
                targetAlias: alias,
                boundsDip: liveBounds,
                appName: appName.isEmpty ? "Unknown" : appName,
                windowTitle: title
            )
        )
    }

    // MARK: - Observe

    func observe(
        leaseId: String,
        includeImage: Bool,
        maxImageBytes: Int,
        boundsOnly: Bool,
        deadline: MonotonicDeadline
    ) -> Result<ObserveResult, HelperCallError> {
        let sec = SessionSecurity.inspect()
        guard sec.onConsole else {
            return .failure(HelperCallError(code: "session_unavailable", message: "No active local console graphical session"))
        }
        guard !sec.screenLocked else {
            return .failure(HelperCallError(code: "screen_locked", message: "Screen is locked"))
        }
        guard sec.axTrusted else {
            return .failure(HelperCallError(code: "accessibility_permission_missing", message: "Accessibility permission not granted"))
        }

        guard let ctx = bound, ctx.leaseId == leaseId else {
            return .failure(HelperCallError(code: "invalid_lease", message: "Lease is not bound"))
        }

        let verify = verifyBoundWindow(ctx: ctx, timeoutSec: deadline.osTimeoutSeconds)
        guard verify.alive else {
            return .failure(HelperCallError(code: "target_lost", message: verify.reason ?? "Bound window no longer exists"))
        }
        self.clickWatcher.updateBounds(verify.boundsDip)

        let snapshotId = generateOpaqueRef(prefix: "snap")

        if boundsOnly {
            return .success(
                ObserveResult(
                    snapshotId: snapshotId,
                    targetAlive: true,
                    frontmost: verify.frontmost,
                    boundsDip: verify.boundsDip,
                    nodes: [],
                    truncated: false,
                    truncatedReason: nil,
                    imagePngBase64: nil,
                    imageMimeType: nil,
                    imageOmittedReason: nil
                )
            )
        }

        var nodes: [ObserveNode] = []
        var refMap: [String: SnapshotNodeEntry] = [:]
        var trackedValues: [(AXUIElement, String)] = []
        var truncated = false
        var truncatedReason: String? = nil
        var usedTextBytes = 0

        walkAXTree(
            element: ctx.windowElement,
            depth: 0,
            timeoutSec: deadline.osTimeoutSeconds,
            deadline: deadline,
            nodes: &nodes,
            refMap: &refMap,
            trackedValues: &trackedValues,
            usedTextBytes: &usedTextBytes,
            truncated: &truncated,
            truncatedReason: &truncatedReason
        )

        let focusedEl = copyAXElement(ctx.appElement, attribute: kAXFocusedUIElementAttribute as CFString)
        let focusedHash = focusedEl.map { CFHash($0) }

        self.currentSnapshot = ActiveSnapshot(
            snapshotId: snapshotId,
            refs: refMap,
            focusedElementHash: focusedHash,
            trackedValues: trackedValues
        )

        var imageB64: String? = nil
        var imageMime: String? = nil
        var imageOmittedReason: String? = nil

        if includeImage {
            let outcome = WindowCapture.captureSingleWindow(
                windowID: ctx.cgWindowID,
                ownerPID: ctx.pid,
                maxBytes: maxImageBytes > 0 ? maxImageBytes : MAX_OBSERVE_IMAGE_BYTES,
                timeoutMs: deadline.remainingMs
            )
            imageB64 = outcome.base64Png
            imageMime = outcome.mimeType
            imageOmittedReason = outcome.omittedReason
        }

        return .success(
            ObserveResult(
                snapshotId: snapshotId,
                targetAlive: true,
                frontmost: verify.frontmost,
                boundsDip: verify.boundsDip,
                nodes: nodes,
                truncated: truncated,
                truncatedReason: truncatedReason,
                imagePngBase64: imageB64,
                imageMimeType: imageMime,
                imageOmittedReason: imageOmittedReason
            )
        )
    }

    // MARK: - Act

    func act(
        leaseId: String,
        requestId: String,
        snapshotId: String,
        ref: String,
        action: String,
        value: String?,
        expectedValue: String?,
        ratioX: Double? = nil,
        ratioY: Double? = nil,
        button: String? = nil,
        clicks: Int? = nil,
        key: String? = nil,
        deltaX: Int? = nil,
        deltaY: Int? = nil,
        prepareOnly: Bool,
        deadline: MonotonicDeadline
    ) -> ActResult {
        if deadline.isExpired {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "deadline_exceeded", errorMessage: "Request deadline already expired", boundsDip: nil, actionPointDip: nil)
        }

        let preCheck = requestRegistry.checkPreDispatch(requestId: requestId)
        if !preCheck.allowed {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: preCheck.errorCode, errorMessage: preCheck.errorMessage, boundsDip: nil, actionPointDip: nil)
        }

        guard let ctx = bound, ctx.leaseId == leaseId else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_lease", errorMessage: "Lease is not active", boundsDip: nil, actionPointDip: nil)
        }

        let sec = SessionSecurity.inspect()
        guard sec.onConsole else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "session_unavailable", errorMessage: "No active local console graphical session", boundsDip: nil, actionPointDip: nil)
        }
        guard !sec.screenLocked else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "screen_locked", errorMessage: "Screen is locked", boundsDip: nil, actionPointDip: nil)
        }
        guard sec.axTrusted else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "accessibility_permission_missing", errorMessage: "Accessibility permission revoked", boundsDip: nil, actionPointDip: nil)
        }

        let verify = verifyBoundWindow(ctx: ctx, timeoutSec: deadline.osTimeoutSeconds)
        guard verify.alive else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "target_lost", errorMessage: verify.reason ?? "Bound window lost", boundsDip: nil, actionPointDip: nil)
        }
        self.clickWatcher.updateBounds(verify.boundsDip)

        guard let snap = currentSnapshot, snap.snapshotId == snapshotId else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "stale_snapshot", errorMessage: "Snapshot is stale or superseded; call observe first", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        if action == "click" || action == "scroll" || action == "type" || action == "key" {
            return executeWindowScopedInputAction(
                ctx: ctx,
                snap: snap,
                verify: verify,
                requestId: requestId,
                action: action,
                value: value,
                ratioX: ratioX,
                ratioY: ratioY,
                button: button,
                clicks: clicks,
                key: key,
                deltaX: deltaX,
                deltaY: deltaY,
                prepareOnly: prepareOnly,
                deadline: deadline
            )
        }

        guard let entry = snap.refs[ref] else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_rebuilt", errorMessage: "Referenced control not found in snapshot", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        if entry.canonicalRole == "password_field" || isPasswordElement(entry.element) {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Password or protected fields cannot be targeted", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        guard action == "press" || action == "set_value" else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "unsupported_action", errorMessage: "Only press and set_value actions are supported", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        guard entry.allowedActions.contains(action) else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "action_not_allowed", errorMessage: "Control does not permit requested action", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        if action == "set_value" && value == nil {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "missing_value", errorMessage: "set_value requires a string value", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        // Live element re-verification
        AXUIElementSetMessagingTimeout(entry.element, deadline.osTimeoutSeconds)
        guard let liveRole = copyAXString(entry.element, attribute: kAXRoleAttribute as CFString) else {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_rebuilt", errorMessage: "Control is no longer valid in accessibility tree", boundsDip: verify.boundsDip, actionPointDip: nil)
        }
        if isPasswordElement(entry.element) {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Control became a protected/password field", boundsDip: verify.boundsDip, actionPointDip: nil)
        }
        if mapCanonicalRole(axRole: liveRole, axSubrole: copyAXString(entry.element, attribute: kAXSubroleAttribute as CFString), protectedFlag: false) != entry.canonicalRole {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_rebuilt", errorMessage: "Control role changed before dispatch", boundsDip: verify.boundsDip, actionPointDip: nil)
        }
        if copyAXBool(entry.element, attribute: kAXEnabledAttribute as CFString) == false {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_disabled", errorMessage: "Control is disabled", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        if action == "press" {
            let liveActions = copyAXActionNames(entry.element)
            if resolvePressableAXAction(from: liveActions) == nil {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_rebuilt", errorMessage: "Control no longer supports press action", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
        } else {
            var settable = DarwinBoolean(false)
            let err = AXUIElementIsAttributeSettable(entry.element, kAXValueAttribute as CFString, &settable)
            if err != .success || !settable.boolValue {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "control_rebuilt", errorMessage: "Control AXValue is no longer settable", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
        }

        if let expVal = expectedValue {
            let liveVal = copyAXString(entry.element, attribute: kAXValueAttribute as CFString) ?? ""
            if liveVal != expVal {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "value_changed_before_dispatch", errorMessage: "Control value changed before dispatch", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
        }

        let elemBounds = readAXBounds(entry.element)
        let actionPoint = elemBounds.map {
            PointDIP(x: $0.x + $0.width / 2.0, y: $0.y + $0.height / 2.0)
        }

        if prepareOnly {
            return ActResult(
                ok: true,
                delivery: .notDispatched,
                errorCode: nil,
                errorMessage: nil,
                boundsDip: elemBounds,
                actionPointDip: actionPoint
            )
        }

        if deadline.isExpired {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "deadline_exceeded", errorMessage: "Budget exhausted before dispatch point", boundsDip: elemBounds, actionPointDip: actionPoint)
        }

        // SERIALIZED DISPATCH POINT: consume request_id right before invoking OS API
        let dispatchGate = requestRegistry.tryEnterDispatchPoint(requestId: requestId)
        if !dispatchGate.entered {
            return ActResult(
                ok: false,
                delivery: .notDispatched,
                errorCode: dispatchGate.errorCode,
                errorMessage: dispatchGate.errorMessage,
                boundsDip: elemBounds,
                actionPointDip: actionPoint
            )
        }

        // Consume current snapshot refs so caller must re-observe
        self.currentSnapshot = nil

        let axResult: AXError
        if action == "press" {
            let pressAction = resolvePressableAXAction(from: copyAXActionNames(entry.element)) ?? (kAXPressAction as String)
            axResult = AXUIElementPerformAction(entry.element, pressAction as CFString)
        } else {
            axResult = AXUIElementSetAttributeValue(
                entry.element,
                kAXValueAttribute as CFString,
                (value ?? "") as CFTypeRef
            )
        }

        if axResult == .success {
            return ActResult(
                ok: true,
                delivery: .dispatched,
                errorCode: nil,
                errorMessage: nil,
                boundsDip: elemBounds,
                actionPointDip: actionPoint
            )
        }
        if axResult == .cannotComplete {
            requestRegistry.markOutcomeUnknown(requestId: requestId)
            return ActResult(
                ok: false,
                delivery: .unknown,
                errorCode: "post_dispatch_unknown",
                errorMessage: "AX action outcome uncertain after dispatch (ax=\(axResult.rawValue))",
                boundsDip: elemBounds,
                actionPointDip: actionPoint
            )
        }
        return ActResult(
            ok: false,
            delivery: .dispatched,
            errorCode: "os_action_failed",
            errorMessage: "AX action returned error \(axResult.rawValue)",
            boundsDip: elemBounds,
            actionPointDip: actionPoint
        )
    }

    // MARK: - Window-Scoped Universal Input Actions (click / scroll / type / key)

    private func resolveWindowNormalizedPoint(bounds: BoundsDIP, ratioX: Double?, ratioY: Double?) -> PointDIP? {
        guard let rx = ratioX, let ry = ratioY,
              rx.isFinite, ry.isFinite,
              rx >= 0.0, rx <= 1.0,
              ry >= 0.0, ry <= 1.0,
              bounds.width > 1.0, bounds.height > 1.0 else {
            return nil
        }
        let clampedRx = min(max(rx, 0.005), 0.995)
        let clampedRy = min(max(ry, 0.005), 0.995)
        return PointDIP(
            x: bounds.x + clampedRx * bounds.width,
            y: bounds.y + clampedRy * bounds.height
        )
    }

    private func isFocusedElementPassword(ctx: BoundWindowContext) -> Bool {
        if let focused = copyAXElement(ctx.appElement, attribute: kAXFocusedUIElementAttribute as CFString) {
            return isPasswordElement(focused)
        }
        return false
    }

    private func executeWindowScopedInputAction(
        ctx: BoundWindowContext,
        snap: ActiveSnapshot,
        verify: WindowVerifyResult,
        requestId: String,
        action: String,
        value: String?,
        ratioX: Double?,
        ratioY: Double?,
        button: String?,
        clicks: Int?,
        key: String?,
        deltaX: Int?,
        deltaY: Int?,
        prepareOnly: Bool,
        deadline: MonotonicDeadline
    ) -> ActResult {
        var actionPoint: PointDIP? = nil

        switch action {
        case "click":
            guard let pt = resolveWindowNormalizedPoint(bounds: verify.boundsDip, ratioX: ratioX, ratioY: ratioY) else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "click requires valid ratio_x and ratio_y in [0, 1]", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
            let btn = (button ?? "left").lowercased()
            guard btn == "left" || btn == "right" else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "button must be left or right", boundsDip: verify.boundsDip, actionPointDip: pt)
            }
            let cnt = clicks ?? 1
            guard cnt >= 1 && cnt <= 2 else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "clicks must be 1 or 2", boundsDip: verify.boundsDip, actionPointDip: pt)
            }
            actionPoint = pt

        case "scroll":
            guard let pt = resolveWindowNormalizedPoint(bounds: verify.boundsDip, ratioX: ratioX, ratioY: ratioY) else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "scroll requires valid ratio_x and ratio_y in [0, 1]", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
            let dx = deltaX ?? 0
            let dy = deltaY ?? 0
            guard (dx != 0 || dy != 0) && abs(dx) <= 2000 && abs(dy) <= 2000 else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "scroll requires non-zero delta within [-2000, 2000]", boundsDip: verify.boundsDip, actionPointDip: pt)
            }
            actionPoint = pt

        case "type":
            guard let text = value, !text.isEmpty, text.count <= 2000 else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "type requires non-empty value up to 2000 characters", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
            if ratioX != nil || ratioY != nil {
                guard let pt = resolveWindowNormalizedPoint(bounds: verify.boundsDip, ratioX: ratioX, ratioY: ratioY) else {
                    return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "type optional ratio_x/ratio_y must both be in [0, 1]", boundsDip: verify.boundsDip, actionPointDip: nil)
                }
                actionPoint = pt
            }
            if isFocusedElementPassword(ctx: ctx) && actionPoint == nil {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Password or protected fields cannot be targeted", boundsDip: verify.boundsDip, actionPointDip: nil)
            }

        case "key":
            guard let rawKey = key?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
                  resolveAllowedKeySpec(rawKey) != nil else {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "invalid_argument", errorMessage: "Unsupported or forbidden key shortcut", boundsDip: verify.boundsDip, actionPointDip: nil)
            }
            if isFocusedElementPassword(ctx: ctx) {
                return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Password or protected fields cannot be targeted", boundsDip: verify.boundsDip, actionPointDip: nil)
            }

        default:
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "unsupported_action", errorMessage: "Unsupported action", boundsDip: verify.boundsDip, actionPointDip: nil)
        }

        if prepareOnly {
            return ActResult(
                ok: true,
                delivery: .notDispatched,
                errorCode: nil,
                errorMessage: nil,
                boundsDip: verify.boundsDip,
                actionPointDip: actionPoint
            )
        }

        if deadline.isExpired {
            return ActResult(ok: false, delivery: .notDispatched, errorCode: "deadline_exceeded", errorMessage: "Budget exhausted before dispatch point", boundsDip: verify.boundsDip, actionPointDip: actionPoint)
        }

        // SERIALIZED DISPATCH POINT: consume request_id right before invoking OS AX / CGEvent API
        let dispatchGate = requestRegistry.tryEnterDispatchPoint(requestId: requestId)
        if !dispatchGate.entered {
            return ActResult(
                ok: false,
                delivery: .notDispatched,
                errorCode: dispatchGate.errorCode,
                errorMessage: dispatchGate.errorMessage,
                boundsDip: verify.boundsDip,
                actionPointDip: actionPoint
            )
        }

        // Consume current snapshot so caller must re-observe after mutation
        self.currentSnapshot = nil

        // 使用独立 privateState 避免污染用户真实键盘修饰键与物理鼠标状态。
        let source = CGEventSource(stateID: .privateState)
        let isForegroundUnoccluded = verify.frontmost && !verify.occluded && !verify.isMinimized
        var dispatchedOk = false

        switch action {
        case "click":
            if let pt = actionPoint {
                let isRight = (button ?? "left").lowercased() == "right"
                let cnt = clicks ?? 1
                // Tier 1: 左键单击优先自动升格为纯后台 AX 命中（零物理鼠标移动、零焦点抢占）。
                if !isRight && cnt == 1 {
                    let axOutcome = trySemanticAXClickAt(
                        ctx: ctx,
                        point: pt,
                        snap: snap,
                        timeoutSec: deadline.osTimeoutSeconds
                    )
                    if axOutcome == .passwordForbidden {
                        return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Password or protected fields cannot be targeted", boundsDip: verify.boundsDip, actionPointDip: actionPoint)
                    }
                    if axOutcome == .dispatched {
                        dispatchedOk = true
                        break
                    }
                }
                // Tier 3 (仅当前台且未遮挡的自绘控件): 极速点击并毫秒级归还物理鼠标原位；
                // Tier 2 (后台态): 严格不触碰物理鼠标、不切焦点，走 CGEvent.postToPid 定向投递。
                let cgPt = CGPoint(x: pt.x, y: pt.y)
                if isForegroundUnoccluded {
                    dispatchedOk = postForegroundMouseClicksRestoringCursor(
                        source: source,
                        pid: ctx.pid,
                        windowID: ctx.cgWindowID,
                        point: cgPt,
                        rightButton: isRight,
                        clicks: cnt
                    )
                } else {
                    dispatchedOk = postMouseClicksToPid(
                        source: source,
                        pid: ctx.pid,
                        windowID: ctx.cgWindowID,
                        point: cgPt,
                        rightButton: isRight,
                        clicks: cnt
                    )
                }
            }

        case "scroll":
            if let pt = actionPoint {
                let cgPt = CGPoint(x: pt.x, y: pt.y)
                if isForegroundUnoccluded {
                    dispatchedOk = postForegroundMouseScrollRestoringCursor(
                        source: source,
                        pid: ctx.pid,
                        windowID: ctx.cgWindowID,
                        point: cgPt,
                        deltaX: Int32(deltaX ?? 0),
                        deltaY: Int32(deltaY ?? 0)
                    )
                } else {
                    dispatchedOk = postMouseScrollToPid(
                        source: source,
                        pid: ctx.pid,
                        windowID: ctx.cgWindowID,
                        point: cgPt,
                        deltaX: Int32(deltaX ?? 0),
                        deltaY: Int32(deltaY ?? 0)
                    )
                }
            }

        case "type":
            if let text = value {
                // Tier 1: 优先纯后台 AX 聚焦并写入（AXSelectedText / AXValue），零鼠标零串字。
                let axTypeOutcome = trySemanticAXType(
                    ctx: ctx,
                    text: text,
                    point: actionPoint,
                    snap: snap,
                    timeoutSec: deadline.osTimeoutSeconds
                )
                if axTypeOutcome == .passwordForbidden {
                    return ActResult(ok: false, delivery: .notDispatched, errorCode: "password_field_forbidden", errorMessage: "Password or protected fields cannot be targeted", boundsDip: verify.boundsDip, actionPointDip: actionPoint)
                }
                if axTypeOutcome == .dispatched {
                    dispatchedOk = true
                    break
                }

                // 若 AX 不可直接写入，按需点一下目标输入框后走 Tier 2 进程定向 Unicode 投递（零全局串字）。
                if let pt = actionPoint {
                    let cgPt = CGPoint(x: pt.x, y: pt.y)
                    if isForegroundUnoccluded {
                        _ = postForegroundMouseClicksRestoringCursor(
                            source: source,
                            pid: ctx.pid,
                            windowID: ctx.cgWindowID,
                            point: cgPt,
                            rightButton: false,
                            clicks: 1
                        )
                    } else {
                        _ = postMouseClicksToPid(
                            source: source,
                            pid: ctx.pid,
                            windowID: ctx.cgWindowID,
                            point: cgPt,
                            rightButton: false,
                            clicks: 1
                        )
                    }
                    usleep(45_000)
                    if isFocusedElementPassword(ctx: ctx) {
                        return ActResult(ok: false, delivery: .dispatched, errorCode: "password_field_forbidden", errorMessage: "Focused element after click is a protected password field", boundsDip: verify.boundsDip, actionPointDip: actionPoint)
                    }
                }
                dispatchedOk = postUnicodeTextToPid(source: source, pid: ctx.pid, text: text)
            }

        case "key":
            if let rawKey = key?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
               let spec = resolveAllowedKeySpec(rawKey) {
                // Tier 2: 键盘快捷键统一按目标 PID 定向投递，绝不干扰用户在其他软件里的键盘输入。
                dispatchedOk = postKeyComboToPid(source: source, pid: ctx.pid, keyCode: spec.keyCode, flags: spec.flags)
            }

        default:
            dispatchedOk = false
        }

        if dispatchedOk {
            return ActResult(
                ok: true,
                delivery: .dispatched,
                errorCode: nil,
                errorMessage: nil,
                boundsDip: verify.boundsDip,
                actionPointDip: actionPoint
            )
        }
        return ActResult(
            ok: false,
            delivery: .dispatched,
            errorCode: "os_action_failed",
            errorMessage: "Failed to dispatch macOS input event",
            boundsDip: verify.boundsDip,
            actionPointDip: actionPoint
        )
    }

    // MARK: - Tier 1: Semantic AX Promotion (Zero Cursor / Zero Focus Steal)

    private enum SemanticAXPromotionOutcome {
        case dispatched
        case notHandled
        case passwordForbidden
    }

    private func elementBelongsToBoundWindow(_ el: AXUIElement, ctx: BoundWindowContext) -> Bool {
        if CFEqual(el, ctx.windowElement) {
            return true
        }
        if let win = copyAXElement(el, attribute: kAXWindowAttribute as CFString) {
            if CFEqual(win, ctx.windowElement) {
                return true
            }
            if let wid = getCGWindowID(for: win), wid == ctx.cgWindowID {
                return true
            }
            return false
        }
        // 部分应用子元素未显式暴露 kAXWindowAttribute，沿父链上溯校验。
        var cur: AXUIElement? = el
        for _ in 0..<12 {
            guard let node = cur else { break }
            if CFEqual(node, ctx.windowElement) { return true }
            if let wid = getCGWindowID(for: node), wid == ctx.cgWindowID { return true }
            cur = copyAXElement(node, attribute: kAXParentAttribute as CFString)
        }
        return false
    }

    private func findSnapshotEntryContainingPoint(
        point: PointDIP,
        snap: ActiveSnapshot,
        preferredAction: String?
    ) -> SnapshotNodeEntry? {
        var bestMatch: (entry: SnapshotNodeEntry, area: Double)? = nil
        for entry in snap.refs.values {
            guard let b = entry.boundsDip, b.width > 0, b.height > 0 else { continue }
            if point.x >= b.x && point.x <= b.x + b.width &&
               point.y >= b.y && point.y <= b.y + b.height {
                if let reqAction = preferredAction, !entry.allowedActions.contains(reqAction) {
                    continue
                }
                let area = b.width * b.height
                if bestMatch == nil || area < bestMatch!.area {
                    bestMatch = (entry, area)
                }
            }
        }
        return bestMatch?.entry
    }

    private func trySemanticAXClickAt(
        ctx: BoundWindowContext,
        point: PointDIP,
        snap: ActiveSnapshot,
        timeoutSec: Float
    ) -> SemanticAXPromotionOutcome {
        var candidates: [AXUIElement] = []

        var hitElement: AXUIElement?
        if AXUIElementCopyElementAtPosition(ctx.appElement, Float(point.x), Float(point.y), &hitElement) == .success,
           let direct = hitElement,
           elementBelongsToBoundWindow(direct, ctx: ctx) {
            if isPasswordElement(direct) {
                return .passwordForbidden
            }
            candidates.append(direct)
            var cur = direct
            for _ in 0..<5 {
                guard let parent = copyAXElement(cur, attribute: kAXParentAttribute as CFString) else { break }
                if CFEqual(parent, ctx.windowElement) || CFEqual(parent, ctx.appElement) { break }
                candidates.append(parent)
                cur = parent
            }
        }

        if let snapMatch = findSnapshotEntryContainingPoint(point: point, snap: snap, preferredAction: "press") {
            if snapMatch.canonicalRole == "password_field" || isPasswordElement(snapMatch.element) {
                return .passwordForbidden
            }
            candidates.append(snapMatch.element)
        } else if let textMatch = findSnapshotEntryContainingPoint(point: point, snap: snap, preferredAction: "set_value") {
            if textMatch.canonicalRole == "password_field" || isPasswordElement(textMatch.element) {
                return .passwordForbidden
            }
            candidates.append(textMatch.element)
        }

        let opTimeout = min(timeoutSec, 0.8)
        for el in candidates {
            AXUIElementSetMessagingTimeout(el, opTimeout)
            if isPasswordElement(el) {
                return .passwordForbidden
            }
            if copyAXBool(el, attribute: kAXEnabledAttribute as CFString) == false {
                continue
            }
            let role = copyAXString(el, attribute: kAXRoleAttribute as CFString) ?? ""
            if role == "AXWindow" || role == "AXApplication" || role == "AXScrollArea" {
                continue
            }
            let actions = copyAXActionNames(el)
            if let pressAct = resolvePressableAXAction(from: actions) {
                if AXUIElementPerformAction(el, pressAct as CFString) == .success {
                    return .dispatched
                }
            }
            let canonical = mapCanonicalRole(axRole: role, axSubrole: copyAXString(el, attribute: kAXSubroleAttribute as CFString), protectedFlag: false)
            if canonical == "text_field" {
                if AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success {
                    return .dispatched
                }
            }
        }
        return .notHandled
    }

    private func trySemanticAXType(
        ctx: BoundWindowContext,
        text: String,
        point: PointDIP?,
        snap: ActiveSnapshot,
        timeoutSec: Float
    ) -> SemanticAXPromotionOutcome {
        var targetEl: AXUIElement? = nil

        if let pt = point {
            var hit: AXUIElement?
            if AXUIElementCopyElementAtPosition(ctx.appElement, Float(pt.x), Float(pt.y), &hit) == .success,
               let direct = hit,
               elementBelongsToBoundWindow(direct, ctx: ctx) {
                if isPasswordElement(direct) { return .passwordForbidden }
                targetEl = direct
            }
            if targetEl == nil,
               let snapText = findSnapshotEntryContainingPoint(point: pt, snap: snap, preferredAction: "set_value") {
                if snapText.canonicalRole == "password_field" || isPasswordElement(snapText.element) {
                    return .passwordForbidden
                }
                targetEl = snapText.element
            }
        } else if let focused = copyAXElement(ctx.appElement, attribute: kAXFocusedUIElementAttribute as CFString),
                  elementBelongsToBoundWindow(focused, ctx: ctx) {
            if isPasswordElement(focused) { return .passwordForbidden }
            targetEl = focused
        }

        guard var el = targetEl else {
            return .notHandled
        }

        let opTimeout = min(timeoutSec, 0.8)
        // 若直接命中的是输入框内部的静态文字子节点，上溯至最多 3 层找可写文本框。
        for _ in 0..<4 {
            AXUIElementSetMessagingTimeout(el, opTimeout)
            if isPasswordElement(el) { return .passwordForbidden }
            let role = copyAXString(el, attribute: kAXRoleAttribute as CFString) ?? ""
            let canonical = mapCanonicalRole(axRole: role, axSubrole: copyAXString(el, attribute: kAXSubroleAttribute as CFString), protectedFlag: false)

            var selectedSettable = DarwinBoolean(false)
            let canSetSelected =
                AXUIElementIsAttributeSettable(el, kAXSelectedTextAttribute as CFString, &selectedSettable) == .success &&
                selectedSettable.boolValue

            var valueSettable = DarwinBoolean(false)
            let canSetValue =
                AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &valueSettable) == .success &&
                valueSettable.boolValue

            if canSetSelected || (canonical == "text_field" && canSetValue) {
                _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                if canSetSelected {
                    if AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFTypeRef) == .success {
                        return .dispatched
                    }
                }
                if canSetValue {
                    let existing = copyAXString(el, attribute: kAXValueAttribute as CFString) ?? ""
                    let nextValue = existing.isEmpty ? text : (existing + text)
                    if AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, nextValue as CFTypeRef) == .success {
                        return .dispatched
                    }
                }
                return .notHandled
            }

            guard let parent = copyAXElement(el, attribute: kAXParentAttribute as CFString),
                  !CFEqual(parent, ctx.windowElement),
                  !CFEqual(parent, ctx.appElement) else {
                break
            }
            el = parent
        }
        return .notHandled
    }

    // MARK: - Tier 2 & Tier 3: Non-Intrusive PID-Targeted & Cursor-Restoring CGEvent Dispatch

    private func tagSyntheticEvent(_ event: CGEvent, pid: pid_t, windowID: CGWindowID?) {
        event.setIntegerValueField(.eventSourceUserData, value: VERDOR_SYNTHETIC_EVENT_TAG)
        event.setIntegerValueField(.eventTargetUnixProcessID, value: Int64(pid))
        if let wid = windowID {
            event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(wid))
            event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(wid))
        }
    }

    /// Tier 2：后台纯进程定向鼠标点击（100% 不移动物理鼠标、不切焦点）。
    private func postMouseClicksToPid(
        source: CGEventSource?,
        pid: pid_t,
        windowID: CGWindowID,
        point: CGPoint,
        rightButton: Bool,
        clicks: Int
    ) -> Bool {
        let downType: CGEventType = rightButton ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = rightButton ? .rightMouseUp : .leftMouseUp
        let btn: CGMouseButton = rightButton ? .right : .left

        for idx in 1...max(1, clicks) {
            guard let down = CGEvent(mouseEventSource: source, mouseType: downType, mouseCursorPosition: point, mouseButton: btn),
                  let up = CGEvent(mouseEventSource: source, mouseType: upType, mouseCursorPosition: point, mouseButton: btn) else {
                return false
            }
            tagSyntheticEvent(down, pid: pid, windowID: windowID)
            tagSyntheticEvent(up, pid: pid, windowID: windowID)
            down.setIntegerValueField(.mouseEventClickState, value: Int64(idx))
            up.setIntegerValueField(.mouseEventClickState, value: Int64(idx))
            down.postToPid(pid)
            usleep(18_000)
            up.postToPid(pid)
            if idx < clicks {
                usleep(24_000)
            }
        }
        return true
    }

    /// Tier 3：仅当前台目标窗含纯自绘控件时极速派发点击，并在毫秒内把物理鼠标无缝还原回用户原位。
    private func postForegroundMouseClicksRestoringCursor(
        source: CGEventSource?,
        pid: pid_t,
        windowID: CGWindowID,
        point: CGPoint,
        rightButton: Bool,
        clicks: Int
    ) -> Bool {
        let savedCursor = CGEvent(source: nil)?.location
        self.clickWatcher.markSyntheticActivity(durationMs: 180)
        defer {
            if let saved = savedCursor {
                CGWarpMouseCursorPosition(saved)
                CGAssociateMouseAndMouseCursorPosition(1)
            }
        }

        let downType: CGEventType = rightButton ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = rightButton ? .rightMouseUp : .leftMouseUp
        let btn: CGMouseButton = rightButton ? .right : .left

        for idx in 1...max(1, clicks) {
            guard let down = CGEvent(mouseEventSource: source, mouseType: downType, mouseCursorPosition: point, mouseButton: btn),
                  let up = CGEvent(mouseEventSource: source, mouseType: upType, mouseCursorPosition: point, mouseButton: btn) else {
                return false
            }
            tagSyntheticEvent(down, pid: pid, windowID: windowID)
            tagSyntheticEvent(up, pid: pid, windowID: windowID)
            down.setIntegerValueField(.mouseEventClickState, value: Int64(idx))
            up.setIntegerValueField(.mouseEventClickState, value: Int64(idx))
            down.post(tap: .cgSessionEventTap)
            usleep(16_000)
            up.post(tap: .cgSessionEventTap)
            if idx < clicks {
                usleep(22_000)
            }
        }
        return true
    }

    /// Tier 2：后台纯进程定向滚动（不碰物理鼠标）。
    private func postMouseScrollToPid(
        source: CGEventSource?,
        pid: pid_t,
        windowID: CGWindowID,
        point: CGPoint,
        deltaX: Int32,
        deltaY: Int32
    ) -> Bool {
        guard let ev = CGEvent(
            scrollWheelEvent2Source: source,
            units: .pixel,
            wheelCount: 2,
            wheel1: deltaY,
            wheel2: deltaX,
            wheel3: 0
        ) else {
            return false
        }
        ev.location = point
        tagSyntheticEvent(ev, pid: pid, windowID: windowID)
        ev.postToPid(pid)
        return true
    }

    /// Tier 3：前台未遮挡窗口极速滚动并毫秒级还原物理鼠标位置。
    private func postForegroundMouseScrollRestoringCursor(
        source: CGEventSource?,
        pid: pid_t,
        windowID: CGWindowID,
        point: CGPoint,
        deltaX: Int32,
        deltaY: Int32
    ) -> Bool {
        let savedCursor = CGEvent(source: nil)?.location
        self.clickWatcher.markSyntheticActivity(durationMs: 140)
        defer {
            if let saved = savedCursor {
                CGWarpMouseCursorPosition(saved)
                CGAssociateMouseAndMouseCursorPosition(1)
            }
        }
        CGWarpMouseCursorPosition(point)
        guard let ev = CGEvent(
            scrollWheelEvent2Source: source,
            units: .pixel,
            wheelCount: 2,
            wheel1: deltaY,
            wheel2: deltaX,
            wheel3: 0
        ) else {
            return false
        }
        ev.location = point
        tagSyntheticEvent(ev, pid: pid, windowID: windowID)
        ev.post(tap: .cgSessionEventTap)
        usleep(12_000)
        return true
    }

    /// Tier 2：进程定向 Unicode 文本输入（不抢焦点、不干扰用户在他处打字）。
    private func postUnicodeTextToPid(source: CGEventSource?, pid: pid_t, text: String) -> Bool {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        for (lineIdx, segment) in lines.enumerated() {
            let units = Array(segment.utf16)
            var offset = 0
            while offset < units.count {
                let end = min(offset + 16, units.count)
                let chunk = Array(units[offset..<end])
                guard let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
                      let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) else {
                    return false
                }
                tagSyntheticEvent(down, pid: pid, windowID: nil)
                tagSyntheticEvent(up, pid: pid, windowID: nil)
                down.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
                up.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
                down.postToPid(pid)
                usleep(10_000)
                up.postToPid(pid)
                usleep(12_000)
                offset = end
            }
            if lineIdx < lines.count - 1 {
                if !postKeyComboToPid(source: source, pid: pid, keyCode: 36, flags: []) {
                    return false
                }
            }
        }
        return true
    }

    /// Tier 2：进程定向快捷键投递（不抢焦点、不污染全局键盘状态）。
    private func postKeyComboToPid(source: CGEventSource?, pid: pid_t, keyCode: CGKeyCode, flags: CGEventFlags) -> Bool {
        guard let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false) else {
            return false
        }
        tagSyntheticEvent(down, pid: pid, windowID: nil)
        tagSyntheticEvent(up, pid: pid, windowID: nil)
        down.flags = flags
        up.flags = flags
        down.postToPid(pid)
        usleep(16_000)
        up.postToPid(pid)
        return true
    }

    private struct AllowedKeySpec {
        let keyCode: CGKeyCode
        let flags: CGEventFlags
    }

    private func resolveAllowedKeySpec(_ key: String) -> AllowedKeySpec? {
        switch key {
        case "enter", "return": return AllowedKeySpec(keyCode: 36, flags: [])
        case "escape": return AllowedKeySpec(keyCode: 53, flags: [])
        case "tab": return AllowedKeySpec(keyCode: 48, flags: [])
        case "backspace": return AllowedKeySpec(keyCode: 51, flags: [])
        case "delete": return AllowedKeySpec(keyCode: 117, flags: [])
        case "space": return AllowedKeySpec(keyCode: 49, flags: [])
        case "up": return AllowedKeySpec(keyCode: 126, flags: [])
        case "down": return AllowedKeySpec(keyCode: 125, flags: [])
        case "left": return AllowedKeySpec(keyCode: 123, flags: [])
        case "right": return AllowedKeySpec(keyCode: 124, flags: [])
        case "home": return AllowedKeySpec(keyCode: 115, flags: [])
        case "end": return AllowedKeySpec(keyCode: 119, flags: [])
        case "page_up": return AllowedKeySpec(keyCode: 116, flags: [])
        case "page_down": return AllowedKeySpec(keyCode: 121, flags: [])
        case "cmd+f": return AllowedKeySpec(keyCode: 3, flags: .maskCommand)
        case "cmd+a": return AllowedKeySpec(keyCode: 0, flags: .maskCommand)
        case "cmd+c": return AllowedKeySpec(keyCode: 8, flags: .maskCommand)
        case "cmd+v": return AllowedKeySpec(keyCode: 9, flags: .maskCommand)
        case "cmd+x": return AllowedKeySpec(keyCode: 7, flags: .maskCommand)
        case "cmd+z": return AllowedKeySpec(keyCode: 6, flags: .maskCommand)
        case "cmd+shift+z": return AllowedKeySpec(keyCode: 6, flags: [.maskCommand, .maskShift])
        case "cmd+l": return AllowedKeySpec(keyCode: 37, flags: .maskCommand)
        case "cmd+k": return AllowedKeySpec(keyCode: 40, flags: .maskCommand)
        case "cmd+r": return AllowedKeySpec(keyCode: 15, flags: .maskCommand)
        case "cmd+enter": return AllowedKeySpec(keyCode: 36, flags: .maskCommand)
        case "ctrl+f": return AllowedKeySpec(keyCode: 3, flags: .maskControl)
        case "ctrl+a": return AllowedKeySpec(keyCode: 0, flags: .maskControl)
        case "ctrl+c": return AllowedKeySpec(keyCode: 8, flags: .maskControl)
        case "ctrl+v": return AllowedKeySpec(keyCode: 9, flags: .maskControl)
        case "ctrl+x": return AllowedKeySpec(keyCode: 7, flags: .maskControl)
        case "ctrl+z": return AllowedKeySpec(keyCode: 6, flags: .maskControl)
        case "ctrl+y": return AllowedKeySpec(keyCode: 16, flags: .maskControl)
        case "ctrl+l": return AllowedKeySpec(keyCode: 37, flags: .maskControl)
        case "ctrl+k": return AllowedKeySpec(keyCode: 40, flags: .maskControl)
        case "ctrl+r": return AllowedKeySpec(keyCode: 15, flags: .maskControl)
        case "ctrl+enter": return AllowedKeySpec(keyCode: 36, flags: .maskControl)
        default: return nil
        }
    }

    // MARK: - Release

    func release(leaseId: String) -> ReleaseResult {
        if let ctx = bound, ctx.leaseId == leaseId || leaseId.isEmpty {
            clickWatcher.stop()
            bound = nil
            currentSnapshot = nil
            requestRegistry.reset()
            sessionLock.release()
            return ReleaseResult(released: true)
        }
        if bound == nil {
            clickWatcher.stop()
            sessionLock.release()
            return ReleaseResult(released: true)
        }
        return ReleaseResult(released: false)
    }

    func releaseAll() {
        clickWatcher.stop()
        bound = nil
        currentSnapshot = nil
        requestRegistry.abortAll()
        sessionLock.release()
    }

    // MARK: - Verification & AX Helpers

    struct WindowVerifyResult {
        let alive: Bool
        let frontmost: Bool
        let isMinimized: Bool
        let occluded: Bool
        let boundsDip: BoundsDIP
        let reason: String?
    }

    func verifyBoundWindow(ctx: BoundWindowContext, timeoutSec: Float) -> WindowVerifyResult {
        guard let app = NSRunningApplication(processIdentifier: ctx.pid), !app.isTerminated else {
            return WindowVerifyResult(alive: false, frontmost: false, isMinimized: false, occluded: true, boundsDip: BoundsDIP(x: 0, y: 0, width: 0, height: 0), reason: "Bound process terminated")
        }
        let actualLaunch = resolveLaunchId(app: app, pid: ctx.pid)
        guard actualLaunch == ctx.launchId else {
            return WindowVerifyResult(alive: false, frontmost: false, isMinimized: false, occluded: true, boundsDip: BoundsDIP(x: 0, y: 0, width: 0, height: 0), reason: "Process PID reused by another launch")
        }

        AXUIElementSetMessagingTimeout(ctx.appElement, min(timeoutSec, 1.5))
        AXUIElementSetMessagingTimeout(ctx.windowElement, min(timeoutSec, 1.5))

        guard let axWindows = copyAXElementArray(ctx.appElement, attribute: kAXWindowsAttribute as CFString) else {
            return WindowVerifyResult(alive: false, frontmost: false, isMinimized: false, occluded: true, boundsDip: BoundsDIP(x: 0, y: 0, width: 0, height: 0), reason: "Unable to query application windows")
        }

        let stillPresent = axWindows.contains { candidate in
            if CFEqual(candidate, ctx.windowElement) {
                return true
            }
            if let wid = getCGWindowID(for: candidate), wid == ctx.cgWindowID {
                return true
            }
            return false
        }

        guard stillPresent else {
            return WindowVerifyResult(alive: false, frontmost: false, isMinimized: false, occluded: true, boundsDip: BoundsDIP(x: 0, y: 0, width: 0, height: 0), reason: "Bound window no longer open")
        }

        let minimized = isAXMinimized(ctx.windowElement)
        let cgMap = loadCGWindowInfoMap()
        let cgRec = cgMap[ctx.cgWindowID]
        let bounds = cgRec?.bounds
            ?? readAXBounds(ctx.windowElement)
            ?? BoundsDIP(x: 0, y: 0, width: 0, height: 0)

        let appIsFrontmost = copyAXBool(ctx.appElement, attribute: kAXFrontmostAttribute as CFString) == true
        var isFrontmost = false
        if appIsFrontmost && !minimized {
            if let focusedWin = copyAXElement(ctx.appElement, attribute: kAXFocusedWindowAttribute as CFString),
               matchesBoundWindow(focusedWin, ctx: ctx) {
                isFrontmost = true
            } else if let mainWin = copyAXElement(ctx.appElement, attribute: kAXMainWindowAttribute as CFString),
                      matchesBoundWindow(mainWin, ctx: ctx) {
                // 目标应用弹出菜单、Popover 或子面板时主窗仍是绑定窗，不误判失焦。
                isFrontmost = true
            }
        }

        let occluded = minimized
            || !(cgRec?.isOnscreen ?? true)
            || isWindowOccludedByHigherNormalWindow(targetWindowID: ctx.cgWindowID, targetBounds: bounds, excludedPID: selfPID)

        return WindowVerifyResult(
            alive: true,
            frontmost: isFrontmost,
            isMinimized: minimized,
            occluded: occluded,
            boundsDip: bounds,
            reason: nil
        )
    }

    private func matchesBoundWindow(_ candidate: AXUIElement, ctx: BoundWindowContext) -> Bool {
        if CFEqual(candidate, ctx.windowElement) {
            return true
        }
        if let wid = getCGWindowID(for: candidate), wid == ctx.cgWindowID {
            return true
        }
        return false
    }

    func verdorIsFrontmost() -> Bool {
        let parent = AXUIElementCreateApplication(verdorParentPID)
        AXUIElementSetMessagingTimeout(parent, 0.2)
        return copyAXBool(parent, attribute: kAXFrontmostAttribute as CFString) == true
    }

    @discardableResult
    func bringWindowToFront(app: NSRunningApplication, ctx: BoundWindowContext, timeoutSec: Float) -> Bool {
        AXUIElementSetMessagingTimeout(ctx.windowElement, min(max(timeoutSec, 0.2), 1.0))
        _ = AXUIElementSetAttributeValue(ctx.windowElement, kAXMainAttribute as CFString, kCFBooleanTrue)
        _ = AXUIElementPerformAction(ctx.windowElement, kAXRaiseAction as CFString)
        // Standalone helper 没有前台应用的激活资格。仅在已授权的 bind / 交还路径请求 AX 激活。
        if AXUIElementSetAttributeValue(ctx.appElement, kAXFrontmostAttribute as CFString, kCFBooleanTrue) != .success {
            _ = app.activate()
        }

        let waitLimit = Date().addingTimeInterval(Double(min(max(timeoutSec, 0.1), 0.35)))
        while Date() < waitLimit {
            if verifyBoundWindow(ctx: ctx, timeoutSec: 0.2).frontmost {
                return true
            }
            usleep(25_000)
        }
        return verifyBoundWindow(ctx: ctx, timeoutSec: 0.2).frontmost
    }

    private func walkAXTree(
        element: AXUIElement,
        depth: Int,
        timeoutSec: Float,
        deadline: MonotonicDeadline,
        nodes: inout [ObserveNode],
        refMap: inout [String: SnapshotNodeEntry],
        trackedValues: inout [(AXUIElement, String)],
        usedTextBytes: inout Int,
        truncated: inout Bool,
        truncatedReason: inout String?
    ) {
        if truncated || deadline.isExpired {
            if !truncated && deadline.isExpired {
                truncated = true
                truncatedReason = "deadline_exceeded"
            }
            return
        }
        if depth > MAX_OBSERVE_DEPTH {
            truncated = true
            truncatedReason = "max_depth"
            return
        }
        if nodes.count >= MAX_OBSERVE_NODES {
            truncated = true
            truncatedReason = "max_nodes"
            return
        }

        AXUIElementSetMessagingTimeout(element, min(timeoutSec, 1.0))

        let axRole = copyAXString(element, attribute: kAXRoleAttribute as CFString) ?? ""
        let axSubrole = copyAXString(element, attribute: kAXSubroleAttribute as CFString)
        let protectedFlag = copyAXBool(element, attribute: "AXProtected" as CFString) ?? false
        let isPassword = (axRole == "AXSecureTextField") || (axSubrole == "AXSecureTextField") || protectedFlag

        let canonicalRole = mapCanonicalRole(axRole: axRole, axSubrole: axSubrole, protectedFlag: isPassword)
        let label = copyAXString(element, attribute: kAXTitleAttribute as CFString)
            ?? copyAXString(element, attribute: kAXDescriptionAttribute as CFString)
            ?? copyAXString(element, attribute: kAXPlaceholderValueAttribute as CFString)
            ?? ""

        var nodeValue: String? = nil
        var actions: [String] = []

        if !isPassword {
            if let rawVal = copyAXString(element, attribute: kAXValueAttribute as CFString), !rawVal.isEmpty {
                nodeValue = rawVal
            }
            let axActions = copyAXActionNames(element)
            if resolvePressableAXAction(from: axActions) != nil && isPressableCanonicalRole(canonicalRole) {
                actions.append("press")
            }
            if canonicalRole == "text_field" || canonicalRole == "axwebarea" {
                var settable = DarwinBoolean(false)
                if AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success,
                   settable.boolValue {
                    actions.append("set_value")
                }
            }
        }

        let elemBounds = readAXBounds(element)

        // Skip root window / empty layout wrappers unless they have a label, value, or actions
        let isLeafOrInteractive = !actions.isEmpty || !label.isEmpty || nodeValue != nil || isPassword
        if depth > 0 && isLeafOrInteractive {
            let estimatedBytes = canonicalRole.utf8.count + label.utf8.count + (nodeValue?.utf8.count ?? 0) + 64
            if usedTextBytes + estimatedBytes > MAX_OBSERVE_TEXT_BYTES {
                truncated = true
                truncatedReason = "max_text_bytes"
                return
            }
            usedTextBytes += estimatedBytes

            let ref = generateOpaqueRef(prefix: "r")
            let observeNode = ObserveNode(
                ref: ref,
                role: canonicalRole,
                label: label,
                value: isPassword ? nil : nodeValue,
                actions: isPassword ? [] : actions,
                boundsDip: elemBounds
            )
            nodes.append(observeNode)
            refMap[ref] = SnapshotNodeEntry(
                ref: ref,
                element: element,
                canonicalRole: canonicalRole,
                allowedActions: isPassword ? [] : actions,
                baselineValue: isPassword ? nil : nodeValue,
                boundsDip: elemBounds
            )
            if !isPassword, let val = nodeValue {
                trackedValues.append((element, val))
            }
        }

        if nodes.count >= MAX_OBSERVE_NODES {
            truncated = true
            truncatedReason = "max_nodes"
            return
        }

        if let children = copyAXElementArray(element, attribute: kAXChildrenAttribute as CFString) {
            for child in children {
                if truncated { break }
                walkAXTree(
                    element: child,
                    depth: depth + 1,
                    timeoutSec: timeoutSec,
                    deadline: deadline,
                    nodes: &nodes,
                    refMap: &refMap,
                    trackedValues: &trackedValues,
                    usedTextBytes: &usedTextBytes,
                    truncated: &truncated,
                    truncatedReason: &truncatedReason
                )
            }
        }
    }
}

// MARK: - Standalone Helper Types & Utilities

struct HelperCallError: Error {
    let code: String
    let message: String
}

private struct ParsedMacFingerprint {
    let pid: pid_t
    let launchId: String
    let cgWindowID: CGWindowID
    let axHash: UInt
}

private func parseMacFingerprint(_ raw: String) -> ParsedMacFingerprint? {
    let parts = raw.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count == 5, parts[0] == "mac",
          let pid = pid_t(parts[1]),
          let wid = UInt32(parts[3]),
          let axHash = UInt(parts[4]) else {
        return nil
    }
    return ParsedMacFingerprint(pid: pid, launchId: String(parts[2]), cgWindowID: wid, axHash: axHash)
}

private func resolveLaunchId(app: NSRunningApplication, pid: pid_t) -> String {
    if let launchDate = app.launchDate {
        return String(Int64(launchDate.timeIntervalSince1970 * 1000.0))
    }
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    if sysctl(&mib, UInt32(mib.count), &info, &size, nil, 0) == 0 && size > 0 {
        let start = info.kp_proc.p_starttime
        let ms = Int64(start.tv_sec) * 1000 + Int64(start.tv_usec) / 1000
        return String(ms)
    }
    return "0"
}

private struct CGWindowRecord {
    let ownerPID: pid_t
    let title: String?
    let bounds: BoundsDIP
    let isOnscreen: Bool
}

private func loadCGWindowInfoMap() -> [CGWindowID: CGWindowRecord] {
    guard let list = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return [:]
    }
    var map: [CGWindowID: CGWindowRecord] = [:]
    for entry in list {
        guard let widNum = entry[kCGWindowNumber as String] as? NSNumber,
              let pidNum = entry[kCGWindowOwnerPID as String] as? NSNumber else {
            continue
        }
        let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
        if layer != 0 { continue }

        var bounds = BoundsDIP(x: 0, y: 0, width: 0, height: 0)
        if let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
           let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary) {
            bounds = BoundsDIP(x: rect.origin.x, y: rect.origin.y, width: rect.width, height: rect.height)
        }
        let title = entry[kCGWindowName as String] as? String
        let onscreen = (entry[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue ?? false
        map[CGWindowID(widNum.uint32Value)] = CGWindowRecord(
            ownerPID: pid_t(pidNum.int32Value),
            title: title,
            bounds: bounds,
            isOnscreen: onscreen
        )
    }
    return map
}

private func isPasswordElement(_ el: AXUIElement) -> Bool {
    let role = copyAXString(el, attribute: kAXRoleAttribute as CFString) ?? ""
    let subrole = copyAXString(el, attribute: kAXSubroleAttribute as CFString) ?? ""
    let protectedFlag = copyAXBool(el, attribute: "AXProtected" as CFString) ?? false
    return role == "AXSecureTextField" || subrole == "AXSecureTextField" || protectedFlag
}

private func mapCanonicalRole(axRole: String, axSubrole: String?, protectedFlag: Bool) -> String {
    if protectedFlag || axRole == "AXSecureTextField" || axSubrole == "AXSecureTextField" {
        return "password_field"
    }
    switch axRole {
    case "AXButton": return "button"
    case "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField": return "text_field"
    case "AXCheckBox": return "checkbox"
    case "AXRadioButton": return "radio"
    case "AXMenuItem": return "menu_item"
    case "AXLink": return "link"
    case "AXStaticText": return "static_text"
    case "AXPopUpButton": return "popup_button"
    case "AXTab": return "tab"
    case "AXWindow": return "window"
    default: return axRole.lowercased()
    }
}

private func resolvePressableAXAction(from actions: [String]) -> String? {
    if actions.contains(kAXPressAction as String) {
        return kAXPressAction as String
    }
    if actions.contains(kAXConfirmAction as String) {
        return kAXConfirmAction as String
    }
    if actions.contains(kAXPickAction as String) {
        return kAXPickAction as String
    }
    return nil
}

private func isPressableCanonicalRole(_ role: String) -> Bool {
    switch role {
    case "window", "password_field", "axapplication", "axscrollarea":
        return false
    default:
        return true
    }
}

private func isWindowOccludedByHigherNormalWindow(
    targetWindowID: CGWindowID,
    targetBounds: BoundsDIP,
    excludedPID: pid_t
) -> Bool {
    guard targetBounds.width > 1, targetBounds.height > 1 else { return true }
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return false
    }
    let targetRect = CGRect(
        x: targetBounds.x,
        y: targetBounds.y,
        width: targetBounds.width,
        height: targetBounds.height
    )
    let targetArea = targetRect.width * targetRect.height
    guard targetArea > 1 else { return true }

    for entry in list {
        guard let widNum = entry[kCGWindowNumber as String] as? NSNumber,
              let pidNum = entry[kCGWindowOwnerPID as String] as? NSNumber else {
            continue
        }
        let wid = CGWindowID(widNum.uint32Value)
        if wid == targetWindowID {
            return false
        }
        let pid = pid_t(pidNum.int32Value)
        if pid == excludedPID { continue }
        let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
        if layer != 0 { continue }
        let alpha = (entry[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1.0
        if alpha <= 0.01 { continue }
        guard let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
              rect.width > 1, rect.height > 1 else {
            continue
        }
        let overlap = targetRect.intersection(rect)
        if !overlap.isNull && (overlap.width * overlap.height) >= targetArea * 0.05 {
            return true
        }
    }
    return false
}

private func isAXMinimized(_ el: AXUIElement) -> Bool {
    return copyAXBool(el, attribute: kAXMinimizedAttribute as CFString) ?? false
}

func copyAXElement(_ el: AXUIElement, attribute: CFString) -> AXUIElement? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, attribute, &value)
    guard err == .success, let raw = value else { return nil }
    if CFGetTypeID(raw) == AXUIElementGetTypeID() {
        return unsafeBitCast(raw, to: AXUIElement.self)
    }
    return nil
}

func copyAXElementArray(_ el: AXUIElement, attribute: CFString) -> [AXUIElement]? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, attribute, &value)
    guard err == .success, let arr = value as? [AnyObject] else { return nil }
    return arr.compactMap { item in
        let cf = item as CFTypeRef
        if CFGetTypeID(cf) == AXUIElementGetTypeID() {
            return unsafeBitCast(cf, to: AXUIElement.self)
        }
        return nil
    }
}

func copyAXString(_ el: AXUIElement, attribute: CFString) -> String? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, attribute, &value)
    guard err == .success, let str = value as? String else { return nil }
    return str
}

func copyAXBool(_ el: AXUIElement, attribute: CFString) -> Bool? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, attribute, &value)
    guard err == .success, let num = value as? NSNumber else { return nil }
    return num.boolValue
}

func copyAXActionNames(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    let err = AXUIElementCopyActionNames(el, &names)
    guard err == .success, let arr = names as? [String] else { return [] }
    return arr
}

func readAXBounds(_ el: AXUIElement) -> BoundsDIP? {
    var posRef: CFTypeRef?
    var sizeRef: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posRef) == .success,
          AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeRef) == .success,
          let pVal = posRef, let sVal = sizeRef,
          CFGetTypeID(pVal) == AXValueGetTypeID(),
          CFGetTypeID(sVal) == AXValueGetTypeID() else {
        return nil
    }
    let axPos = unsafeBitCast(pVal, to: AXValue.self)
    let axSize = unsafeBitCast(sVal, to: AXValue.self)
    var point = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(axPos, .cgPoint, &point),
          AXValueGetValue(axSize, .cgSize, &size) else {
        return nil
    }
    return BoundsDIP(x: Double(point.x), y: Double(point.y), width: Double(size.width), height: Double(size.height))
}
