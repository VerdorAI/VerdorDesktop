import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

/// 受控窗口内人类物理点击的只读监听器（`.listenOnly`）：
/// - 切去其他软件或点击被上层窗口遮挡的区域绝不误报；
/// - 受控目标窗口内**首次单击**仅递增 `hintSeq` 供主进程弹轻提醒，不暂停；
/// - 1.5 秒内再次点击（或系统双击 `clickState >= 2`）触发 `takeoverTriggered`，平稳交出控制权。
final class HumanWindowClickWatcher: @unchecked Sendable {
    private static let doubleClickTakeoverWindowNs: UInt64 = 1_500_000_000

    struct StateSnapshot {
        let hintSeq: Int
        let hintPoint: PointDIP?
        let takeoverTriggered: Bool
    }

    private let lock = NSLock()
    private let selfPID: pid_t
    private let verdorParentPID: pid_t

    private var active = false
    private var targetWindowID: CGWindowID = 0
    private var targetPID: pid_t = 0
    private var targetBounds = BoundsDIP(x: 0, y: 0, width: 0, height: 0)
    private var suppressSyntheticUntilNs: UInt64 = 0
    private var lastHumanClickNs: UInt64 = 0
    private var hintSeq: Int = 0
    private var hintPoint: PointDIP? = nil
    private var takeoverTriggered: Bool = false

    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private var tapRunLoop: CFRunLoop?
    private var tapThread: Thread?

    init(selfPID: pid_t, verdorParentPID: pid_t) {
        self.selfPID = selfPID
        self.verdorParentPID = verdorParentPID
    }

    deinit {
        stop()
    }

    func start(windowID: CGWindowID, pid: pid_t, bounds: BoundsDIP) {
        stop()

        lock.lock()
        active = true
        targetWindowID = windowID
        targetPID = pid
        targetBounds = bounds
        suppressSyntheticUntilNs = 0
        lastHumanClickNs = 0
        hintSeq = 0
        hintPoint = nil
        takeoverTriggered = false
        lock.unlock()

        let mask: CGEventMask =
            (1 << CGEventType.leftMouseDown.rawValue) |
            (1 << CGEventType.rightMouseDown.rawValue)

        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: mask,
            callback: humanClickTapCallback,
            userInfo: refcon
        ) else {
            // 若当前权限/会话不允许创建只读事件监听，静默降级，不阻断控制流。
            return
        }

        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        lock.lock()
        self.eventTap = tap
        self.runLoopSource = source
        lock.unlock()

        let readySem = DispatchSemaphore(value: 0)
        let thread = Thread { [weak self] in
            guard let self else {
                readySem.signal()
                return
            }
            let rl = CFRunLoopGetCurrent()
            self.lock.lock()
            let stillActive = self.active
            let src = self.runLoopSource
            let activeTap = self.eventTap
            if stillActive {
                self.tapRunLoop = rl
            }
            self.lock.unlock()

            if !stillActive || src == nil || activeTap == nil {
                readySem.signal()
                return
            }

            CFRunLoopAddSource(rl, src, .commonModes)
            CGEvent.tapEnable(tap: activeTap!, enable: true)
            readySem.signal()
            CFRunLoopRun()
        }
        thread.name = "dev.verdor.computer-helper.click-watcher"
        lock.lock()
        self.tapThread = thread
        lock.unlock()
        thread.start()
        _ = readySem.wait(timeout: .now() + .milliseconds(200))
    }

    func updateBounds(_ bounds: BoundsDIP) {
        lock.lock()
        if active {
            targetBounds = bounds
        }
        lock.unlock()
    }

    func markSyntheticActivity(durationMs: Int = 180) {
        let now = DispatchTime.now().uptimeNanoseconds
        let until = now &+ UInt64(max(20, durationMs)) * 1_000_000
        lock.lock()
        if until > suppressSyntheticUntilNs {
            suppressSyntheticUntilNs = until
        }
        lock.unlock()
    }

    func snapshotState() -> StateSnapshot {
        lock.lock()
        defer { lock.unlock() }
        return StateSnapshot(
            hintSeq: hintSeq,
            hintPoint: hintPoint,
            takeoverTriggered: takeoverTriggered
        )
    }

    func stop() {
        lock.lock()
        active = false
        targetWindowID = 0
        targetPID = 0
        lastHumanClickNs = 0
        hintSeq = 0
        hintPoint = nil
        takeoverTriggered = false
        let tap = eventTap
        let src = runLoopSource
        let rl = tapRunLoop
        eventTap = nil
        runLoopSource = nil
        tapRunLoop = nil
        tapThread = nil
        lock.unlock()

        if let tap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
        }
        if let rl, let src {
            CFRunLoopRemoveSource(rl, src, .commonModes)
            CFRunLoopStop(rl)
        } else if let rl {
            CFRunLoopStop(rl)
        }
    }

    fileprivate func handleTapEvent(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            lock.lock()
            let tap = eventTap
            let isActive = active
            lock.unlock()
            if isActive, let tap {
                CGEvent.tapEnable(tap: tap, enable: true)
            }
            return
        }

        guard type == .leftMouseDown || type == .rightMouseDown else {
            return
        }

        // 1. 跳过 AI 自己发出的合成鼠标事件。
        if event.getIntegerValueField(.eventSourceUserData) == VERDOR_SYNTHETIC_EVENT_TAG {
            return
        }

        let now = DispatchTime.now().uptimeNanoseconds
        lock.lock()
        guard active, targetWindowID != 0 else {
            lock.unlock()
            return
        }
        if now < suppressSyntheticUntilNs {
            lock.unlock()
            return
        }
        let wid = targetWindowID
        let bounds = targetBounds
        let alreadyTriggered = takeoverTriggered
        lock.unlock()

        if alreadyTriggered {
            return
        }

        // 2. 先做快速矩形过滤，点在目标窗口外（含切到其他软件）零额外开销直接忽略。
        let loc = event.location
        let x = Double(loc.x)
        let y = Double(loc.y)
        guard x >= bounds.x - 1.0,
              x <= bounds.x + bounds.width + 1.0,
              y >= bounds.y - 1.0,
              y <= bounds.y + bounds.height + 1.0 else {
            return
        }

        // 3. 按系统窗口 Z-order 核实点击点最顶层的常规窗口确实是受控目标窗口（被其他窗口盖住时不误判）。
        guard isTargetWindowTopmostAtPoint(targetWindowID: wid, point: loc, excludedPID: selfPID) else {
            return
        }

        // 4. 单击提醒，双击（clickState >= 2 或 1.5s 内第二次点击）才真正接管。
        let clickState = event.getIntegerValueField(.mouseEventClickState)
        lock.lock()
        defer { lock.unlock() }
        guard active, targetWindowID == wid else { return }

        let withinDoubleWindow =
            lastHumanClickNs > 0 &&
            now >= lastHumanClickNs &&
            (now - lastHumanClickNs) <= Self.doubleClickTakeoverWindowNs

        if clickState >= 2 || withinDoubleWindow {
            takeoverTriggered = true
            lastHumanClickNs = 0
            hintPoint = PointDIP(x: x, y: y)
        } else {
            lastHumanClickNs = now
            hintSeq += 1
            hintPoint = PointDIP(x: x, y: y)
        }
    }
}

