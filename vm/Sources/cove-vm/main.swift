// cove-vm — Cove's Virtualization.framework host (v0.2 "Chassis").
//
// Boots an Alpine ARM64 Linux VM (direct kernel boot, initramfs-only, no
// root disk) with the data root shared in via virtiofs (tag "cove").
// Prints boot timings and exits when the guest writes vm-done.json, or
// stays up with --keep.
//
// usage: cove-vm [--share DIR] [--assets DIR] [--keep] [--timeout SECS]

import Foundation
import Virtualization

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write(Data("cove-vm: \(msg)\n".utf8))
    exit(1)
}

var shareURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Cove")
var assetsDir = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("vm-assets")
var keep = false
var timeout: TimeInterval = 120

var i = 1
let args = CommandLine.arguments
while i < args.count {
    switch args[i] {
    case "--share": i += 1; shareURL = URL(fileURLWithPath: args[i])
    case "--assets": i += 1; assetsDir = URL(fileURLWithPath: args[i])
    case "--keep": keep = true
    case "--timeout": i += 1; guard let t = TimeInterval(args[i]) else { fail("bad --timeout") }; timeout = t
    default: fail("unknown arg \(args[i])")
    }
    i += 1
}

let kernelURL = assetsDir.appendingPathComponent("Image")
let initramfsURL = assetsDir.appendingPathComponent("initramfs.cpio.gz")
guard FileManager.default.fileExists(atPath: kernelURL.path) else {
    fail("missing \(kernelURL.path) — run scripts/fetch-vm-assets.sh")
}
guard FileManager.default.fileExists(atPath: initramfsURL.path) else {
    fail("missing \(initramfsURL.path) — run scripts/fetch-vm-assets.sh")
}

// bisect env matrix: RAMDISK=0 CMDLINE=0 DISK=1 MID=1 MEMMB=2048 CPUS=4 MINIMAL=1
let env = ProcessInfo.processInfo.environment
let useRamdisk = env["RAMDISK"] != "0"
let useCmdline = env["CMDLINE"] != "0"
let addDisk = env["DISK"] == "1"
let setMid = env["MID"] == "1"
let memMB = Int(env["MEMMB"] ?? "") ?? 1536
let cpus = Int(env["CPUS"] ?? "") ?? 2

let config = VZVirtualMachineConfiguration()
config.cpuCount = cpus
config.memorySize = UInt64(memMB) * 1024 * 1024
let platform = VZGenericPlatformConfiguration()
if setMid {
    platform.machineIdentifier = VZGenericMachineIdentifier()
}
config.platform = platform
config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]

// bisect helper: COVE_VM_MINIMAL=1 strips console + fs devices
let minimal = ProcessInfo.processInfo.environment["COVE_VM_MINIMAL"] == "1"

// console → vm-assets/console.log (guest kernel + init output)
let consoleDevice = VZVirtioConsoleDeviceConfiguration()
let logURL = assetsDir.appendingPathComponent("console.log")
FileManager.default.createFile(atPath: logURL.path, contents: nil)
let consolePort = VZVirtioConsolePortConfiguration()
consolePort.isConsole = true
if let fh = FileHandle(forWritingAtPath: logURL.path) {
    consolePort.attachment = VZFileHandleSerialPortAttachment(fileHandleForReading: nil, fileHandleForWriting: fh)
}
consoleDevice.ports[0] = consolePort
config.consoleDevices = minimal ? [] : [consoleDevice]

// virtiofs: the data root, shared into the guest (tag "cove")
let fsDevice = VZVirtioFileSystemDeviceConfiguration(tag: "cove")
fsDevice.share = VZSingleDirectoryShare(directory: VZSharedDirectory(url: shareURL, readOnly: false))
config.directorySharingDevices = minimal ? [] : [fsDevice]

if addDisk {
    let diskURL = assetsDir.appendingPathComponent("blank-disk.img")
    if !FileManager.default.fileExists(atPath: diskURL.path) {
        FileManager.default.createFile(atPath: diskURL.path, contents: Data(count: 64 * 1024 * 1024))
    }
    if let att = try? VZDiskImageStorageDeviceAttachment(
        url: diskURL, readOnly: false,
        cachingMode: .cached, synchronizationMode: .none) {
        config.storageDevices = [VZVirtioBlockDeviceConfiguration(attachment: att)]
    }
}

let bootloader = VZLinuxBootLoader(kernelURL: kernelURL)
if useRamdisk {
    bootloader.initialRamdiskURL = initramfsURL
}
bootloader.commandLine = (useCmdline ? "console=hvc0" : "") + (keep ? " keep=1" : "")
config.bootLoader = bootloader

do {
    try config.validate()
} catch {
    fail("invalid configuration: \(error)")
}

let vm = VZVirtualMachine(configuration: config)
let t0 = Date()
let ms = { Int(Date().timeIntervalSince(t0) * 1000) }

// VZ completion handlers dispatch to the main queue — the main thread must
// pump the run loop or nothing ever fires. All logic runs in this loop.
let readyMarker = shareURL.appendingPathComponent(".cove/vm-ready.json")
let doneMarker = shareURL.appendingPathComponent(".cove/vm-done.json")
let failedMarker = shareURL.appendingPathComponent(".cove/vm-failed.txt")
try? FileManager.default.removeItem(at: readyMarker)
try? FileManager.default.removeItem(at: doneMarker)
try? FileManager.default.removeItem(at: failedMarker)

var startDone = false
var startFailed: Error?
vm.start(completionHandler: { result in
    startDone = true
    if case .failure(let e) = result { startFailed = e }
})

let deadline = Date().addingTimeInterval(timeout + 30)
var reportedReady = false
var finished = false

while !finished {
    RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05))

    if startDone, let e = startFailed {
        fail("vm.start failed: \(e)")
    }
    if !startDone {
        if Date() > deadline { fail("vm.start timed out") }
        continue
    }
    if !reportedReady, startDone, startFailed == nil {
        print("cove-vm: state=running after \(ms()) ms")
        reportedReady = true
    }
    if FileManager.default.fileExists(atPath: failedMarker.path) {
        print("cove-vm: guest FAILED (see \(logURL.path))")
        break
    }
    if FileManager.default.fileExists(atPath: readyMarker.path) && !reportedReady {
        // ready marker may appear before we printed "running"; keep timing
        print("cove-vm: guest-ready after \(ms()) ms (boot gate)")
    }
    if !keep && FileManager.default.fileExists(atPath: doneMarker.path) {
        print("cove-vm: guest-done after \(ms()) ms")
        finished = true
    }
    if Date() > deadline {
        print(keep ? "cove-vm: timeout reached (keep mode)" : "cove-vm: timeout waiting for guest-done")
        finished = true
    }
}

var stopDone = false
vm.stop(completionHandler: { _ in stopDone = true })
var stopWait = 0
while !stopDone && stopWait < 100 {
    RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05))
    stopWait += 1
}
print("cove-vm: stopped (console: \(logURL.path))")
