import AppKit
import CoreGraphics
import Foundation

// ==============================
// macOS 显示器物理刘海、活跃屏幕与顶沿菜单栏几何探测器（design/0073）
// ==============================

struct ScreenNotchGeometry: Equatable {
    let displayID: CGDirectDisplayID
    let screenFrame: NSRect
    let hasPhysicalNotch: Bool
    let displayMode: String // "physical_notch" | "virtual_top_notch"
    let notchWidthPt: CGFloat
    let notchHeightPt: CGFloat
    let menuBarHeightPt: CGFloat

    var topAnchorY: CGFloat {
        screenFrame.maxY
    }

    var centerX: CGFloat {
        screenFrame.midX
    }
}

enum ActiveScreenPreference {
    /// 优先鼠标所在屏幕，再回退当前激活应用最前窗所在屏幕（跨屏移动、空间切换、通知弹出）。
    case mouseThenActiveApp
    /// 优先当前激活应用最前窗所在屏幕，再回退鼠标所在屏幕（Cmd+Tab / 跨屏点击激活应用）。
    case activeAppThenMouse
}

enum ScreenGeometryDetector {
    /// 依据当前用户活跃屏幕（鼠标位置 / 激活应用最前窗）解析灵动岛锚点几何，多屏切换时实时跟随。
    @MainActor
    static func resolveAnchorGeometry(
        preference: ActiveScreenPreference = .mouseThenActiveApp
    ) -> ScreenNotchGeometry {
        let screens = NSScreen.screens
        guard !screens.isEmpty else {
            return ScreenNotchGeometry(
                displayID: 0,
                screenFrame: NSRect(x: 0, y: 0, width: 1440, height: 900),
                hasPhysicalNotch: false,
                displayMode: "virtual_top_notch",
                notchWidthPt: 220,
                notchHeightPt: 0,
                menuBarHeightPt: 28
            )
        }

        let targetScreen: NSScreen
        if screens.count == 1 {
            targetScreen = screens[0]
        } else {
            switch preference {
            case .mouseThenActiveApp:
                targetScreen =
                    screenContainingMouse(in: screens)
                    ?? screenOfFrontmostApplication(in: screens)
                    ?? NSScreen.main
                    ?? screens[0]
            case .activeAppThenMouse:
                targetScreen =
                    screenOfFrontmostApplication(in: screens)
                    ?? screenContainingMouse(in: screens)
                    ?? NSScreen.main
                    ?? screens[0]
            }
        }

        return geometry(for: targetScreen, allScreens: screens)
    }

    @MainActor
    static func displayID(for screen: NSScreen) -> CGDirectDisplayID {
        (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
    }

    @MainActor
    static func screenContainingMouse(in screens: [NSScreen] = NSScreen.screens) -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        if let exact = screens.first(where: { $0.frame.contains(mouse) }) {
            return exact
        }
        // 处理鼠标正好贴在屏幕右边缘/上边缘（半开区间边界）的情况
        return screens.first(where: { frame in
            mouse.x >= frame.frame.minX && mouse.x <= frame.frame.maxX
                && mouse.y >= frame.frame.minY && mouse.y <= frame.frame.maxY
        })
    }

    /// 通过零权限 `CGWindowListCopyWindowInfo` 查找当前前台激活应用最前普通窗口所在的屏幕。
    @MainActor
    static func screenOfFrontmostApplication(in screens: [NSScreen] = NSScreen.screens) -> NSScreen? {
        guard !screens.isEmpty,
              let frontApp = NSWorkspace.shared.frontmostApplication else {
            return nil
        }
        let frontPID = frontApp.processIdentifier
        if frontPID == ProcessInfo.processInfo.processIdentifier {
            return nil
        }
        if frontApp.bundleIdentifier == "com.apple.loginwindow" {
            return nil
        }
        guard let windowList = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] else {
            return nil
        }

