// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "cove-browser",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "cove-browser",
            path: "Sources/cove-browser",
            resources: [.copy("start.html")]
        )
    ]
)
