import Foundation
import Security
#if canImport(Darwin)
import Darwin
#endif

let HELPER_PROTOCOL_VERSION = 1
let HELPER_VERSION = "0.1.0"

let MAX_OBSERVE_NODES = 320
let MAX_OBSERVE_DEPTH = 18
let MAX_OBSERVE_TEXT_BYTES = 65536
let MAX_OBSERVE_IMAGE_BYTES = 1_048_576
let MAX_OS_CALL_MS = 5000

/// 标记由幽篁辅助程序自身合成的输入事件（ASCII "VERDORCU"），供点击监听精准排除 AI 合成事件。
let VERDOR_SYNTHETIC_EVENT_TAG: Int64 = 0x564552444F524355

// MARK: - Logging (Zero User Text / Screenshots)

func logStderr(_ message: String) {
    let line = "[verdor-computer-helper] \(message)\n"
    if let data = line.data(using: .utf8) {
        FileHandle.standardError.write(data)
    }
}

// MARK: - Monotonic Budget Helper

struct MonotonicDeadline {
    let startNs: UInt64
    let budgetNs: UInt64

    init(remainingMs: Int) {
        self.startNs = DispatchTime.now().uptimeNanoseconds
        let clampedMs = max(0, remainingMs)
        self.budgetNs = UInt64(clampedMs) * 1_000_000
    }

    var remainingMs: Int {
        let now = DispatchTime.now().uptimeNanoseconds
        let elapsed = now >= startNs ? now - startNs : 0
        if elapsed >= budgetNs {
            return 0
        }
        return Int((budgetNs - elapsed) / 1_000_000)
    }

    var isExpired: Bool {
        return remainingMs <= 0
    }

    var osTimeoutSeconds: Float {
        let ms = min(max(remainingMs, 1), MAX_OS_CALL_MS)
        return Float(ms) / 1000.0
    }
}

// MARK: - JSON Dynamic Value & Envelope Types