        let primaryHeight = primaryQuartzHeight(in: screens)
        for info in windowList {
            guard let pid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
                  pid == frontPID else {
                continue
            }
            let layer = (info[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1
            if layer != 0 { continue }
            let alpha = (info[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1.0
            if alpha <= 0.01 { continue }
            guard let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let cgRect = CGRect(dictionaryRepresentation: boundsDict),
                  cgRect.width >= 48,
                  cgRect.height >= 48 else {
                continue
            }

            let appKitRect = quartzToAppKitRect(cgRect, primaryHeight: primaryHeight)
            if let matched = bestScreen(intersecting: appKitRect, in: screens) {
                return matched
            }
        }
        return nil
    }

    /// 检测目标屏幕当前是否处于隐藏菜单栏的全屏应用空间（兼容多屏合并/独立空间，避免副屏误判）。
    @MainActor
    static func isFrontScreenInFullscreenSpace(anchorGeometry: ScreenNotchGeometry) -> Bool {
        let screens = NSScreen.screens
        guard let screen = screens.first(where: {
            (anchorGeometry.displayID != 0 && displayID(for: $0) == anchorGeometry.displayID)
                || $0.frame.equalTo(anchorGeometry.screenFrame)
        }) ?? NSScreen.main else {
            return false
        }

        guard let windowList = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] else {
            // 回退保守判断：仅主屏或开启独立空间时才用 visibleFrame 顶距近似判定
            let canTrustMenuGap = NSScreen.screensHaveSeparateSpaces || screen == screens.first
            guard canTrustMenuGap else { return false }
            let menuGap = screen.frame.maxY - screen.visibleFrame.maxY
            return screen.safeAreaInsets.top == 0 && menuGap < 4
        }

        let primaryHeight = primaryQuartzHeight(in: screens)
        let screenFrame = screen.frame
        let selfPID = ProcessInfo.processInfo.processIdentifier

        var hasMenuBarOnScreen = false
        var hasFullscreenAppWindowOnScreen = false

        for info in windowList {
            let layer = (info[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1
            guard let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let cgRect = CGRect(dictionaryRepresentation: boundsDict) else {
                continue
            }
            let appKitRect = quartzToAppKitRect(cgRect, primaryHeight: primaryHeight)

            // 菜单栏层（layer 24）：若目标屏幕顶沿存在活跃菜单栏，则该屏幕当前不是隐藏菜单栏的全屏态
            if layer == 24 {
                let owner = (info[kCGWindowOwnerName as String] as? String) ?? ""
                if owner == "Window Server" && cgRect.height >= 18 && cgRect.height <= 64 {
                    let inter = screenFrame.intersection(appKitRect)
                    if !inter.isNull && inter.width >= screenFrame.width * 0.5 && abs(appKitRect.maxY - screenFrame.maxY) <= 4 {
                        hasMenuBarOnScreen = true
                    }
                }
                continue
            }

            if layer != 0 { continue }
            let pid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0
            if pid == selfPID { continue }
            let owner = (info[kCGWindowOwnerName as String] as? String) ?? ""
            if owner == "Dock" || owner == "Window Server" || owner == "Wallpaper" || owner == "loginwindow" {
                continue
            }
            let alpha = (info[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1.0
            if alpha <= 0.01 { continue }

            let inter = screenFrame.intersection(appKitRect)
            if !inter.isNull
                && inter.width >= screenFrame.width - 2
                && inter.height >= screenFrame.height - 2 {
                hasFullscreenAppWindowOnScreen = true
            }
        }

        return hasFullscreenAppWindowOnScreen && !hasMenuBarOnScreen
    }

    // ==============================
    // 私有几何构建与 Quartz 坐标系转换辅助
    // ==============================

    @MainActor
    private static func geometry(for screen: NSScreen, allScreens: [NSScreen]) -> ScreenNotchGeometry {
        let frame = screen.frame
        let id = displayID(for: screen)
        let safeTop = screen.safeAreaInsets.top
        let rawMenuBar = max(0, frame.maxY - screen.visibleFrame.maxY)
        let statusBarThickness = max(24, NSStatusBar.system.thickness)
        let detectedMenuBar = detectMenuBarHeightOnScreen(screenFrame: frame, allScreens: allScreens)
        let menuBarHeight: CGFloat = {
            if rawMenuBar >= 22 { return rawMenuBar }
            if let detectedMenuBar, detectedMenuBar >= 22 { return detectedMenuBar }
            return safeTop > 0 ? safeTop : statusBarThickness
        }()

        if safeTop > 0,
           let leftArea = screen.auxiliaryTopLeftArea,
           let rightArea = screen.auxiliaryTopRightArea {
            let computedWidth = max(140, frame.width - leftArea.width - rightArea.width)
            return ScreenNotchGeometry(
                displayID: id,
                screenFrame: frame,
                hasPhysicalNotch: true,
                displayMode: "physical_notch",
                notchWidthPt: computedWidth,
                notchHeightPt: safeTop,
                menuBarHeightPt: safeTop
            )
        }

        // 无物理刘海屏：同样锚定至当前活跃屏幕最顶沿 y = 0（菜单栏水平正中），高度贴合菜单栏厚度
        return ScreenNotchGeometry(
            displayID: id,
            screenFrame: frame,
            hasPhysicalNotch: false,
            displayMode: "virtual_top_notch",
            notchWidthPt: 220,
            notchHeightPt: 0,
            menuBarHeightPt: min(38, max(26, menuBarHeight))
        )
    }

    @MainActor
    private static func detectMenuBarHeightOnScreen(
        screenFrame: NSRect,
        allScreens: [NSScreen]
    ) -> CGFloat? {
        guard let windowList = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] else {
            return nil
        }
        let primaryHeight = primaryQuartzHeight(in: allScreens)
        for info in windowList {
            let layer = (info[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1
            if layer != 24 { continue }
            let owner = (info[kCGWindowOwnerName as String] as? String) ?? ""
            if owner != "Window Server" { continue }
            guard let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let cgRect = CGRect(dictionaryRepresentation: boundsDict),
                  cgRect.height >= 20,
                  cgRect.height <= 64 else {
                continue
            }
            let appKitRect = quartzToAppKitRect(cgRect, primaryHeight: primaryHeight)
            let inter = screenFrame.intersection(appKitRect)
            if !inter.isNull && inter.width >= screenFrame.width * 0.5 && abs(appKitRect.maxY - screenFrame.maxY) <= 4 {
                return cgRect.height
            }
        }
        return nil
    }

    /// Quartz 全局坐标原点位于主屏左上角（AppKit `screens[0].frame.origin == (0, 0)`）。
    private static func primaryQuartzHeight(in screens: [NSScreen]) -> CGFloat {
        if let zeroOrigin = screens.first(where: { $0.frame.origin.x == 0 && $0.frame.origin.y == 0 }) {
            return zeroOrigin.frame.height
        }
        return screens.first?.frame.height ?? 0
    }

    private static func quartzToAppKitRect(_ cgRect: CGRect, primaryHeight: CGFloat) -> NSRect {
        NSRect(
            x: cgRect.origin.x,
            y: primaryHeight - cgRect.origin.y - cgRect.height,
            width: cgRect.width,
            height: cgRect.height
        )
    }

    private static func bestScreen(intersecting rect: NSRect, in screens: [NSScreen]) -> NSScreen? {
        var best: NSScreen?
        var bestArea: CGFloat = 0
        for screen in screens {
            let inter = screen.frame.intersection(rect)
            if inter.isNull { continue }
            let area = inter.width * inter.height
            if area > bestArea {
                bestArea = area
                best = screen
            }
        }
        return best
    }
}
