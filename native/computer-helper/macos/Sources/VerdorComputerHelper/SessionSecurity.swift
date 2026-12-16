import ApplicationServices
import CoreGraphics
import Foundation
import Security

struct SessionSecuritySnapshot {
    let onConsole: Bool
    let screenLocked: Bool
    let axTrusted: Bool
    let screenCaptureGranted: Bool
    let sessionType: String
    let signingSubject: String
    let capabilities: CapabilitiesPayload
}

enum SessionSecurity {
    static func inspect() -> SessionSecuritySnapshot {
        var onConsole = false
        var screenLocked = false

        if let sessionDict = CGSessionCopyCurrentDictionary() as? [String: Any] {
            if let consoleVal = sessionDict[kCGSessionOnConsoleKey as String] as? Bool {
                onConsole = consoleVal
            } else if let consoleNum = sessionDict[kCGSessionOnConsoleKey as String] as? NSNumber {
                onConsole = consoleNum.boolValue
            }
            if let lockVal = sessionDict["CGSSessionScreenIsLocked"] as? Bool {
                screenLocked = lockVal
            } else if let lockNum = sessionDict["CGSSessionScreenIsLocked"] as? NSNumber {
                screenLocked = lockNum.boolValue
            }
        }

        // Non-prompting Accessibility check (options MUST be nil).
        let axTrusted = AXIsProcessTrustedWithOptions(nil)

        // Non-prompting Screen Recording check.
        let screenCaptureGranted = CGPreflightScreenCaptureAccess()

        let sessionType = onConsole ? "aqua" : "headless"
        let signingSubject = currentSigningSubject()

        var missing: [String] = []
        if !onConsole {
            missing.append("console_graphical_session")
        }
        if screenLocked {
            missing.append("screen_locked")
        }
        if !axTrusted {
            missing.append("accessibility_permission")
        }
        if !screenCaptureGranted {
            missing.append("screen_recording_permission")
        }

        let semanticReady = onConsole && !screenLocked && axTrusted
        let imageReady = onConsole && !screenLocked && screenCaptureGranted

        let caps = CapabilitiesPayload(
            semanticRead: semanticReady,
            semanticWrite: semanticReady,
            singleWindowImage: imageReady,
            overlayPositioning: onConsole,
            independentStopReady: true,
            humanInputDetection: semanticReady,
            missingRequirements: missing
        )

        return SessionSecuritySnapshot(
            onConsole: onConsole,
            screenLocked: screenLocked,
            axTrusted: axTrusted,
            screenCaptureGranted: screenCaptureGranted,
            sessionType: sessionType,
            signingSubject: signingSubject,
            capabilities: caps
        )
    }

    static func currentSigningSubject() -> String {
        var selfCode: SecCode?
        let copyStatus = SecCodeCopySelf(SecCSFlags(), &selfCode)
        guard copyStatus == errSecSuccess, let code = selfCode else {
            return "unsigned"
        }

        var staticCode: SecStaticCode?
        let staticStatus = SecCodeCopyStaticCode(code, SecCSFlags(), &staticCode)
        guard staticStatus == errSecSuccess, let sCode = staticCode else {
            return "unsigned"
        }

        var infoCF: CFDictionary?
        let infoStatus = SecCodeCopySigningInformation(
            sCode,
            SecCSFlags(rawValue: kSecCSSigningInformation),
            &infoCF
        )
        if infoStatus == errSecCSUnsigned {
            return "unsigned"
        }
        guard infoStatus == errSecSuccess, let info = infoCF as? [String: Any] else {
            return "unsigned"
        }

        let flagsRaw = (info[kSecCodeInfoFlags as String] as? NSNumber)?.uint32Value ?? 0
        // kSecCodeSignatureAdhoc = 0x0002
        if (flagsRaw & SecCodeSignatureFlags.adhoc.rawValue) != 0 {
            return "ad-hoc"
        }

        if let identifier = info[kSecCodeInfoIdentifier as String] as? String, !identifier.isEmpty {
            if let team = info[kSecCodeInfoTeamIdentifier as String] as? String, !team.isEmpty {
                return "\(team):\(identifier)"
            }
            return identifier
        }

        return "unsigned"
    }

    static func currentArch() -> String {
        #if arch(arm64)
        return "arm64"
        #elseif arch(x86_64)
        return "x64"
        #else
        return "unknown"
        #endif
    }
}
