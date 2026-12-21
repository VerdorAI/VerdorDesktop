import SwiftUI

// ==============================
// 幽篁刘海灵动岛连续曲率外廓与 SwiftUI 四态视图（对齐 spec/0020 & design/0073）
// ==============================

enum IslandDisplayState: Equatable {
    case dormant
    case liveCompact
    case toastPeek
    case liveExpanded
}

/// 顶沿带左右平滑凹弧耳廓、严格以画布水平中线 `rect.midX` 对称展开的连续曲率刘海形状。
///
/// 通过将 `islandWidth`、`islandHeight`、`topEarRadius`、`bottomCornerRadius` 全部纳入
/// `animatableData` 并在固定居中的画布坐标系中按 `rect.midX ± totalW / 2` 绘制，
/// 从数学上确保任何展开/收起都由顶部正中向左右两侧与下方对称扩散，杜绝左对齐向右拉伸。
struct CenteredNotchShape: Shape {
    var islandWidth: CGFloat
    var islandHeight: CGFloat
    var topEarRadius: CGFloat
    var bottomCornerRadius: CGFloat

    var animatableData: AnimatablePair<
        AnimatablePair<CGFloat, CGFloat>,
        AnimatablePair<CGFloat, CGFloat>
    > {
        get {
            AnimatablePair(
                AnimatablePair(islandWidth, islandHeight),
                AnimatablePair(topEarRadius, bottomCornerRadius)
            )
        }
        set {
            islandWidth = newValue.first.first
            islandHeight = newValue.first.second
            topEarRadius = newValue.second.first
            bottomCornerRadius = newValue.second.second
        }
    }

    func path(in rect: CGRect) -> Path {
        let clampedEar = max(0, topEarRadius)
        let totalW = min(rect.width, max(clampedEar * 2 + 4, islandWidth + clampedEar * 2))
        let h = min(rect.height, max(2, islandHeight))

        let left = rect.midX - totalW / 2
        let right = rect.midX + totalW / 2
        let top = rect.minY
        let bottom = rect.minY + h

        let ear = min(clampedEar, totalW * 0.14, h * 0.45)
        let br = min(
            max(0, bottomCornerRadius),
            max(0, (totalW - ear * 2) * 0.45),
            max(0, h * 0.85)
        )

        var p = Path()
        p.move(to: CGPoint(x: left, y: top))
        // 左上凹弧耳廓
        p.addQuadCurve(
            to: CGPoint(x: left + ear, y: top + ear),
            control: CGPoint(x: left + ear, y: top)
        )
        // 左侧竖边至左下圆角
        p.addLine(to: CGPoint(x: left + ear, y: bottom - br))
        p.addQuadCurve(
            to: CGPoint(x: left + ear + br, y: bottom),
            control: CGPoint(x: left + ear, y: bottom)
        )
        // 底部平边至右下圆角
        p.addLine(to: CGPoint(x: right - ear - br, y: bottom))
        p.addQuadCurve(
            to: CGPoint(x: right - ear, y: bottom - br),
            control: CGPoint(x: right - ear, y: bottom)
        )
        // 右侧竖边至右上凹弧耳廓
        p.addLine(to: CGPoint(x: right - ear, y: top + ear))
        p.addQuadCurve(
            to: CGPoint(x: right, y: top),
            control: CGPoint(x: right - ear, y: top)
        )
        p.closeSubpath()
        return p
    }
}

/// 灵动岛共享响应式状态模型（单线程 @MainActor 驱动）。
@MainActor
final class NotchViewModel: ObservableObject {
    @Published var displayState: IslandDisplayState = .dormant
    @Published var geometry: ScreenNotchGeometry = ScreenGeometryDetector.resolveAnchorGeometry()
    @Published var prefs: HelperPreferencesModel = HelperPreferencesModel()
    @Published var liveItems: [LiveActivityItemModel] = []
    @Published var totalPendingApprovals: Int = 0
    @Published var totalRunning: Int = 0
    @Published var activeToast: ToastModel? = nil

    var onAction: ((String, String?, String?, String?) -> Void)?
    var onHoverChange: ((Bool) -> Void)?
    var onCompactTap: (() -> Void)?

    var hasPendingApprovals: Bool {
        totalPendingApprovals > 0 || liveItems.contains(where: { $0.kind == "approval_pending" })
    }

    var compactSummaryText: String {
        if hasPendingApprovals {
            let count = max(1, totalPendingApprovals)
            return "\(count) 项操作等待确认"
        }
        let running = max(totalRunning, liveItems.count)
        if let first = liveItems.first, !first.title.isEmpty {
            let shortTitle = first.title.count > 10 ? String(first.title.prefix(10)) + "…" : first.title
            return "\(running) 个对话进行中 · \(shortTitle)"
        }
        return "\(running) 个对话进行中"
    }

