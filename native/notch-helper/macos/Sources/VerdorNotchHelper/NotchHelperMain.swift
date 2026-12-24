import AppKit
import Foundation

// ==============================
// macOS 刘海灵动岛原生辅助程序入口（零敏感系统权限 · stdin EOF 自动退出）
// ==============================

@main
enum VerdorNotchHelperMain {
    @MainActor
    private static var screenObserver: NSObjectProtocol?
    @MainActor
    private static var spaceObserver: NSObjectProtocol?
    @MainActor
    private static var activateAppObserver: NSObjectProtocol?

    @MainActor
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)

        let writer = NdjsonWriter()
        let controller = NotchWindowController(writer: writer)

        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { _ in
            Task { @MainActor in
                controller.handleScreenParametersChanged()
            }
        }

        spaceObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.activeSpaceDidChangeNotification,
            object: nil,
            queue: .main
        ) { _ in
            Task { @MainActor in
                controller.handleActiveSpaceChanged()
            }
        }

        activateAppObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { _ in
            Task { @MainActor in
                controller.handleActiveApplicationChanged()
            }
        }

        // 独立后台队列持续读取父进程 stdin NDJSON 命令；使用主队列严格 FIFO 派发，遇 EOF 立即自退出防孤儿进程
        DispatchQueue.global(qos: .userInitiated).async {
            while let rawLine = readLine(strippingNewline: true) {
                let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                if line.isEmpty { continue }
                guard let data = line.data(using: .utf8),
                      let req = try? JSONDecoder().decode(RpcRequestEnvelope.self, from: data) else {
                    continue
                }
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        handleRequest(req, controller: controller, writer: writer)
                    }
                }
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    removeObservers()
                    controller.teardown()
                    NSApplication.shared.terminate(nil)
                }
            }
        }

        app.run()
    }

    @MainActor
    private static func removeObservers() {
        if let observer = screenObserver {
            NotificationCenter.default.removeObserver(observer)
            screenObserver = nil
        }
        if let observer = spaceObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(observer)
            spaceObserver = nil
        }
        if let observer = activateAppObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(observer)
            activateAppObserver = nil
        }
    }

    @MainActor
    private static func handleRequest(
        _ req: RpcRequestEnvelope,
        controller: NotchWindowController,
        writer: NdjsonWriter
    ) {
        let params = req.params ?? [:]
        switch req.method {
        case "handshake":
            writer.sendResponse(id: req.id, result: controller.handshakeResult())

        case "set_preferences":
            var prefs = HelperPreferencesModel()
            prefs.themePolarity = params["theme_polarity"]?.stringValue ?? "dark"
            let rawPalette = params["color_palette"]?.stringValue ?? "qinqi"
            prefs.colorPalette = (rawPalette == "moon") ? "moon" : "qinqi"
            if let colorsObj = params["theme_colors"]?.objectValue {
                prefs.themeColors = NotchThemeColorsModel(
                    primary: colorsObj["primary"]?.stringValue,
                    primaryForeground: colorsObj["primary_foreground"]?.stringValue,
                    amber: colorsObj["amber"]?.stringValue,
                    destructive: colorsObj["destructive"]?.stringValue,
                    destructiveForeground: colorsObj["destructive_foreground"]?.stringValue,
                    done: colorsObj["done"]?.stringValue,
                    foreground: colorsObj["foreground"]?.stringValue,
                    mutedForeground: colorsObj["muted_foreground"]?.stringValue,
                    surfaceTint: colorsObj["surface_tint"]?.stringValue
                )
            }
            prefs.motionMode = params["motion_mode"]?.stringValue ?? "full"
            prefs.showLiveActivity = params["show_live_activity"]?.boolValue ?? true
            prefs.avoidMenuBarSides = params["avoid_menu_bar_sides"]?.boolValue ?? false
            prefs.pauseInFullscreen = params["pause_in_fullscreen"]?.boolValue ?? true
            prefs.hideDuringScreenShare = params["hide_during_screen_share"]?.boolValue ?? true
            prefs.soundEnabled = params["sound_enabled"]?.boolValue ?? true
            controller.updatePreferences(prefs)
            writer.sendResponse(id: req.id, result: ["ok": true])

        case "sync_live_activities":
            var items: [LiveActivityItemModel] = []
            if let arr = params["items"]?.arrayValue {
                for entry in arr.prefix(5) {
                    guard let obj = entry.objectValue,
                          let id = obj["id"]?.stringValue,
                          let title = obj["title"]?.stringValue else {
                        continue
                    }
                    items.append(LiveActivityItemModel(
                        id: id,
                        kind: obj["kind"]?.stringValue ?? "session_running",
                        title: title,
                        subtitle: obj["subtitle"]?.stringValue ?? "",
                        sessionId: obj["session_id"]?.stringValue,
                        approvalId: obj["approval_id"]?.stringValue
                    ))
                }
            }
            let totalPending = params["total_pending_approvals"]?.intValue ?? 0
            let totalRunning = params["total_running"]?.intValue ?? items.count
            controller.syncLiveActivities(items: items, totalPending: totalPending, totalRunning: totalRunning)
            writer.sendResponse(id: req.id, result: ["ok": true])

        case "present_toast":
            var actions: [ToastActionModel] = []
            if let arr = params["actions"]?.arrayValue {
                for entry in arr.prefix(4) {
                    guard let obj = entry.objectValue,
                          let id = obj["id"]?.stringValue,
                          let label = obj["label"]?.stringValue else {
                        continue
                    }
                    actions.append(ToastActionModel(
                        id: id,
                        label: label,
                        style: obj["style"]?.stringValue ?? "default"
                    ))
                }
            }
            let toast = ToastModel(
                toastId: params["toast_id"]?.stringValue ?? UUID().uuidString,
                notificationKey: params["notification_key"]?.stringValue ?? "",
                level: params["level"]?.stringValue ?? "info",
                category: params["category"]?.stringValue ?? "turnCompleted",
                title: params["title"]?.stringValue ?? "幽篁通知",
                body: params["body"]?.stringValue ?? "",
                sessionId: params["session_id"]?.stringValue,
                approvalId: params["approval_id"]?.stringValue,
                autoDismissMs: params["auto_dismiss_ms"]?.intValue ?? 4500,
                actions: actions
            )
            controller.presentToast(toast)
            writer.sendResponse(id: req.id, result: ["ok": true])

        case "dismiss_toast":
            controller.dismissToast(
                notificationKey: params["notification_key"]?.stringValue,
                toastId: params["toast_id"]?.stringValue,
                clearAll: params["clear_all"]?.boolValue ?? false
            )
            writer.sendResponse(id: req.id, result: ["ok": true])

        case "shutdown":
            writer.sendResponse(id: req.id, result: ["ok": true])
            controller.teardown()
            DispatchQueue.main.async {
                NSApplication.shared.terminate(nil)
            }

        default:
            writer.sendError(id: req.id, code: "method_not_found", message: "Unsupported method: \(req.method)")
        }
    }
}
