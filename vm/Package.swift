// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "cove-vm",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "cove-vm", path: "Sources/cove-vm")
    ]
)
