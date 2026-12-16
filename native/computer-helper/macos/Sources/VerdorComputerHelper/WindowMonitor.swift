import AppKit
import ApplicationServices
import Foundation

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
                    interventionReason: "screen_locked"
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
                    interventionReason: "window_closed"
                )
            )
        }

        if !verify.frontmost {
            // 若当前前台仍是 Verdor 桌面端自身（例如刚点击发送、双屏查看对话或操作确认浮窗），
            // 不将其误判为外部人工切窗接管，由主进程决定是否宽限。
            let isVerdorFrontmost = engine.verdorIsFrontmost()
            return .success(
                PollWindowStateResult(
                    alive: true,
                    frontmost: false,
                    boundsDip: verify.boundsDip,
                    screenLocked: false,
                    userIntervened: !isVerdorFrontmost,
                    interventionReason: isVerdorFrontmost ? "verdor_frontmost" : "focus_changed"
                )
            )
        }

        if let snap = engine.currentSnapshot {
            // Detect unexpected focused-element or field-value drift inside the bound window.
            if let expectedFocusHash = snap.focusedElementHash,
               let liveFocused = copyAXElement(ctx.appElement, attribute: kAXFocusedUIElementAttribute as CFString) {
                let liveHash = CFHash(liveFocused)
                if liveHash != expectedFocusHash {
                    return .success(
                        PollWindowStateResult(
                            alive: true,
                            frontmost: true,
                            boundsDip: verify.boundsDip,
                            screenLocked: false,
                            userIntervened: true,
                            interventionReason: "focused_control_changed"
                        )
                    )
                }
            }

            for (el, baselineVal) in snap.trackedValues {
                AXUIElementSetMessagingTimeout(el, min(deadline.osTimeoutSeconds, 0.5))
                if let liveVal = copyAXString(el, attribute: kAXValueAttribute as CFString), liveVal != baselineVal {
                    return .success(
                        PollWindowStateResult(
                            alive: true,
                            frontmost: true,
                            boundsDip: verify.boundsDip,
                            screenLocked: false,
                            userIntervened: true,
                            interventionReason: "value_modified_externally"
                        )
                    )
                }
            }
        }

        return .success(
            PollWindowStateResult(
                alive: true,
                frontmost: true,
                boundsDip: verify.boundsDip,
                screenLocked: false,
                userIntervened: false,
                interventionReason: ""
            )
        )
    }
}
