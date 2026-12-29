// Two ways to stay awake, one at a time. ScreenAssertion holds the screen and the Mac awake
// while the lid is open. Nosleep covers a shut lid: bin/nosleep, which takes root, so sudo
// asks for a fingerprint. One that was started in a terminal is shown and stopped the same.

import Foundation
import IOKit.pwr_mgt

enum AwakeMode: Int, CaseIterable {
    case off, awake, lidShut

    var title: String {
        switch self {
        case .off: "Off"
        case .awake: "Awake"
        case .lidShut: "Lid Shut"
        }
    }
}

final class AwakeControl {
    // nosleep looks for a stop request every second, and plays a sound before it exits.
    private static let stopPatience = 10.0

    private let screen = ScreenAssertion()
    private let nosleep = Nosleep()
    // What the slider asked for, until it is so.
    private var wanted: AwakeMode?
    private var stopRequestedAt: Date?

    var mode: AwakeMode {
        if nosleep.isRunning {
            return .lidShut
        }
        return screen.isHeld ? .awake : .off
    }

    var shownMode: AwakeMode { wanted ?? mode }

    func set(_ target: AwakeMode) {
        wanted = target
        stopRequestedAt = nil
        screen.set(isHeld: target == .awake)
        if target == .lidShut {
            nosleep.start()
        }
        refresh()
    }

    func refresh() {
        switch wanted {
        case .lidShut:
            // Without either, the fingerprint was refused.
            if nosleep.isRunning || !nosleep.isStarting {
                wanted = nil
            }
        case .off, .awake:
            stopNosleep()
        case nil:
            // nosleep was started in a terminal.
            if nosleep.isRunning {
                screen.set(isHeld: false)
            }
        }
    }

    func stopOwnNosleep() {
        if nosleep.isOwn {
            nosleep.requestStop()
        }
    }

    private func stopNosleep() {
        guard nosleep.isRunning else {
            // A fingerprint given after all would still start it.
            if !nosleep.isStarting {
                wanted = nil
            }
            return
        }
        let since = stopRequestedAt ?? Date()
        stopRequestedAt = since
        guard Date().timeIntervalSince(since) < Self.stopPatience else {
            NSLog("nosleep did not stop in %.0f seconds", Self.stopPatience)
            wanted = nil
            return
        }
        // Repeated, because a nosleep that is only starting removes the request.
        nosleep.requestStop()
    }
}

private final class ScreenAssertion {
    private var assertion: IOPMAssertionID?

    var isHeld: Bool { assertion != nil }

    func set(isHeld: Bool) {
        guard isHeld != self.isHeld else {
            return
        }
        if let held = assertion {
            IOPMAssertionRelease(held)
            assertion = nil
            return
        }
        var id: IOPMAssertionID = 0
        let result = IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn), "Keep Awake in the menu bar" as CFString, &id)
        guard result == kIOReturnSuccess else {
            NSLog("cannot keep awake: IOKit error %d", result)
            return
        }
        assertion = id
    }
}

private final class Nosleep {
    private static let home = FileManager.default.homeDirectoryForCurrentUser.path
    private static let lockFile = "/var/run/nosleep.lock"
    private static let stopFile = "\(home)/.local/state/nosleep/stop"

    private var process: Process?

    /// Whether any nosleep runs, here or in a terminal. Reads its lock without taking it, as
    /// a nosleep that starts at that moment would fail.
    var isRunning: Bool {
        let file = open(Self.lockFile, O_RDONLY)
        guard file >= 0 else {
            return false
        }
        defer { close(file) }
        var lock = flock()
        lock.l_type = Int16(F_WRLCK)
        lock.l_whence = Int16(SEEK_SET)
        return fcntl(file, F_GETLK, &lock) == 0 && lock.l_type != Int16(F_UNLCK)
    }

    /// Whether the one started here is still alive.
    var isOwn: Bool { process?.isRunning ?? false }

    /// Whether sudo still waits for the fingerprint.
    var isStarting: Bool { isOwn && !isRunning }

    /// Without a terminal, sudo cannot fall back to a password, and exits instead.
    func start() {
        guard !isRunning && !isOwn else {
            return
        }
        let nosleep = Process()
        nosleep.executableURL = URL(fileURLWithPath: "\(Self.home)/Bin/nosleep")
        nosleep.standardInput = FileHandle.nullDevice
        nosleep.standardOutput = FileHandle.nullDevice
        do {
            try nosleep.run()
            process = nosleep
        } catch {
            NSLog("cannot start nosleep: %@", error.localizedDescription)
        }
    }

    func requestStop() {
        if !FileManager.default.createFile(atPath: Self.stopFile, contents: nil) {
            NSLog("cannot write %@", Self.stopFile)
        }
    }
}
