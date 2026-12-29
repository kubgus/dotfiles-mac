// Locks the keyboard for cleaning. hidutil maps every key to nothing, and a window over every
// screen takes what still gets through, so a leaked key reaches no other app.
//
// A lock that outlives its window would leave the Mac without a keyboard, so it ends by
// itself: after a while, when the screen locks or sleeps, and when this app starts or quits.

import AppKit

final class KeyboardLock {
    private static let maximumSeconds = 120

    private var windows: [NSWindow] = []
    private var countdowns: [NSTextField] = []
    private var secondsLeft = 0
    private var timer: Timer?
    private var keyMonitor: Any?
    private var previousApp: NSRunningApplication?

    init() {
        Self.setKeys(areBlocked: false)
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification] {
            workspace.addObserver(self, selector: #selector(unlock), name: name, object: nil)
        }
        DistributedNotificationCenter.default().addObserver(
            self, selector: #selector(unlock), name: .init("com.apple.screenIsLocked"), object: nil,
            suspensionBehavior: .deliverImmediately)
    }

    func lock() {
        previousApp = NSWorkspace.shared.frontmostApplication
        Self.setKeys(areBlocked: true)
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp]) { _ in nil }
        windows = NSScreen.screens.map(makeWindow)
        NSApp.activate()
        windows.forEach { $0.makeKeyAndOrderFront(nil) }
        NSApp.presentationOptions = [
            .hideDock, .hideMenuBar, .disableProcessSwitching, .disableForceQuit,
            .disableSessionTermination, .disableHideApplication,
        ]

        secondsLeft = Self.maximumSeconds
        showCountdown()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.tick()
        }
    }

    @objc func unlock() {
        guard let running = timer else {
            return
        }
        Self.setKeys(areBlocked: false)
        running.invalidate()
        timer = nil
        NSEvent.removeMonitor(keyMonitor!)
        NSApp.presentationOptions = []
        windows.forEach { $0.orderOut(nil) }
        windows = []
        countdowns = []
        previousApp?.activate()
    }

    private func tick() {
        secondsLeft -= 1
        showCountdown()
        if secondsLeft == 0 {
            unlock()
        }
    }

    private func showCountdown() {
        let text = String(format: "Unlocks in %d:%02d", secondsLeft / 60, secondsLeft % 60)
        countdowns.forEach { $0.stringValue = text }
    }

    private func makeWindow(on screen: NSScreen) -> NSWindow {
        let window = LockWindow(
            contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.level = .screenSaver
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)

        let title = NSTextField(labelWithString: "Keyboard locked")
        title.font = .systemFont(ofSize: 40, weight: .semibold)
        let button = NSButton(title: "Unlock", target: self, action: #selector(unlock))
        button.controlSize = .large
        let countdown = NSTextField(labelWithString: "")
        countdown.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        countdown.textColor = .secondaryLabelColor
        countdowns.append(countdown)

        let column = NSStackView(views: [title, button, countdown])
        column.orientation = .vertical
        column.spacing = 24
        column.translatesAutoresizingMaskIntoConstraints = false
        let content = window.contentView!
        content.addSubview(column)
        NSLayoutConstraint.activate([
            column.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            column.centerYAnchor.constraint(equalTo: content.centerYAnchor),
        ])
        return window
    }

    /// Unblocking drops any other hidutil mapping too. There is none on this Mac.
    private static func setKeys(areBlocked: Bool) {
        // HID usages, as page << 32 | usage: the keyboard, media keys, and Apple's own keys.
        let ranges: [ClosedRange<UInt64>] = [
            0x7_0000_0004...0x7_0000_00E7, 0xC_0000_0001...0xC_0000_02FF,
            0xFF_0000_0001...0xFF_0000_0010, 0xFF01_0000_0001...0xFF01_0000_0030,
            0x1_0000_009B...0x1_0000_009B,
        ]
        let nothing: UInt64 = 0x7_0000_0000
        let keys = areBlocked ? ranges.flatMap { $0 } : []
        let mapping = keys.map {
            "{\"HIDKeyboardModifierMappingSrc\":\($0),\"HIDKeyboardModifierMappingDst\":\(nothing)}"
        }
        let hidutil = Process()
        hidutil.executableURL = URL(fileURLWithPath: "/usr/bin/hidutil")
        hidutil.arguments = [
            "property", "--set", "{\"UserKeyMapping\":[\(mapping.joined(separator: ","))]}",
        ]
        hidutil.standardOutput = FileHandle.nullDevice
        do {
            try hidutil.run()
        } catch {
            NSLog("cannot run hidutil: %@", error.localizedDescription)
            return
        }
        hidutil.waitUntilExit()
        if hidutil.terminationStatus != 0 {
            NSLog("hidutil failed with %d", hidutil.terminationStatus)
        }
    }
}

private final class LockWindow: NSWindow {
    override var canBecomeKey: Bool { true }
}
