// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "VerdorComputerHelper",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(
            name: "verdor-computer-helper",
            targets: ["VerdorComputerHelper"]
        )
    ],
    targets: [
        .executableTarget(
            name: "VerdorComputerHelper",
            path: "Sources/VerdorComputerHelper",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("ImageIO"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("Security"),
                .linkedFramework("UniformTypeIdentifiers")
            ]
        )
    ]
)
