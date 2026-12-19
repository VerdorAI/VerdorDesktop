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

/// 顶沿带左右平滑凹弧耳廓的连续曲率刘海形状（与物理黑域及无刘海顶沿无缝融接）。
struct NotchOutlineShape: Shape {
    var topEarRadius: CGFloat
    var bottomCornerRadius: CGFloat

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(topEarRadius, bottomCornerRadius) }
        set {
            topEarRadius = newValue.first
            bottomCornerRadius = newValue.second
        }
    }

    func path(in rect: CGRect) -> Path {
        let ear = min(topEarRadius, rect.width * 0.12, rect.height * 0.45)
        let br = min(bottomCornerRadius, (rect.width - ear * 2) * 0.45, rect.height * 0.85)
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        // 左上凹弧耳廓
        p.addQuadCurve(
            to: CGPoint(x: rect.minX + ear, y: rect.minY + ear),
            control: CGPoint(x: rect.minX + ear, y: rect.minY)
        )
        // 左侧竖边至左下圆角
        p.addLine(to: CGPoint(x: rect.minX + ear, y: rect.maxY - br))
        p.addQuadCurve(
            to: CGPoint(x: rect.minX + ear + br, y: rect.maxY),
            control: CGPoint(x: rect.minX + ear, y: rect.maxY)
        )
        // 底部平边至右下圆角
        p.addLine(to: CGPoint(x: rect.maxX - ear - br, y: rect.maxY))
        p.addQuadCurve(
            to: CGPoint(x: rect.maxX - ear, y: rect.maxY - br),
            control: CGPoint(x: rect.maxX - ear, y: rect.maxY)
        )
        // 右侧竖边至右上凹弧耳廓
        p.addLine(to: CGPoint(x: rect.maxX - ear, y: rect.minY + ear))
        p.addQuadCurve(
            to: CGPoint(x: rect.maxX, y: rect.minY),
            control: CGPoint(x: rect.maxX - ear, y: rect.minY)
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

    /// 计算当前状态下灵动岛内容主体（不含两侧 10pt 凹弧耳廓）的精确目标宽高。
    var targetBodySize: CGSize {
        let baseH = geometry.hasPhysicalNotch ? geometry.notchHeightPt : geometry.menuBarHeightPt
        let baseW = geometry.hasPhysicalNotch ? geometry.notchWidthPt : 220

        switch displayState {
        case .dormant:
            return CGSize(width: baseW, height: baseH)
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

    var activeAnimation: Animation? {
        switch prefs.motionMode {
        case "off":
            return nil
        case "reduced":
            return .easeOut(duration: 0.12)
        default:
            switch displayState {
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
}

struct NotchRootView: View {
    @ObservedObject var model: NotchViewModel
    private let earRadius: CGFloat = 9

    private let verdorGreen = Color(red: 74 / 255, green: 153 / 255, blue: 118 / 255)
    private let verdorAmber = Color(red: 212 / 255, green: 155 / 255, blue: 62 / 255)
    private let verdorRed = Color(red: 212 / 255, green: 98 / 255, blue: 98 / 255)

    var body: some View {
        let size = model.targetBodySize
        let totalW = size.width + earRadius * 2
        let bottomR: CGFloat = model.displayState == .liveCompact ? 14 : 22

        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                NotchOutlineShape(topEarRadius: earRadius, bottomCornerRadius: bottomR)
                    .fill(Color.black)
                    .overlay(
                        NotchOutlineShape(topEarRadius: earRadius, bottomCornerRadius: bottomR)
                            .stroke(Color.white.opacity(model.displayState == .liveCompact ? 0.04 : 0.10), lineWidth: 0.8)
                    )
                    .shadow(
                        color: Color.black.opacity(model.displayState == .liveCompact ? 0.22 : 0.48),
                        radius: model.displayState == .liveCompact ? 8 : 20,
                        y: 6
                    )

                contentLayer(bodyWidth: size.width)
                    .frame(width: size.width, height: size.height, alignment: .top)
            }
            .frame(width: totalW, height: size.height, alignment: .top)
            .contentShape(Rectangle())
            .onHover { hovering in
                model.onHoverChange?(hovering)
            }
            .onTapGesture {
                if model.displayState == .liveCompact {
                    model.onCompactTap?()
                }
            }
            .animation(model.activeAnimation, value: model.displayState)
            .animation(model.activeAnimation, value: model.prefs.avoidMenuBarSides)
            .animation(model.activeAnimation, value: model.activeToast?.toastId)
            .animation(model.activeAnimation, value: model.liveItems.count)

            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.clear)
    }

    @ViewBuilder
    private func contentLayer(bodyWidth: CGFloat) -> some View {
        switch model.displayState {
        case .dormant:
            EmptyView()
        case .liveCompact:
            compactView(bodyWidth: bodyWidth)
        case .toastPeek:
            toastView
        case .liveExpanded:
            expandedView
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
