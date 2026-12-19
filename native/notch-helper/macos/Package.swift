// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "VerdorNotchHelper",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(
            name: "verdor-notch-helper",
            targets: ["VerdorNotchHelper"]
        )
    ],
    targets: [
        .executableTarget(
            name: "VerdorNotchHelper",
            path: "Sources/VerdorNotchHelper",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("QuartzCore")
            ]
        )
    ]
)
