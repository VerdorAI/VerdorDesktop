import AppKit
import QuartzCore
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
    private var pendingTransitionWork: DispatchWorkItem?
    private var collapseSettleWork: DispatchWorkItem?
    private var screenFollowTimer: Timer?

    private var pointerInside = false
    private var lastReservedBottom: CGFloat = 0
    private var lastMouseLocationAtActivation: NSPoint = NSEvent.mouseLocation
    private var preferActiveAppOverMouse = false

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
        refreshGeometry(preference: .mouseThenActiveApp, forceRebindSpace: false, notifyHost: false)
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
        if model.displayState != .toastPeek {
            reconcileVisibilityAndFrame()
        } else if let p = panel, p.isVisible {
            applyPanelFrameWithoutAnimation(p, frame: expandedCanvasFrame(for: model.geometry))
        }
    }

    func syncLiveActivities(items: [LiveActivityItemModel], totalPending: Int, totalRunning: Int) {
        let wasDormant = model.displayState == .dormant
        model.liveItems = items
        model.totalPendingApprovals = totalPending
        model.totalRunning = totalRunning
        if model.displayState == .toastPeek {
            return
        }
        if model.displayState == .liveExpanded && computeRestingState() == .liveCompact {
            // 用户正在悬停展开态查看列表时，原位刷新条目而不突然收起
            emitHoverReservedState(expanded: true, forcedReserved: model.bodySize(for: .liveExpanded).height)
            return
        }
        if wasDormant && (!items.isEmpty || totalPending > 0 || totalRunning > 0) {
            refreshGeometry(
                preference: currentScreenPreference(),
                forceRebindSpace: false,
                notifyHost: true
            )
        }
        reconcileVisibilityAndFrame()
    }

    func presentToast(_ toast: ToastModel) {
        toastAutoDismissWork?.cancel()
        hoverEnterWork?.cancel()
        hoverLeaveWork?.cancel()
        pendingTransitionWork?.cancel()
        collapseSettleWork?.cancel()

        // 每次展示通知前实时刷新当前活跃屏幕，避免卡在旧屏幕或旧桌面
        refreshGeometry(
            preference: currentScreenPreference(),
            forceRebindSpace: true,
            notifyHost: true
        )

        model.activeToast = toast
        transition(to: .toastPeek)
        emitHoverReservedState(expanded: true, forcedReserved: model.bodySize(for: .toastPeek).height)

        if model.prefs.soundEnabled {
            NSSound(named: NSSound.Name("Glass"))?.play()
        }

        if toast.autoDismissMs > 0 {
            let work = DispatchWorkItem { [weak self] in
                guard let self, !self.pointerInside else { return }
                self.reconcileVisibilityAndFrame(clearToastAfterSettle: true)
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
        reconcileVisibilityAndFrame(clearToastAfterSettle: true)
    }

    func handleScreenParametersChanged() {
        refreshGeometry(preference: .mouseThenActiveApp, forceRebindSpace: true, notifyHost: true)
        if model.displayState != .toastPeek {
            reconcileVisibilityAndFrame()
        }
        syncScreenFollowTimer()
    }

    func handleActiveSpaceChanged() {
        refreshGeometry(preference: currentScreenPreference(), forceRebindSpace: true, notifyHost: true)
        if model.displayState == .toastPeek {
            if let p = panel, p.isVisible {
                p.orderFrontRegardless()
            }
        } else if model.displayState == .liveExpanded && computeRestingState() == .liveCompact {
            if let p = panel, p.isVisible {
                p.orderFrontRegardless()
            }
        } else {
            reconcileVisibilityAndFrame()
        }
    }

    func handleActiveApplicationChanged() {
        lastMouseLocationAtActivation = NSEvent.mouseLocation
        preferActiveAppOverMouse = true
        refreshGeometry(preference: .activeAppThenMouse, forceRebindSpace: false, notifyHost: true)
        if model.displayState != .toastPeek && !(model.displayState == .liveExpanded && computeRestingState() == .liveCompact) {
            reconcileVisibilityAndFrame()
        }
    }

    func refreshGeometry(
        preference: ActiveScreenPreference = .mouseThenActiveApp,
        forceRebindSpace: Bool = false,
        notifyHost: Bool = true
    ) {
        let old = model.geometry
        let next = ScreenGeometryDetector.resolveAnchorGeometry(preference: preference)
        let screenChanged =
            next.displayID != old.displayID
            || !next.screenFrame.equalTo(old.screenFrame)
        let geometryChanged = next != old

        if geometryChanged {
            runWithoutAnimation {
                model.geometry = next
            }
        }

        if let p = panel, p.isVisible, (screenChanged || forceRebindSpace || geometryChanged) {
            let targetFrame = targetPanelFrame(for: model.displayState, geometry: next)
            runWithoutAnimation {
                // 跨屏切换时先 orderOut 再重定位并 orderFrontRegardless，
                // 彻底解除 macOS WindowServer 对旧显示器 / 旧桌面空间的绑定残留
                if screenChanged {
                    p.orderOut(nil)
                }
                p.setFrame(targetFrame, display: true, animate: false)
                p.contentView?.layoutSubtreeIfNeeded()
            }
            p.orderFrontRegardless()
        }

        if notifyHost && geometryChanged {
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
        pendingTransitionWork?.cancel()
        collapseSettleWork?.cancel()
        screenFollowTimer?.invalidate()
        screenFollowTimer = nil
        panel?.orderOut(nil)
        panel?.close()
        panel = nil
    }

    // ==============================
    // 私有居中画布编排、多屏跟随与悬停滞回
    // ==============================

    private func currentScreenPreference() -> ActiveScreenPreference {
        let mouse = NSEvent.mouseLocation
        let dx = mouse.x - lastMouseLocationAtActivation.x
        let dy = mouse.y - lastMouseLocationAtActivation.y
        if hypot(dx, dy) > 8 {
            preferActiveAppOverMouse = false
        }
        return preferActiveAppOverMouse ? .activeAppThenMouse : .mouseThenActiveApp
    }

    private func syncScreenFollowTimer() {
        let hasActiveLiveState =
            model.prefs.showLiveActivity
            && (model.totalPendingApprovals > 0 || model.totalRunning > 0 || !model.liveItems.isEmpty)
        let shouldPoll =
            NSScreen.screens.count > 1
            && (model.displayState != .dormant || (panel?.isVisible ?? false) || hasActiveLiveState)

        if shouldPoll {
            guard screenFollowTimer == nil else { return }
            let timer = Timer(timeInterval: 0.4, repeats: true) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.pollActiveScreenIfNeeded()
                }
            }
            RunLoop.main.add(timer, forMode: .common)
            screenFollowTimer = timer
        } else {
            screenFollowTimer?.invalidate()
            screenFollowTimer = nil
        }
    }

    private func pollActiveScreenIfNeeded() {
        guard NSScreen.screens.count > 1 else {
            syncScreenFollowTimer()
            return
        }
        // 指针停留在灵动岛内时不跨屏跳走，防止用户准备点击按钮时失手
        guard !pointerInside else { return }

        let pref = currentScreenPreference()
        let next = ScreenGeometryDetector.resolveAnchorGeometry(preference: pref)
        if next.displayID != model.geometry.displayID || !next.screenFrame.equalTo(model.geometry.screenFrame) {
            refreshGeometry(preference: pref, forceRebindSpace: true, notifyHost: true)
            if model.displayState != .toastPeek && !(model.displayState == .liveExpanded && computeRestingState() == .liveCompact) {
                reconcileVisibilityAndFrame()
            }
        }
    }

    private func computeRestingState() -> IslandDisplayState {
        if model.prefs.pauseInFullscreen &&
            ScreenGeometryDetector.isFrontScreenInFullscreenSpace(anchorGeometry: model.geometry) {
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

    private func reconcileVisibilityAndFrame(clearToastAfterSettle: Bool = false) {
        let next = computeRestingState()
        if !clearToastAfterSettle {
            model.activeToast = nil
        }
        transition(to: next, clearToastOnSettle: clearToastAfterSettle)
        if next == .dormant {
            emitHoverReservedState(expanded: false, forcedReserved: 0)
        } else {
            emitHoverReservedState(expanded: false, forcedReserved: model.bodySize(for: next).height)
        }
    }

    /// 统一状态机切换编排：
    /// - 展开前先以无动画事务把 `NSPanel` 居中扩至目标画布并提交首帧布局，再于下一轮主循环触发弹簧动画，
    ///   确保灵动岛始终从顶部正中向左右两侧与下方对称扩散，杜绝窗口左移引起的“从左向右展开”错觉；
    /// - 收起时保持画布静止，待对称收拢弹簧完成后再紧缩窗口或隐藏 `orderOut`，零裁切、零闪烁。
    private func transition(to nextState: IslandDisplayState, clearToastOnSettle: Bool = false) {
        pendingTransitionWork?.cancel()
        pendingTransitionWork = nil
        collapseSettleWork?.cancel()
        collapseSettleWork = nil

        let p = getOrCreatePanel()
        p.sharingType = model.prefs.hideDuringScreenShare ? .none : .readOnly

        if nextState == .dormant {
            guard p.isVisible else {
                runWithoutAnimation {
                    model.displayState = .dormant
                    if clearToastOnSettle {
                        model.activeToast = nil
                    }
                }
                syncScreenFollowTimer()
                return
            }

            if model.prefs.motionMode == "off" {
                runWithoutAnimation {
                    model.displayState = .dormant
                    model.activeToast = nil
                }
                p.orderOut(nil)
                syncScreenFollowTimer()
                return
            }

            withAnimation(model.animation(for: .dormant)) {
                model.displayState = .dormant
            }
            scheduleCollapseSettle(clearToast: clearToastOnSettle)
            return
        }

        let requiredFrame = targetPanelFrame(for: nextState, geometry: model.geometry)
        let isExpandingCanvas =
            !p.isVisible
            || requiredFrame.width > p.frame.width + 0.5
            || requiredFrame.height > p.frame.height + 0.5
            || abs(requiredFrame.midX - p.frame.midX) > 0.5
            || abs(requiredFrame.maxY - p.frame.maxY) > 0.5

        if isExpandingCanvas {
            let wasHidden = !p.isVisible
            runWithoutAnimation {
                if wasHidden {
                    model.displayState = .dormant
                }
                p.setFrame(requiredFrame, display: true, animate: false)
                p.contentView?.layoutSubtreeIfNeeded()
            }
            if wasHidden {
                p.orderFrontRegardless()
            }
            CATransaction.flush()

            if model.prefs.motionMode == "off" {
                runWithoutAnimation {
                    model.displayState = nextState
                }
                syncScreenFollowTimer()
                return
            }

            // 等待一帧（16ms）确保静止居中画布与顶中种子帧已向 WindowServer 提交，再触发对称弹簧展开
            let work = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.pendingTransitionWork = nil
                withAnimation(self.model.animation(for: nextState)) {
                    self.model.displayState = nextState
                }
                self.syncScreenFollowTimer()
            }
            pendingTransitionWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(16), execute: work)
            return
        }

        // 当前画布已足够容纳目标态（如展开态互切，或从展开态收拢回 liveCompact）
        if model.prefs.motionMode == "off" {
            runWithoutAnimation {
                model.displayState = nextState
                if clearToastOnSettle {
                    model.activeToast = nil
                }
                if nextState == .liveCompact {
                    applyPanelFrameWithoutAnimation(p, frame: compactPanelFrame(for: model.geometry))
                }
            }
            syncScreenFollowTimer()
            return
        }

        withAnimation(model.animation(for: nextState)) {
            model.displayState = nextState
        }
        if nextState == .liveCompact {
            scheduleCollapseSettle(clearToast: clearToastOnSettle)
        } else {
            syncScreenFollowTimer()
        }
    }

    private func scheduleCollapseSettle(clearToast: Bool) {
        let delayMs = model.prefs.motionMode == "reduced" ? 160 : 340
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.collapseSettleWork = nil
            guard let p = self.panel else { return }
            if self.model.displayState == .dormant {
                p.orderOut(nil)
                if clearToast {
                    self.model.activeToast = nil
                }
            } else if self.model.displayState == .liveCompact {
                if clearToast {
                    self.model.activeToast = nil
                }
                self.applyPanelFrameWithoutAnimation(p, frame: self.compactPanelFrame(for: self.model.geometry))
            }
            self.syncScreenFollowTimer()
        }
        collapseSettleWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: work)
    }

    private func targetPanelFrame(for state: IslandDisplayState, geometry: ScreenNotchGeometry) -> NSRect {
        switch state {
        case .toastPeek, .liveExpanded:
            return expandedCanvasFrame(for: geometry)
        case .liveCompact, .dormant:
            return compactPanelFrame(for: geometry)
        }
    }

    private func expandedCanvasFrame(for geometry: ScreenNotchGeometry) -> NSRect {
        let body = model.expandedCanvasBodySize
        return centeredTopFrame(bodyWidth: body.width, bodyHeight: body.height, geometry: geometry)
    }

    private func compactPanelFrame(for geometry: ScreenNotchGeometry) -> NSRect {
        let body = model.bodySize(for: .liveCompact)
        return centeredTopFrame(bodyWidth: body.width, bodyHeight: body.height, geometry: geometry)
    }

    private func centeredTopFrame(
        bodyWidth: CGFloat,
        bodyHeight: CGFloat,
        geometry: ScreenNotchGeometry
    ) -> NSRect {
        let earRadius: CGFloat = 9
        let padX: CGFloat = 24
        let padBottom: CGFloat = 22
        // 宽度向上取偶数，确保 centerX - panelW / 2 像素对齐，零 0.5pt 抖动
        let rawW = bodyWidth + earRadius * 2 + padX * 2
        let panelW = ceil(rawW / 2) * 2
        let panelH = ceil(bodyHeight + padBottom)
        let originX = round(geometry.centerX - panelW / 2)
        let originY = round(geometry.topAnchorY - panelH)
        return NSRect(x: originX, y: originY, width: panelW, height: panelH)
    }

    private func applyPanelFrameWithoutAnimation(_ p: UnconstrainedNotchPanel, frame: NSRect) {
        guard !p.frame.equalTo(frame) else { return }
        runWithoutAnimation {
            p.setFrame(frame, display: true, animate: false)
            p.contentView?.layoutSubtreeIfNeeded()
        }
    }

    private func runWithoutAnimation(_ body: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) {
            body()
        }
        CATransaction.commit()
    }

    private func getOrCreatePanel() -> UnconstrainedNotchPanel {
        if let existing = panel {
            return existing
        }
        let initial = compactPanelFrame(for: model.geometry)
        let p = UnconstrainedNotchPanel(
            contentRect: initial,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        p.isFloatingPanel = true
        p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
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
                    self.reconcileVisibilityAndFrame(clearToastAfterSettle: true)
                }
                toastAutoDismissWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(2200), execute: work)
            }
        }
    }

    private func expandLivePanelImmediately() {
        hoverEnterWork?.cancel()
        transition(to: .liveExpanded)
        emitHoverReservedState(expanded: true, forcedReserved: model.bodySize(for: .liveExpanded).height)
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

        reconcileVisibilityAndFrame(clearToastAfterSettle: true)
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