private func humanClickTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    if let refcon {
        let watcher = Unmanaged<HumanWindowClickWatcher>.fromOpaque(refcon).takeUnretainedValue()
        watcher.handleTapEvent(type: type, event: event)
    }
    return Unmanaged.passUnretained(event)
}

private func isTargetWindowTopmostAtPoint(
    targetWindowID: CGWindowID,
    point: CGPoint,
    excludedPID: pid_t
) -> Bool {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return false
    }
    for entry in list {
        guard let widNum = entry[kCGWindowNumber as String] as? NSNumber,
              let pidNum = entry[kCGWindowOwnerPID as String] as? NSNumber else {
            continue
        }
        let pid = pid_t(pidNum.int32Value)
        if pid == excludedPID { continue }
        let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
        // 仅检视常规应用窗口层（透明光幕与顶层浮窗处于非 0 层，天然排除）。
        if layer != 0 { continue }
        let alpha = (entry[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1.0
        if alpha <= 0.01 { continue }
        guard let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
              rect.width > 1, rect.height > 1 else {
            continue
        }
        if rect.contains(point) {
            return CGWindowID(widNum.uint32Value) == targetWindowID
        }
    }
    return false
}

enum WindowMonitor {
    static func pollWindowState(
        engine: AXWindowEngine,
        leaseId: String,
        deadline: MonotonicDeadline
    ) -> Result<PollWindowStateResult, HelperCallError> {
        guard let ctx = engine.bound, ctx.leaseId == leaseId else {
            return .failure(HelperCallError(code: "invalid_lease", message: "Lease is not bound"))
        }

        let sec = SessionSecurity.inspect()
        if sec.screenLocked {
            return .success(
                PollWindowStateResult(
                    alive: false,
                    frontmost: false,
                    boundsDip: nil,
                    screenLocked: true,
                    userIntervened: true,
                    interventionReason: "screen_locked",
                    isMinimized: false,
                    occluded: true,
                    humanClickHintSeq: 0,
                    humanClickPointDip: nil
                )
            )
        }

        let verify = engine.verifyBoundWindow(ctx: ctx, timeoutSec: deadline.osTimeoutSeconds)
        if !verify.alive {
            return .success(
                PollWindowStateResult(
                    alive: false,
                    frontmost: false,
                    boundsDip: nil,
                    screenLocked: false,
                    userIntervened: true,
                    interventionReason: "window_closed",
                    isMinimized: false,
                    occluded: true,
                    humanClickHintSeq: 0,
                    humanClickPointDip: nil
                )
            )
        }

        engine.clickWatcher.updateBounds(verify.boundsDip)
        let clickState = engine.clickWatcher.snapshotState()

        if clickState.takeoverTriggered {
            return .success(
                PollWindowStateResult(
                    alive: true,
                    frontmost: verify.frontmost,
                    boundsDip: verify.boundsDip,
                    screenLocked: false,
                    userIntervened: true,
                    interventionReason: "human_double_click_takeover",
                    isMinimized: verify.isMinimized,
                    occluded: verify.occluded,
                    humanClickHintSeq: clickState.hintSeq,
                    humanClickPointDip: clickState.hintPoint
                )
            )
        }

        // 切去其他软件（!frontmost）或窗口暂时被其他应用遮挡时不再自动暂停，
        // 仅如实回传前台、最小化、遮挡状态与受控窗内单击提醒序号。
        return .success(
            PollWindowStateResult(
                alive: true,
                frontmost: verify.frontmost,
                boundsDip: verify.boundsDip,
                screenLocked: false,
                userIntervened: false,
                interventionReason: "",
                isMinimized: verify.isMinimized,
                occluded: verify.occluded,
                humanClickHintSeq: clickState.hintSeq,
                humanClickPointDip: clickState.hintPoint
            )
        )
    }
}