enum JSONValue: Codable {
    case string(String)
    case int(Int64)
    case double(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let i = try? container.decode(Int64.self) {
            self = .int(i)
        } else if let d = try? container.decode(Double.self) {
            self = .double(d)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let arr = try? container.decode([JSONValue].self) {
            self = .array(arr)
        } else if let obj = try? container.decode([String: JSONValue].self) {
            self = .object(obj)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .int(let i): try container.encode(i)
        case .double(let d): try container.encode(d)
        case .bool(let b): try container.encode(b)
        case .object(let o): try container.encode(o)
        case .array(let a): try container.encode(a)
        case .null: try container.encodeNil()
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
        switch self {
        case .int(let i): return Int(i)
        case .double(let d): return Int(d)
        default: return nil
        }
    }

    var doubleValue: Double? {
        switch self {
        case .double(let d): return d
        case .int(let i): return Double(i)
        default: return nil
        }
    }

    var objectValue: [String: JSONValue]? {
        if case .object(let o) = self { return o }
        return nil
    }
}

struct RPCRequest: Decodable {
    let id: String
    let method: String
    let remainingMs: Int
    let params: [String: JSONValue]?

    enum CodingKeys: String, CodingKey {
        case id
        case method
        case remainingMs = "remaining_ms"
        case params
    }
}

struct RPCErrorPayload: Encodable {
    let code: String
    let message: String
}

struct RPCResponse<T: Encodable>: Encodable {
    let id: String
    let ok: Bool
    let result: T?
    let error: RPCErrorPayload?
}

struct EmptyResult: Encodable {}

// MARK: - Protocol Payloads

struct BoundsDIP: Encodable, Equatable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct PointDIP: Encodable, Equatable {
    let x: Double
    let y: Double
}

struct CapabilitiesPayload: Encodable {
    let semanticRead: Bool
    let semanticWrite: Bool
    let singleWindowImage: Bool
    let overlayPositioning: Bool
    let independentStopReady: Bool
    let humanInputDetection: Bool
    let missingRequirements: [String]

    enum CodingKeys: String, CodingKey {
        case semanticRead = "semantic_read"
        case semanticWrite = "semantic_write"
        case singleWindowImage = "single_window_image"
        case overlayPositioning = "overlay_positioning"
        case independentStopReady = "independent_stop_ready"
        case humanInputDetection = "human_input_detection"
        case missingRequirements = "missing_requirements"
    }
}

struct HandshakeResult: Encodable {
    let protocolVersion: Int
    let platform: String
    let arch: String
    let sessionType: String
    let helperVersion: String
    let pid: Int32
    let signingSubject: String
    let capabilities: CapabilitiesPayload

    enum CodingKeys: String, CodingKey {
        case protocolVersion = "protocol_version"
        case platform
        case arch
        case sessionType = "session_type"
        case helperVersion = "helper_version"
        case pid
        case signingSubject = "signing_subject"
        case capabilities
    }
}

struct WindowDescriptor: Encodable {
    let fingerprint: String
    let alias: String
    let appId: String
    let appName: String
    let pid: Int32
    let launchId: String
    let windowId: String
    let windowTitle: String
    let disambiguator: String
    let boundsDip: BoundsDIP
    let focused: Bool
    let occluded: Bool

    enum CodingKeys: String, CodingKey {
        case fingerprint
        case alias
        case appId = "app_id"
        case appName = "app_name"
        case pid
        case launchId = "launch_id"
        case windowId = "window_id"
        case windowTitle = "window_title"
        case disambiguator
        case boundsDip = "bounds_dip"
        case focused
        case occluded
    }
}

struct ListWindowsResult: Encodable {
    let windows: [WindowDescriptor]
}

struct BindWindowResult: Encodable {
    let bound: Bool
    let targetAlias: String
    let boundsDip: BoundsDIP
    let appName: String
    let windowTitle: String

    enum CodingKeys: String, CodingKey {
        case bound
        case targetAlias = "target_alias"
        case boundsDip = "bounds_dip"
        case appName = "app_name"
        case windowTitle = "window_title"
    }
}

struct ObserveNode: Encodable {
    let ref: String
    let role: String
    let label: String
    let value: String?
    let actions: [String]
    let boundsDip: BoundsDIP?

    enum CodingKeys: String, CodingKey {
        case ref
        case role
        case label
        case value
        case actions
        case boundsDip = "bounds_dip"
    }
}

struct ObserveResult: Encodable {
    let snapshotId: String
    let targetAlive: Bool
    let frontmost: Bool
    let boundsDip: BoundsDIP
    let nodes: [ObserveNode]
    let truncated: Bool
    let truncatedReason: String?
    let imagePngBase64: String?
    let imageMimeType: String?
    let imageOmittedReason: String?

    enum CodingKeys: String, CodingKey {
        case snapshotId = "snapshot_id"
        case targetAlive = "target_alive"
        case frontmost
        case boundsDip = "bounds_dip"
        case nodes
        case truncated
        case truncatedReason = "truncated_reason"
        case imagePngBase64 = "image_png_base64"
        case imageMimeType = "image_mime_type"
        case imageOmittedReason = "image_omitted_reason"
    }
}

enum DeliveryState: String, Encodable {
    case notDispatched = "not_dispatched"
    case dispatched = "dispatched"
    case unknown = "unknown"
}

struct ActResult: Encodable {
    let ok: Bool
    let delivery: DeliveryState
    let errorCode: String?
    let errorMessage: String?
    let boundsDip: BoundsDIP?
    let actionPointDip: PointDIP?

    enum CodingKeys: String, CodingKey {
        case ok
        case delivery
        case errorCode = "error_code"
        case errorMessage = "error_message"
        case boundsDip = "bounds_dip"
        case actionPointDip = "action_point_dip"
    }
}

struct CancelResult: Encodable {
    let requestId: String
    let cancelled: Bool
    let delivery: DeliveryState

    enum CodingKeys: String, CodingKey {
        case requestId = "request_id"
        case cancelled
        case delivery
    }
}

struct PollWindowStateResult: Encodable {
    let alive: Bool
    let frontmost: Bool
    let boundsDip: BoundsDIP?
    let screenLocked: Bool
    let userIntervened: Bool
    let interventionReason: String
    let isMinimized: Bool
    let occluded: Bool
    let humanClickHintSeq: Int
    let humanClickPointDip: PointDIP?

    enum CodingKeys: String, CodingKey {
        case alive
        case frontmost
        case boundsDip = "bounds_dip"
        case screenLocked = "screen_locked"
        case userIntervened = "user_intervened"
        case interventionReason = "intervention_reason"
        case isMinimized = "is_minimized"
        case occluded
        case humanClickHintSeq = "human_click_hint_seq"
        case humanClickPointDip = "human_click_point_dip"
    }
}

struct ReleaseResult: Encodable {
    let released: Bool
}

struct ShutdownResult: Encodable {
    let shuttingDown: Bool

    enum CodingKeys: String, CodingKey {
        case shuttingDown = "shutting_down"
    }
}

// MARK: - Opaque Random Ref Generator

func generateOpaqueRef(prefix: String) -> String {
    var bytes = [UInt8](repeating: 0, count: 8)
    _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    let hex = bytes.map { String(format: "%02x", $0) }.joined()
    return "\(prefix)_\(hex)"
}

// MARK: - Request Deduplication & Pre-Dispatch Cancellation Store

final class RequestRegistry: @unchecked Sendable {
    enum EntryState {
        case cancelledPreDispatch(reason: String)
        case dispatched
        case unknown
    }

    private let lock = NSLock()
    private var entries: [String: EntryState] = [:]
    private var globallyAborted = false

    func abortAll() {
        lock.lock()
        globallyAborted = true
        lock.unlock()
    }

    func reset() {
        lock.lock()
        entries.removeAll()
        lock.unlock()
    }

    /// Cancels `requestId` immediately if it has not crossed the dispatch point.
    func cancel(requestId: String, reason: String) -> CancelResult {
        lock.lock()
        defer { lock.unlock() }
        if let existing = entries[requestId] {
            switch existing {
            case .dispatched:
                return CancelResult(requestId: requestId, cancelled: false, delivery: .dispatched)
            case .unknown:
                return CancelResult(requestId: requestId, cancelled: false, delivery: .unknown)
            case .cancelledPreDispatch:
                return CancelResult(requestId: requestId, cancelled: true, delivery: .notDispatched)
            }
        }
        entries[requestId] = .cancelledPreDispatch(reason: reason)
        return CancelResult(requestId: requestId, cancelled: true, delivery: .notDispatched)
    }

    /// Validates pre-dispatch state without consuming the request ID.
    func checkPreDispatch(requestId: String) -> (allowed: Bool, errorCode: String?, errorMessage: String?) {
        lock.lock()
        defer { lock.unlock() }
        if globallyAborted {
            return (false, "helper_aborted", "Helper session is shutting down")
        }
        if let existing = entries[requestId] {
            switch existing {
            case .cancelledPreDispatch:
                return (false, "cancelled", "Request was cancelled before dispatch")
            case .dispatched, .unknown:
                return (false, "duplicate_request", "Request ID was already consumed")
            }
        }
        return (true, nil, nil)
    }

    /// Atomically transitions `requestId` to `.dispatched` right before calling the OS API.
    func tryEnterDispatchPoint(requestId: String) -> (entered: Bool, errorCode: String?, errorMessage: String?) {
        lock.lock()
        defer { lock.unlock() }
        if globallyAborted {
            return (false, "helper_aborted", "Helper session aborted before dispatch")
        }
        if let existing = entries[requestId] {
            switch existing {
            case .cancelledPreDispatch:
                return (false, "cancelled", "Request cancelled immediately before dispatch")
            case .dispatched, .unknown:
                return (false, "duplicate_request", "Request ID already crossed dispatch point")
            }
        }
        entries[requestId] = .dispatched
        return (true, nil, nil)
    }

    func markOutcomeUnknown(requestId: String) {
        lock.lock()
        entries[requestId] = .unknown
        lock.unlock()
    }
}

// MARK: - Single-Occupant Graphical Session Lock (flock in 0700 dir)

final class GraphicalSessionLock: @unchecked Sendable {
    private let lock = NSLock()
    private var fd: Int32 = -1
    private var lockPath: String?

    enum LockError: Error {
        case busy
        case invalidPath(String)
        case ioFailed(Int32)

        var code: String {
            switch self {
            case .busy: return "lock_busy"
            case .invalidPath: return "invalid_lock_path"
            case .ioFailed: return "lock_io_failed"
            }
        }

        var message: String {
            switch self {
            case .busy: return "Another active Computer Use lease holds the graphical session lock"
            case .invalidPath(let msg): return msg
            case .ioFailed(let err): return "Failed to acquire graphical session lock (errno=\(err))"
            }
        }
    }

    static func defaultLockPath() -> String {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library", isDirectory: true)
            .appendingPathComponent("Caches", isDirectory: true)
            .appendingPathComponent("dev.verdor.computer-helper", isDirectory: true)
            .appendingPathComponent("uid-\(getuid())", isDirectory: true)
        return base.appendingPathComponent("session.lock").path
    }

    func acquire(requestedPath: String?) throws {
        lock.lock()
        defer { lock.unlock() }

        let targetPath = (requestedPath?.isEmpty == false) ? requestedPath! : Self.defaultLockPath()
        if fd >= 0 {
            if lockPath == targetPath {
                return
            }
            releaseLocked()
        }

        let url = URL(fileURLWithPath: targetPath)
        let dirURL = url.deletingLastPathComponent()
        let dirPath = dirURL.path

        // Ensure parent directory exists with strict 0700 permissions and is not a symlink
        var dirStat = stat()
        if lstat(dirPath, &dirStat) != 0 {
            try? FileManager.default.createDirectory(
                at: dirURL,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700]
            )
            _ = chmod(dirPath, 0o700)
            if lstat(dirPath, &dirStat) != 0 {
                throw LockError.ioFailed(errno)
            }
        } else {
            if (dirStat.st_mode & S_IFMT) == S_IFLNK {
                throw LockError.invalidPath("Lock parent directory must not be a symlink")
            }
            if (dirStat.st_mode & S_IFMT) != S_IFDIR {
                throw LockError.invalidPath("Lock parent path is not a directory")
            }
            // Enforce 0700 when owned by current user
            if dirStat.st_uid == getuid() && (dirStat.st_mode & 0o077) != 0 {
                _ = chmod(dirPath, 0o700)
            }
        }

        // Refuse symlinks on the lock file itself via O_NOFOLLOW
        let flags = O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC
        let opened = open(targetPath, flags, 0o600)
        if opened < 0 {
            let err = errno
            if err == ELOOP {
                throw LockError.invalidPath("Refusing symlink lock file")
            }
            throw LockError.ioFailed(err)
        }

        _ = fchmod(opened, 0o600)

        if flock(opened, LOCK_EX | LOCK_NB) != 0 {
            let err = errno
            close(opened)
            if err == EWOULDBLOCK || err == EAGAIN {
                throw LockError.busy
            }
            throw LockError.ioFailed(err)
        }

        self.fd = opened
        self.lockPath = targetPath
    }

    func release() {
        lock.lock()
        releaseLocked()
        lock.unlock()
    }

    private func releaseLocked() {
        if fd >= 0 {
            _ = flock(fd, LOCK_UN)
            close(fd)
            fd = -1
            lockPath = nil
        }
    }

    deinit {
        release()
    }
}

// MARK: - JSON Output Helper

enum JSONCodec {
    private static let outputLock = NSLock()
    private static let encoder: JSONEncoder = {
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys]
        return enc
    }()

    static func writeSuccess<T: Encodable>(id: String, result: T) {
        let env = RPCResponse(id: id, ok: true, result: result, error: nil)
        writeFrame(env)
    }

    static func writeError(id: String, code: String, message: String) {
        let env = RPCResponse<EmptyResult>(
            id: id,
            ok: false,
            result: nil,
            error: RPCErrorPayload(code: code, message: message)
        )
        writeFrame(env)
    }

    private static func writeFrame<T: Encodable>(_ value: T) {
        guard let data = try? encoder.encode(value) else { return }
        var line = data
        line.append(0x0A)
        outputLock.lock()
        FileHandle.standardOutput.write(line)
        outputLock.unlock()
    }
}
