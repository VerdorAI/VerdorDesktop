import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

enum WindowCapture {
    struct CaptureOutcome {
        let base64Png: String?
        let mimeType: String?
        let omittedReason: String?
    }

    static func captureSingleWindow(
        windowID: CGWindowID,
        ownerPID: pid_t,
        maxBytes: Int,
        timeoutMs: Int
    ) -> CaptureOutcome {
        guard CGPreflightScreenCaptureAccess() else {
            return CaptureOutcome(
                base64Png: nil,
                mimeType: nil,
                omittedReason: "screen_recording_permission_missing"
            )
        }

        let budget = max(1, min(maxBytes, MAX_OBSERVE_IMAGE_BYTES))
        let waitDuration = DispatchTimeInterval.milliseconds(max(200, min(timeoutMs, MAX_OS_CALL_MS)))
        let semaphore = DispatchSemaphore(value: 0)

        final class Box: @unchecked Sendable {
            var outcome = CaptureOutcome(
                base64Png: nil,
                mimeType: nil,
                omittedReason: "capture_timeout"
            )
        }
        let box = Box()

        Task.detached(priority: .userInitiated) {
            defer { semaphore.signal() }
            do {
                let shareable = try await SCShareableContent.excludingDesktopWindows(
                    true,
                    onScreenWindowsOnly: false
                )
                guard let matched = shareable.windows.first(where: {
                    $0.windowID == windowID && $0.owningApplication?.processID == ownerPID
                }) else {
                    box.outcome = CaptureOutcome(
                        base64Png: nil,
                        mimeType: nil,
                        omittedReason: "capture_window_not_matched"
                    )
                    return
                }

                let filter = SCContentFilter(desktopIndependentWindow: matched)
                let config = SCStreamConfiguration()
                config.capturesAudio = false
                config.showsCursor = false
                let frameWidth = max(1, Int(matched.frame.width))
                let frameHeight = max(1, Int(matched.frame.height))
                config.width = frameWidth
                config.height = frameHeight

                let image = try await SCScreenshotManager.captureImage(
                    contentFilter: filter,
                    configuration: config
                )

                if let pngData = encodePNG(image: image) {
                    if pngData.count <= budget {
                        box.outcome = CaptureOutcome(
                            base64Png: pngData.base64EncodedString(),
                            mimeType: "image/png",
                            omittedReason: nil
                        )
                        return
                    }

                    // Retry once at half dimensions if initial PNG exceeded byte budget.
                    let halfConfig = SCStreamConfiguration()
                    halfConfig.capturesAudio = false
                    halfConfig.showsCursor = false
                    halfConfig.width = max(1, frameWidth / 2)
                    halfConfig.height = max(1, frameHeight / 2)

                    let smallerImage = try await SCScreenshotManager.captureImage(
                        contentFilter: filter,
                        configuration: halfConfig
                    )
                    if let smallerData = encodePNG(image: smallerImage), smallerData.count <= budget {
                        box.outcome = CaptureOutcome(
                            base64Png: smallerData.base64EncodedString(),
                            mimeType: "image/png",
                            omittedReason: nil
                        )
                        return
                    }

                    box.outcome = CaptureOutcome(
                        base64Png: nil,
                        mimeType: nil,
                        omittedReason: "image_exceeds_max_bytes"
                    )
                    return
                }

                box.outcome = CaptureOutcome(
                    base64Png: nil,
                    mimeType: nil,
                    omittedReason: "png_encode_failed"
                )
            } catch {
                box.outcome = CaptureOutcome(
                    base64Png: nil,
                    mimeType: nil,
                    omittedReason: "capture_failed"
                )
            }
        }

        let waitResult = semaphore.wait(timeout: .now() + waitDuration)
        if waitResult == .timedOut {
            return CaptureOutcome(
                base64Png: nil,
                mimeType: nil,
                omittedReason: "capture_timeout"
            )
        }
        return box.outcome
    }

    private static func encodePNG(image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(
            data,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            return nil
        }
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else {
            return nil
        }
        return data as Data
    }
}
