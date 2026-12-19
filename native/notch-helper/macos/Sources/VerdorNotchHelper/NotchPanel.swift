import AppKit
import SwiftUI

// ==============================
// 突破菜单栏坐标限制的非激活 NSPanel 灵动岛宿主控制器（design/0073）
// ==============================

final class UnconstrainedNotchPanel: NSPanel {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        // 允许窗口精准贴齐屏幕物理最顶沿 y = 0（包裹物理刘海或无刘海菜单栏正中）
        return frameRect
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class NotchWindowController {
    private let writer: NdjsonWriter
    private let model = NotchViewModel()
    private var panel: UnconstrainedNotchPanel?

    private var hoverEnterWork: DispatchWorkItem?
    private var hoverLeaveWork: DispatchWorkItem?
    private var toastAutoDismissWork: DispatchWorkItem?
    private var pointerInside = false
    private var lastReservedBottom: CGFloat = 0

    init(writer: NdjsonWriter) {
        self.writer = writer
        model.onAction = { [weak self] actionId, notifKey, sessionId, approvalId in
            self?.handleUserAction(
                actionId: actionId,
                notificationKey: notifKey,
                sessionId: sessionId,
                approvalId: approvalId
            )
        }
        model.onHoverChange = { [weak self] hovering in
            self?.handleHoverChanged(hovering)
        }
        model.onCompactTap = { [weak self] in
            self?.expandLivePanelImmediately()
        }
    }

    func handshakeResult() -> [String: Any] {
        refreshGeometry(notifyHost: false)
        let g = model.geometry
        let osVer = ProcessInfo.processInfo.operatingSystemVersion
        return [
            "ok": true,
            "helper_version": HelperConst.version,
            "macos_version": "\(osVer.majorVersion).\(osVer.minorVersion).\(osVer.patchVersion)",
            "has_physical_notch": g.hasPhysicalNotch,
            "notch_width_pt": Double(g.notchWidthPt),
            "notch_height_pt": Double(g.notchHeightPt),
            "menu_bar_height_pt": Double(g.menuBarHeightPt),
            "display_mode": g.displayMode
        ]
    }

    func updatePreferences(_ next: HelperPreferencesModel) {
        model.prefs = next
        panel?.sharingType = next.hideDuringScreenShare ? .none : .readOnly
        reconcileVisibilityAndFrame()
    }

    func syncLiveActivities(items: [LiveActivityItemModel], totalPending: Int, totalRunning: Int) {
        model.liveItems = items
        model.totalPendingApprovals = totalPending
        model.totalRunning = totalRunning
        if model.displayState != .toastPeek {
            reconcileVisibilityAndFrame()
        }
    }

    func presentToast(_ toast: ToastModel) {
        toastAutoDismissWork?.cancel()
        hoverEnterWork?.cancel()
        hoverLeaveWork?.cancel()

        model.activeToast = toast
        model.displayState = .toastPeek
        ensurePanelVisibleAndFramed()
        emitHoverReservedState(expanded: true)

        if model.prefs.soundEnabled {
            NSSound(named: NSSound.Name("Glass"))?.play()
        }

        if toast.autoDismissMs > 0 {
            let work = DispatchWorkItem { [weak self] in
                guard let self, !self.pointerInside else { return }
                self.model.activeToast = nil
                self.reconcileVisibilityAndFrame()
            }
            toastAutoDismissWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(toast.autoDismissMs), execute: work)
        }
    }

    func dismissToast(notificationKey: String?, toastId: String?, clearAll: Bool) {
        guard let current = model.activeToast else { return }
        let matches =
            clearAll
            || (notificationKey != nil && !notificationKey!.isEmpty && current.notificationKey == notificationKey)
            || (toastId != nil && !toastId!.isEmpty && current.toastId == toastId)
            || (notificationKey == "" && toastId == nil)
        guard matches else { return }
        toastAutoDismissWork?.cancel()
        model.activeToast = nil
        reconcileVisibilityAndFrame()
    }

    func refreshGeometry(notifyHost: Bool = true) {
        let next = ScreenGeometryDetector.resolveAnchorGeometry()
        model.geometry = next
        if model.displayState != .dormant {
            ensurePanelVisibleAndFramed()
        }
        if notifyHost {
            writer.sendEvent(event: "screen_geometry_changed", params: [
                "has_physical_notch": next.hasPhysicalNotch,
                "display_mode": next.displayMode,
                "notch_width_pt": Double(next.notchWidthPt),
                "notch_height_pt": Double(next.notchHeightPt),
                "menu_bar_height_pt": Double(next.menuBarHeightPt),
                "reserved_bottom_pt": Double(lastReservedBottom)
            ])
        }
    }

    func teardown() {
        hoverEnterWork?.cancel()
        hoverLeaveWork?.cancel()
        toastAutoDismissWork?.cancel()
        panel?.orderOut(nil)
        panel?.close()
        panel = nil
    }

    // ==============================
    // 私有窗口管理、悬停滞回与动作转发
    // ==============================

