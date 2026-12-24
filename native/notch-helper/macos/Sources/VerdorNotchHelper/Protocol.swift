import Foundation

// ==============================
// NDJSON-RPC 2.0 协议模型与线程安全输出器（design/0073）
// ==============================

enum HelperConst {
    static let version = "0.1.0"
    static let protocolVersion = 1
}

struct RpcRequestEnvelope: Decodable {
    let id: String
    let method: String
    let params: [String: AnyCodableValue]?

    enum CodingKeys: String, CodingKey {
        case id
        case method
        case params
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let strId = try? c.decode(String.self, forKey: .id) {
            id = strId
        } else if let intId = try? c.decode(Int.self, forKey: .id) {
            id = String(intId)
        } else {
            id = ""
        }
        method = try c.decode(String.self, forKey: .method)
        params = try c.decodeIfPresent([String: AnyCodableValue].self, forKey: .params)
    }
}

struct LiveActivityItemModel: Identifiable, Equatable {
    let id: String
    let kind: String // "session_running" | "approval_pending" | "background_task"
    let title: String
    let subtitle: String
    let sessionId: String?
    let approvalId: String?
}

struct ToastActionModel: Identifiable, Equatable {
    let id: String // "open" | "approve_once" | "deny"
    let label: String
    let style: String // "primary" | "danger" | "default"
}

struct ToastModel: Equatable {
    let toastId: String
    let notificationKey: String
    let level: String // "info" | "success" | "warning" | "error"
    let category: String
    let title: String
    let body: String
    let sessionId: String?
    let approvalId: String?
    let autoDismissMs: Int
    let actions: [ToastActionModel]
}

/// 渲染层动态下发的 9 项灵动岛语义色（均为 `#RRGGBB` 十六进制色），兼容未来任意插件主题。
struct NotchThemeColorsModel: Equatable {
    let primary: String?
    let primaryForeground: String?
    let amber: String?
    let destructive: String?
    let destructiveForeground: String?
    let done: String?
    let foreground: String?
    let mutedForeground: String?
    let surfaceTint: String?
}

struct HelperPreferencesModel: Equatable {
    var themePolarity: String = "dark"
    var colorPalette: String = "qinqi" // "qinqi"（琴漆朱批，默认） | "moon"（月下竹影）
    var themeColors: NotchThemeColorsModel? = nil
    var motionMode: String = "full"
    var showLiveActivity: Bool = true
    var avoidMenuBarSides: Bool = false
    var pauseInFullscreen: Bool = true
    var hideDuringScreenShare: Bool = true
    var soundEnabled: Bool = true
}

enum AnyCodableValue: Decodable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([AnyCodableValue])
    case object([String: AnyCodableValue])
    case null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() {
            self = .null
        } else if let b = try? c.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else if let s = try? c.decode(String.self) {
            self = .string(s)
        } else if let a = try? c.decode([AnyCodableValue].self) {
            self = .array(a)
        } else if let o = try? c.decode([String: AnyCodableValue].self) {
            self = .object(o)
        } else {
            self = .null
        }
    }

    var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }

    var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    var intValue: Int? {
        if case .number(let n) = self { return Int(n) }
        return nil
    }

    var arrayValue: [AnyCodableValue]? {
        if case .array(let a) = self { return a }
        return nil
    }

    var objectValue: [String: AnyCodableValue]? {
        if case .object(let o) = self { return o }
        return nil
    }
}

final class NdjsonWriter: @unchecked Sendable {
    private let lock = NSLock()

    func sendResponse(id: String, result: [String: Any]) {
        writeObject(["id": id, "result": result])
    }

    func sendError(id: String, code: String, message: String) {
        writeObject(["id": id, "error": ["code": code, "message": message]])
    }

    func sendEvent(event: String, params: [String: Any]) {
        writeObject(["event": event, "params": params])
    }

    private func writeObject(_ dict: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
              let line = String(data: data, encoding: .utf8) else {
            return
        }
        lock.lock()
        defer { lock.unlock() }
        if let bytes = (line + "\n").data(using: .utf8) {
            FileHandle.standardOutput.write(bytes)
        }
    }
}
