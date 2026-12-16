import Foundation
#if canImport(Darwin)
import Darwin
#endif

@main
struct VerdorComputerHelperMain {
    static func main() {
        let sessionLock = GraphicalSessionLock()
        let requestRegistry = RequestRegistry()
        let engine = AXWindowEngine(sessionLock: sessionLock, requestRegistry: requestRegistry)
        let workerQueue = DispatchQueue(label: "dev.verdor.computer-helper.serial")
        let decoder = JSONDecoder()

        signal(SIGPIPE, SIG_IGN)

        while let rawLine = readLine(strippingNewline: true) {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }

            guard let lineData = trimmed.data(using: .utf8),
                  let req = try? decoder.decode(RPCRequest.self, from: lineData) else {
                JSONCodec.writeError(id: "", code: "invalid_request", message: "Malformed NDJSON request frame")
                continue
            }

            let deadline = MonotonicDeadline(remainingMs: req.remainingMs)
            let params = req.params ?? [:]

            if req.method == "cancel" {
                let targetReqId = params["request_id"]?.stringValue ?? ""
                let reason = params["reason"]?.stringValue ?? "cancelled"
                if targetReqId.isEmpty {
                    JSONCodec.writeError(id: req.id, code: "invalid_params", message: "cancel requires request_id")
                    continue
                }
                let cancelRes = requestRegistry.cancel(requestId: targetReqId, reason: reason)
                JSONCodec.writeSuccess(id: req.id, result: cancelRes)
                continue
            }

            if req.method == "shutdown" {
                requestRegistry.abortAll()
                let done = DispatchSemaphore(value: 0)
                workerQueue.async {
                    engine.releaseAll()
                    done.signal()
                }
                _ = done.wait(timeout: .now() + .milliseconds(300))
                sessionLock.release()
                JSONCodec.writeSuccess(id: req.id, result: ShutdownResult(shuttingDown: true))
                fflush(stdout)
                exit(0)
            }

            workerQueue.async {
                switch req.method {
                case "handshake":
                    let sec = SessionSecurity.inspect()
                    let res = HandshakeResult(
                        protocolVersion: HELPER_PROTOCOL_VERSION,
                        platform: "darwin",
                        arch: SessionSecurity.currentArch(),
                        sessionType: sec.sessionType,
                        helperVersion: HELPER_VERSION,
                        pid: ProcessInfo.processInfo.processIdentifier,
                        signingSubject: sec.signingSubject,
                        capabilities: sec.capabilities
                    )
                    JSONCodec.writeSuccess(id: req.id, result: res)

                case "list_windows":
                    switch engine.listWindows(deadline: deadline) {
                    case .success(let res):
                        JSONCodec.writeSuccess(id: req.id, result: res)
                    case .failure(let err):
                        JSONCodec.writeError(id: req.id, code: err.code, message: err.message)
                    }

                case "bind_window":
                    let fp = params["fingerprint"]?.stringValue ?? ""
                    let leaseId = params["lease_id"]?.stringValue ?? ""
                    let lockPath = params["local_lock_path"]?.stringValue
                    guard !fp.isEmpty, !leaseId.isEmpty else {
                        JSONCodec.writeError(id: req.id, code: "invalid_params", message: "bind_window requires fingerprint and lease_id")
                        return
                    }
                    switch engine.bindWindow(fingerprint: fp, leaseId: leaseId, localLockPath: lockPath, deadline: deadline) {
                    case .success(let res):
                        JSONCodec.writeSuccess(id: req.id, result: res)
                    case .failure(let err):
                        JSONCodec.writeError(id: req.id, code: err.code, message: err.message)
                    }

                case "observe":
                    let leaseId = params["lease_id"]?.stringValue ?? ""
                    let includeImage = params["include_image"]?.boolValue ?? false
                    let maxImageBytes = params["max_image_bytes"]?.intValue ?? MAX_OBSERVE_IMAGE_BYTES
                    let boundsOnly = params["bounds_only"]?.boolValue ?? false
                    guard !leaseId.isEmpty else {
                        JSONCodec.writeError(id: req.id, code: "invalid_params", message: "observe requires lease_id")
                        return
                    }
                    switch engine.observe(leaseId: leaseId, includeImage: includeImage, maxImageBytes: maxImageBytes, boundsOnly: boundsOnly, deadline: deadline) {
                    case .success(let res):
                        JSONCodec.writeSuccess(id: req.id, result: res)
                    case .failure(let err):
                        JSONCodec.writeError(id: req.id, code: err.code, message: err.message)
                    }

                case "act":
                    let leaseId = params["lease_id"]?.stringValue ?? ""
                    let requestId = params["request_id"]?.stringValue ?? ""
                    let snapshotId = params["snapshot_id"]?.stringValue ?? ""
                    let ref = params["ref"]?.stringValue ?? ""
                    let action = params["action"]?.stringValue ?? ""
                    let value = params["value"]?.stringValue
                    let expectedValue = params["expected_value"]?.stringValue
                    let ratioX = params["ratio_x"]?.doubleValue
                    let ratioY = params["ratio_y"]?.doubleValue
                    let button = params["button"]?.stringValue
                    let clicks = params["clicks"]?.intValue
                    let key = params["key"]?.stringValue
                    let deltaX = params["delta_x"]?.intValue
                    let deltaY = params["delta_y"]?.intValue
                    let prepareOnly = params["prepare_only"]?.boolValue ?? false
                    let isSemanticAction = (action == "press" || action == "set_value")
                    guard !leaseId.isEmpty, !requestId.isEmpty, !snapshotId.isEmpty, !action.isEmpty,
                          (!isSemanticAction || !ref.isEmpty) else {
                        JSONCodec.writeError(id: req.id, code: "invalid_params", message: "act requires lease_id, request_id, snapshot_id, and valid action parameters")
                        return
                    }
                    let res = engine.act(
                        leaseId: leaseId,
                        requestId: requestId,
                        snapshotId: snapshotId,
                        ref: ref,
                        action: action,
                        value: value,
                        expectedValue: expectedValue,
                        ratioX: ratioX,
                        ratioY: ratioY,
                        button: button,
                        clicks: clicks,
                        key: key,
                        deltaX: deltaX,
                        deltaY: deltaY,
                        prepareOnly: prepareOnly,
                        deadline: deadline
                    )
                    JSONCodec.writeSuccess(id: req.id, result: res)

                case "poll_window_state":
                    let leaseId = params["lease_id"]?.stringValue ?? ""
                    guard !leaseId.isEmpty else {
                        JSONCodec.writeError(id: req.id, code: "invalid_params", message: "poll_window_state requires lease_id")
                        return
                    }
                    switch WindowMonitor.pollWindowState(engine: engine, leaseId: leaseId, deadline: deadline) {
                    case .success(let res):
                        JSONCodec.writeSuccess(id: req.id, result: res)
                    case .failure(let err):
                        JSONCodec.writeError(id: req.id, code: err.code, message: err.message)
                    }

                case "release":
                    let leaseId = params["lease_id"]?.stringValue ?? ""
                    let res = engine.release(leaseId: leaseId)
                    JSONCodec.writeSuccess(id: req.id, result: res)

                default:
                    JSONCodec.writeError(id: req.id, code: "method_not_found", message: "Unknown RPC method")
                }
            }
        }

        // EOF on stdin: immediate abort of unissued actions, lock release, clean exit 0
        requestRegistry.abortAll()
        let drained = DispatchSemaphore(value: 0)
        workerQueue.async {
            engine.releaseAll()
            drained.signal()
        }
        _ = drained.wait(timeout: .now() + .milliseconds(300))
        sessionLock.release()
        logStderr("stdin EOF received; released locks and exiting cleanly")
        exit(0)
    }
}