    private func computeRestingState() -> IslandDisplayState {
        if model.prefs.pauseInFullscreen &&
            ScreenGeometryDetector.isFrontScreenInFullscreenSpace(anchorFrame: model.geometry.screenFrame) {
            return .dormant
        }
        if !model.prefs.showLiveActivity {
            return .dormant
        }
        if model.totalPendingApprovals > 0 || model.totalRunning > 0 || !model.liveItems.isEmpty {
            return .liveCompact
        }
        return .dormant
    }

    private func reconcileVisibilityAndFrame() {
        let next = computeRestingState()
        model.displayState = next
        if next == .dormant {
            panel?.orderOut(nil)
            emitHoverReservedState(expanded: false, forcedReserved: 0)
        } else {
            ensurePanelVisibleAndFramed()
            emitHoverReservedState(expanded: false)
        }
    }

    private func ensurePanelVisibleAndFramed() {
        let p = getOrCreatePanel()
        p.sharingType = model.prefs.hideDuringScreenShare ? .none : .readOnly

        let target = model.targetBodySize
        // 面板框架精确包覆当前状态最大宽（加凹弧耳廓与轻阴影余量），避免空闲态拦截菜单栏两侧点击
        let padX: CGFloat = 24
        let padBottom: CGFloat = 18
        let panelW = target.width + padX * 2
        let panelH = target.height + padBottom
        let originX = round(model.geometry.centerX - panelW / 2)
        let originY = round(model.geometry.topAnchorY - panelH)
        let nextFrame = NSRect(x: originX, y: originY, width: panelW, height: panelH)

        if !p.frame.equalTo(nextFrame) {
            p.setFrame(nextFrame, display: true, animate: false)
        }
        if !p.isVisible {
            p.orderFrontRegardless()
        }
    }

    private func getOrCreatePanel() -> UnconstrainedNotchPanel {
        if let existing = panel {
            return existing
        }
        let initial = NSRect(x: 0, y: 0, width: 320, height: 64)
        let p = UnconstrainedNotchPanel(
            contentRect: initial,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        p.isFloatingPanel = true
        p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.hidesOnDeactivate = false
        p.ignoresMouseEvents = false
        p.sharingType = model.prefs.hideDuringScreenShare ? .none : .readOnly

        let hosting = NSHostingView(rootView: NotchRootView(model: model))
        hosting.sizingOptions = []
        hosting.autoresizingMask = [.width, .height]
        hosting.wantsLayer = true
        hosting.layer?.backgroundColor = NSColor.clear.cgColor
        p.contentView = hosting
        panel = p
        return p
    }

    private func handleHoverChanged(_ hovering: Bool) {
        pointerInside = hovering
        if hovering {
            hoverLeaveWork?.cancel()
            toastAutoDismissWork?.cancel()
            if model.displayState == .liveCompact {
                let delayMs = model.prefs.motionMode == "off" ? 0 : 220
                let work = DispatchWorkItem { [weak self] in
                    guard let self, self.pointerInside, self.model.displayState == .liveCompact else { return }
                    self.expandLivePanelImmediately()
                }
                hoverEnterWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: work)
            }
        } else {
            hoverEnterWork?.cancel()
            if model.displayState == .liveExpanded {
                let delayMs = model.prefs.motionMode == "off" ? 0 : 260
                let work = DispatchWorkItem { [weak self] in
                    guard let self, !self.pointerInside, self.model.displayState == .liveExpanded else { return }
                    self.reconcileVisibilityAndFrame()
                }
                hoverLeaveWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: work)
            } else if model.displayState == .toastPeek, model.activeToast != nil {
                let work = DispatchWorkItem { [weak self] in
                    guard let self, !self.pointerInside else { return }
                    self.model.activeToast = nil
                    self.reconcileVisibilityAndFrame()
                }
                toastAutoDismissWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(2200), execute: work)
            }
        }
    }

    private func expandLivePanelImmediately() {
        hoverEnterWork?.cancel()
        model.displayState = .liveExpanded
        ensurePanelVisibleAndFramed()
        emitHoverReservedState(expanded: true)
    }

    private func handleUserAction(
        actionId: String,
        notificationKey: String?,
        sessionId: String?,
        approvalId: String?
    ) {
        var params: [String: Any] = ["action_id": actionId]
        if let toastId = model.activeToast?.toastId { params["toast_id"] = toastId }
        if let notificationKey, !notificationKey.isEmpty { params["notification_key"] = notificationKey }
        if let sessionId, !sessionId.isEmpty { params["session_id"] = sessionId }
        if let approvalId, !approvalId.isEmpty { params["approval_id"] = approvalId }
        writer.sendEvent(event: "notch_action", params: params)

        model.activeToast = nil
        reconcileVisibilityAndFrame()
    }

    private func emitHoverReservedState(expanded: Bool, forcedReserved: CGFloat? = nil) {
        let reserved = forcedReserved ?? model.targetBodySize.height
        if abs(reserved - lastReservedBottom) >= 1 || expanded {
            lastReservedBottom = reserved
            writer.sendEvent(event: "hover_state_changed", params: [
                "expanded": expanded,
                "reserved_bottom_pt": Double(reserved)
            ])
        }
    }
}