    /// 计算指定状态下灵动岛内容主体（不含两侧凹弧耳廓）的目标宽高。
    func bodySize(for state: IslandDisplayState) -> CGSize {
        let baseH = geometry.hasPhysicalNotch ? geometry.notchHeightPt : geometry.menuBarHeightPt
        let baseW = geometry.hasPhysicalNotch ? geometry.notchWidthPt : 220

        switch state {
        case .dormant:
            if geometry.hasPhysicalNotch {
                return CGSize(width: baseW, height: baseH)
            }
            // 无刘海屏收起/初始种子：位于顶部正中 y = 0 的极薄小胶囊，展开时从顶沿正中向两侧对称扩散
            return CGSize(width: 96, height: 8)
        case .liveCompact:
            if geometry.hasPhysicalNotch {
                if prefs.avoidMenuBarSides {
                    // 防遮挡模式：宽度严格等于物理刘海，左右零侵占，下方轻垂 22pt 极薄状态唇
                    return CGSize(width: baseW, height: baseH + 22)
                }
                // 平齐双翼模式：高度严格等于物理刘海（零下凸！），左右各轻伸 34pt
                return CGSize(width: baseW + 68, height: baseH)
            }
            // 无刘海屏：顶沿居中贴平菜单栏，直接展示一行简洁状态文字
            return CGSize(width: 262, height: baseH)
        case .toastPeek:
            let topPad: CGFloat = geometry.hasPhysicalNotch ? baseH : 10
            let hasMultiActions = (activeToast?.actions.count ?? 0) > 1
            let contentH: CGFloat = hasMultiActions ? 92 : 84
            return CGSize(width: 382, height: topPad + contentH)
        case .liveExpanded:
            let topPad: CGFloat = geometry.hasPhysicalNotch ? baseH : 10
            let rows = min(3, max(1, liveItems.count))
            let contentH: CGFloat = 44 + CGFloat(rows) * 48 + 12
            return CGSize(width: 404, height: topPad + contentH)
        }
    }

    /// 当前状态的灵动岛内容主体目标宽高。
    var targetBodySize: CGSize {
        bodySize(for: displayState)
    }

    /// 展开态画布最大尺寸（确保 `toastPeek` 与 `liveExpanded` 在完全静止的居中画布中对称展开/收起）。
    var expandedCanvasBodySize: CGSize {
        let baseH = geometry.hasPhysicalNotch ? geometry.notchHeightPt : geometry.menuBarHeightPt
        let topPad: CGFloat = geometry.hasPhysicalNotch ? baseH : 10
        let maxW = max(404, geometry.hasPhysicalNotch ? geometry.notchWidthPt + 120 : 404)
        let maxH = topPad + 44 + 3 * 48 + 16
        return CGSize(width: maxW, height: maxH)
    }

    func animation(for state: IslandDisplayState) -> Animation? {
        switch prefs.motionMode {
        case "off":
            return nil
        case "reduced":
            return .easeOut(duration: 0.14)
        default:
            switch state {
            case .dormant:
                // spec/0020 SPRING_VELVET_DISMISS (330 / 36 / 0.85)
                return .interpolatingSpring(mass: 0.85, stiffness: 330, damping: 36)
            case .liveExpanded:
                // spec/0020 SPRING_VELVET_PANEL (245 / 30 / 0.95)
                return .interpolatingSpring(mass: 0.95, stiffness: 245, damping: 30)
            default:
                // spec/0020 SPRING_VELVET_CARD (275 / 31 / 0.9)
                return .interpolatingSpring(mass: 0.9, stiffness: 275, damping: 31)
            }
        }
    }

    var activeAnimation: Animation? {
        animation(for: displayState)
    }
}

struct NotchRootView: View {
    @ObservedObject var model: NotchViewModel

    private let verdorGreen = Color(red: 74 / 255, green: 153 / 255, blue: 118 / 255)
    private let verdorAmber = Color(red: 212 / 255, green: 155 / 255, blue: 62 / 255)
    private let verdorRed = Color(red: 212 / 255, green: 98 / 255, blue: 98 / 255)

