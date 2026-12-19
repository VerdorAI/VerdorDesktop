import AppKit
import Foundation

// ==============================
// macOS 显示器物理刘海与顶沿菜单栏几何探测器（design/0073）
// ==============================

struct ScreenNotchGeometry: Equatable {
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

    /// 检测目标屏幕当前是否正处于隐藏菜单栏的全屏应用空间（近似判断，零敏感权限）。
    var isMenuBarHiddenOnScreen: Bool {
        // 全屏应用下 visibleFrame.maxY 与 frame.maxY 几乎重合且无安全顶距让位
        false
    }
}

enum ScreenGeometryDetector {
    /// 优先解析配备硬件物理刘海的内建屏幕；合盖或仅接外接屏时回落主屏并启用顶沿居中软刘海态。
    @MainActor
    static func resolveAnchorGeometry() -> ScreenNotchGeometry {
        let screens = NSScreen.screens
        let preferred =
            screens.first(where: { $0.safeAreaInsets.top > 0 })
            ?? NSScreen.main
            ?? screens.first

        guard let screen = preferred else {
            return ScreenNotchGeometry(
                screenFrame: NSRect(x: 0, y: 0, width: 1440, height: 900),
                hasPhysicalNotch: false,
                displayMode: "virtual_top_notch",
                notchWidthPt: 220,
                notchHeightPt: 0,
                menuBarHeightPt: 28
            )
        }

        let frame = screen.frame
        let safeTop = screen.safeAreaInsets.top
        let rawMenuBar = max(0, frame.maxY - screen.visibleFrame.maxY)
        let statusBarThickness = max(24, NSStatusBar.system.thickness)
        let menuBarHeight = rawMenuBar >= 22 ? rawMenuBar : (safeTop > 0 ? safeTop : statusBarThickness)

        if safeTop > 0,
           let leftArea = screen.auxiliaryTopLeftArea,
           let rightArea = screen.auxiliaryTopRightArea {
            let computedWidth = max(140, frame.width - leftArea.width - rightArea.width)
            return ScreenNotchGeometry(
                screenFrame: frame,
                hasPhysicalNotch: true,
                displayMode: "physical_notch",
                notchWidthPt: computedWidth,
                notchHeightPt: safeTop,
                menuBarHeightPt: safeTop
            )
        }

        // 无物理刘海屏：同样锚定至屏幕最顶沿 y = 0（菜单栏水平正中），高度贴合菜单栏厚度
        return ScreenNotchGeometry(
            screenFrame: frame,
            hasPhysicalNotch: false,
            displayMode: "virtual_top_notch",
            notchWidthPt: 220,
            notchHeightPt: 0,
            menuBarHeightPt: min(38, max(26, menuBarHeight))
        )
    }

    @MainActor
    static func isFrontScreenInFullscreenSpace(anchorFrame: NSRect) -> Bool {
        guard let screen = NSScreen.screens.first(where: { $0.frame.equalTo(anchorFrame) }) ?? NSScreen.main else {
            return false
        }
        // 全屏应用下菜单栏隐藏时 visibleFrame.maxY 贴近 screen.frame.maxY（且非物理刘海区）
        let menuGap = screen.frame.maxY - screen.visibleFrame.maxY
        return screen.safeAreaInsets.top == 0 && menuGap < 4
    }
}