    var body: some View {
        let isDormant = model.displayState == .dormant
        let isCompact = model.displayState == .liveCompact
        let size = model.targetBodySize
        let earRadius: CGFloat = isDormant ? (model.geometry.hasPhysicalNotch ? 6 : 5) : 9
        let bottomR: CGFloat = isDormant ? 8 : (isCompact ? 14 : 22)
        let shellOpacity: Double = (isDormant && !model.geometry.hasPhysicalNotch) ? 0 : 1
        let outlineShape = CenteredNotchShape(
            islandWidth: size.width,
            islandHeight: size.height,
            topEarRadius: earRadius,
            bottomCornerRadius: bottomR
        )

        ZStack(alignment: .top) {
            // 1. 全画布严格居中对称轮廓：仅沿 rect.midX 向左右两侧与下方扩散
            outlineShape
                .fill(Color.black)
                .overlay(
                    outlineShape
                        .stroke(
                            Color.white.opacity(isDormant ? 0 : (isCompact ? 0.04 : 0.10)),
                            lineWidth: 0.8
                        )
                )
                .shadow(
                    color: Color.black.opacity(isDormant ? 0 : (isCompact ? 0.22 : 0.48)),
                    radius: isCompact ? 8 : 20,
                    y: 6
                )
                .opacity(shellOpacity)
                .allowsHitTesting(false)

            // 2. 内容层共享完全一致的全画布 outlineShape 裁切蒙版，从顶部正中平滑显现，零左对齐拉伸
            ZStack(alignment: .top) {
                contentLayer
                    .contentShape(Rectangle())
                    .onHover { hovering in
                        model.onHoverChange?(hovering)
                    }
                    .onTapGesture {
                        if model.displayState == .liveCompact {
                            model.onCompactTap?()
                        }
                    }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .scaleEffect(x: isDormant ? 0.88 : 1.0, y: isDormant ? 0.72 : 1.0, anchor: .top)
            .opacity(isDormant ? 0 : 1)
            .clipShape(outlineShape)
            .allowsHitTesting(!isDormant)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.clear)
        .animation(model.activeAnimation, value: model.prefs.avoidMenuBarSides)
        .animation(model.activeAnimation, value: model.activeToast?.toastId)
        .animation(model.activeAnimation, value: model.liveItems.count)
    }

    @ViewBuilder
    private var contentLayer: some View {
        switch model.displayState {
        case .dormant:
            if model.activeToast != nil {
                toastView
                    .frame(width: model.bodySize(for: .toastPeek).width, alignment: .top)
            } else {
                EmptyView()
            }
        case .liveCompact:
            let compactSize = model.bodySize(for: .liveCompact)
            compactView(bodyWidth: compactSize.width)
                .frame(width: compactSize.width, height: compactSize.height, alignment: .top)
        case .toastPeek:
            let toastSize = model.bodySize(for: .toastPeek)
            toastView
                .frame(width: toastSize.width, height: toastSize.height, alignment: .top)
        case .liveExpanded:
            let expandedSize = model.bodySize(for: .liveExpanded)
            expandedView
                .frame(width: expandedSize.width, height: expandedSize.height, alignment: .top)
        }
    }

    @ViewBuilder
    private func compactView(bodyWidth: CGFloat) -> some View {
        let accent = model.hasPendingApprovals ? verdorAmber : verdorGreen
        if model.geometry.hasPhysicalNotch {
            if model.prefs.avoidMenuBarSides {
                // 不占菜单栏两侧：顶部与物理刘海齐平留黑，下方 22pt 轻垂极简状态唇
                VStack(spacing: 0) {
                    Spacer().frame(height: model.geometry.notchHeightPt)
                    HStack(spacing: 6) {
                        Circle()
                            .fill(accent)
                            .frame(width: 7, height: 7)
                        Text(model.hasPendingApprovals ? "\(max(1, model.totalPendingApprovals)) 项等待确认" : "\(max(model.totalRunning, model.liveItems.count)) 个对话进行中")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundColor(Color.white.opacity(0.90))
                            .lineLimit(1)
                    }
                    .frame(height: 22)
                    .padding(.horizontal, 10)
                }
            } else {
                // 平齐双翼：严格锁定高度 === H_notch（零下凸），左右翼各展示极简微标
                HStack(spacing: 0) {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(accent)
                            .frame(width: 8, height: 8)
                    }
                    .frame(width: 34, alignment: .center)

                    Spacer(minLength: model.geometry.notchWidthPt)

                    HStack(spacing: 4) {
                        Text(model.hasPendingApprovals ? "\(max(1, model.totalPendingApprovals))" : "\(max(model.totalRunning, model.liveItems.count))")
                            .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundColor(accent)
                    }
                    .frame(width: 34, alignment: .center)
                }
                .frame(width: bodyWidth, height: model.geometry.notchHeightPt)
            }
        } else {
            // 无刘海屏：顶沿居中 y=0 直接显示简洁状态文字，不挡下方窗口标题栏
            HStack(spacing: 7) {
                Circle()
                    .fill(accent)
                    .frame(width: 7.5, height: 7.5)
                Text(model.compactSummaryText)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundColor(Color.white.opacity(0.92))
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .padding(.horizontal, 14)
            .frame(width: bodyWidth, height: model.geometry.menuBarHeightPt)
        }
    }

    @ViewBuilder
    private var toastView: some View {
        let topPad: CGFloat = model.geometry.hasPhysicalNotch ? model.geometry.notchHeightPt : 10
        if let toast = model.activeToast {
            let tint: Color = toast.level == "error"
                ? verdorRed
                : toast.level == "warning"
                    ? verdorAmber
                    : verdorGreen
            let symbolName: String = toast.level == "error"
                ? "exclamationmark.triangle.fill"
                : toast.level == "warning"
                    ? "checkmark.shield.fill"
                    : "checkmark.circle.fill"

            VStack(alignment: .leading, spacing: 9) {
                Spacer().frame(height: topPad)
                HStack(alignment: .top, spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(tint.opacity(0.18))
                        Image(systemName: symbolName)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundColor(tint)
                    }
                    .frame(width: 28, height: 28)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(toast.title)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(Color.white.opacity(0.95))
                            .lineLimit(1)
                        Text(toast.body)
                            .font(.system(size: 11.5))
                            .foregroundColor(Color.white.opacity(0.70))
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }

                HStack(spacing: 7) {
                    Spacer(minLength: 0)
                    ForEach(toast.actions) { act in
                        Button(action: {
                            model.onAction?(act.id, toast.notificationKey, toast.sessionId, toast.approvalId)
                        }) {
                            Text(act.label)
                                .font(.system(size: 11.5, weight: act.style == "primary" ? .semibold : .medium))
                                .padding(.horizontal, 11)
                                .frame(height: 25)
                                .background(
                                    Capsule()
                                        .fill(
                                            act.style == "primary"
                                                ? verdorGreen
                                                : act.style == "danger"
                                                    ? verdorRed.opacity(0.22)
                                                    : Color.white.opacity(0.10)
                                        )
                                )
                                .foregroundColor(
                                    act.style == "primary"
                                        ? Color(red: 11 / 255, green: 22 / 255, blue: 17 / 255)
                                        : act.style == "danger"
                                            ? Color(red: 242 / 255, green: 148 / 255, blue: 148 / 255)
                                            : Color.white.opacity(0.90)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.horizontal, 15)
            .padding(.bottom, 12)
        }
    }

    @ViewBuilder
    private var expandedView: some View {
        let topPad: CGFloat = model.geometry.hasPhysicalNotch ? model.geometry.notchHeightPt : 10
        let accent = model.hasPendingApprovals ? verdorAmber : verdorGreen

        VStack(alignment: .leading, spacing: 8) {
            Spacer().frame(height: topPad)
            HStack {
                HStack(spacing: 6) {
                    Circle().fill(accent).frame(width: 7.5, height: 7.5)
                    Text(
                        model.hasPendingApprovals
                            ? "\(max(1, model.totalPendingApprovals)) 项等待确认 · \(model.totalRunning) 项运行中"
                            : "后台运行中 · \(max(model.totalRunning, model.liveItems.count)) 项"
                    )
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(Color.white.opacity(0.92))
                }
                Spacer()
                Button("暂停 1 小时") {
                    model.onAction?("mute_1h", nil, nil, nil)
                }
                .buttonStyle(.plain)
                .font(.system(size: 11))
                .foregroundColor(Color.white.opacity(0.75))
                .padding(.horizontal, 8)
                .frame(height: 22)
                .background(RoundedRectangle(cornerRadius: 6).fill(Color.white.opacity(0.09)))

                Button("打开幽篁") {
                    model.onAction?("open_app", nil, nil, nil)
                }
                .buttonStyle(.plain)
                .font(.system(size: 11, weight: .medium))
                .foregroundColor(Color.white.opacity(0.90))
                .padding(.horizontal, 8)
                .frame(height: 22)
                .background(RoundedRectangle(cornerRadius: 6).fill(Color.white.opacity(0.14)))
            }

            VStack(spacing: 5) {
                ForEach(model.liveItems.prefix(3)) { item in
                    let isWait = item.kind == "approval_pending"
                    let itemColor = isWait ? verdorAmber : verdorGreen
                    Button(action: {
                        model.onAction?("open", nil, item.sessionId, item.approvalId)
                    }) {
                        HStack(spacing: 9) {
                            Circle()
                                .fill(itemColor)
                                .frame(width: 7, height: 7)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(item.title)
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundColor(Color.white.opacity(0.94))
                                    .lineLimit(1)
                                Text(item.subtitle)
                                    .font(.system(size: 10.5))
                                    .foregroundColor(Color.white.opacity(0.58))
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 4)
                            Text(isWait ? "待确认" : "运行中")
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundColor(itemColor)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(itemColor.opacity(0.18)))
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(Color.white.opacity(0.06))
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 12)
    }
}
