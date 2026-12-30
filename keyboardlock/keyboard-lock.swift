// Locks the keyboard and the trackpad for cleaning, under a black window. Holding the trackpad
// or a mouse button down for a while unlocks. menubar/ starts it through launchd, which makes
// the Accessibility permission its own instead of the menu bar app's.
//
// The lock lasts as long as this process, so nothing can leave the Mac without a keyboard. It
// exits after a while, and when the screen locks or sleeps, as the password needs the keys.

import AppKit

let maximumSeconds = 120
let holdSeconds = 5.0

// Everything else is blocked: keys, media keys, scrolling, and the gestures of the trackpad. The
// pointer still moves on screen, but without its events the hot corners do nothing.
let allowedTypes: Set<CGEventType> = [.leftMouseDown, .leftMouseUp, .leftMouseDragged]

// NSEvent types that macOS sends to windows by itself, such as a pointer that enters one. They
// are no input, so they are no leak. 21 has no public name.
let windowMessages: Set<UInt32> = [8, 9, 13, 21]

func isAllowed(_ type: CGEventType) -> Bool {
    allowedTypes.contains(type) || windowMessages.contains(type.rawValue)
}

var taps: [CFMachPort] = []

/// Blocks at every stage on the way to the apps, as macOS makes some gestures only after the
/// first one.
func blockEvents() -> Bool {
    let places: [CGEventTapLocation] = [
        .cghidEventTap, .cgSessionEventTap, .cgAnnotatedSessionEventTap,
    ]
    for place in places {
        let tap = CGEvent.tapCreate(
            tap: place, place: .headInsertEventTap, options: .defaultTap,
            eventsOfInterest: CGEventMask.max,
            callback: { _, type, event, _ in
                // macOS turns a tap off when it was slow to answer once.
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    taps.forEach { CGEvent.tapEnable(tap: $0, enable: true) }
                    return nil
                }
                return isAllowed(type) ? Unmanaged.passUnretained(event) : nil
            }, userInfo: nil)
        guard let tap else {
            return false
        }
        taps.append(tap)
        let source = CFMachPortCreateRunLoopSource(nil, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    }
    return true
}

var leaks: [String: Int] = [:]
var onLeak: (() -> Void)?

func reportLeak(_ name: String) {
    leaks[name, default: 0] += 1
    onLeak?()
}

func describeLeaks() -> String {
    let counts = leaks.sorted { $0.value > $1.value }.map { "\($0.key) \($0.value)" }
    return "Leaked events: " + (counts.isEmpty ? "none" : counts.joined(separator: ", "))
}

func nameEvent(_ event: CGEvent, type: CGEventType) -> String {
    switch type {
    case .keyDown, .keyUp: return "key"
    case .flagsChanged: return "modifier key"
    case .scrollWheel: return "scroll"
    case .mouseMoved: return "pointer"
    case .rightMouseDown, .rightMouseUp: return "right click"
    default: break
    }
    switch NSEvent.EventType(rawValue: UInt(type.rawValue)) {
    case .systemDefined:
        let subtype = NSEvent(cgEvent: event)?.subtype.rawValue ?? -1
        return subtype == 8 ? "media key" : "system event \(subtype)"
    case .gesture, .magnify, .swipe, .rotate, .beginGesture, .endGesture, .smartMagnify:
        return "gesture (\(type.rawValue))"
    default:
        return "event \(type.rawValue)"
    }
}

/// Listens behind the taps that block, so what it hears has got through.
func watchLeaks() {
    let tap = CGEvent.tapCreate(
        tap: .cgAnnotatedSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
        eventsOfInterest: CGEventMask.max,
        callback: { _, type, event, _ in
            if type != .tapDisabledByTimeout && type != .tapDisabledByUserInput
                && !isAllowed(type)
            {
                reportLeak(nameEvent(event, type: type))
            }
            return Unmanaged.passUnretained(event)
        }, userInfo: nil)
    guard let tap else {
        NSLog("cannot watch for leaks: macOS refused the event tap")
        return
    }
    let source = CFMachPortCreateRunLoopSource(nil, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
}

/// Fills up while it is held.
final class HoldBar: NSView {
    private let fill = CALayer()

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer!.cornerRadius = 22
        layer!.masksToBounds = true
        layer!.backgroundColor = NSColor(white: 1, alpha: 0.12).cgColor
        fill.backgroundColor = NSColor(white: 1, alpha: 0.35).cgColor
        fill.anchorPoint = .zero
        layer!.addSublayer(fill)

        let label = NSTextField(labelWithString: "Hold to Unlock")
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 260),
            heightAnchor.constraint(equalToConstant: 44),
            label.centerXAnchor.constraint(equalTo: centerXAnchor),
            label.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("not used from a nib")
    }

    func start() {
        let growth = CABasicAnimation(keyPath: "bounds.size.width")
        growth.fromValue = 0
        growth.toValue = bounds.width
        growth.duration = holdSeconds
        fill.bounds.size.height = bounds.height
        fill.add(growth, forKey: "hold")
    }

    func cancel() {
        fill.removeAllAnimations()
    }
}

final class LockWindow: NSWindow {
    var onHold: (() -> Void)?
    let bar = HoldBar()
    private var hold: Timer?

    override var canBecomeKey: Bool { true }

    // A press anywhere counts, as a pointer is hard to aim while cleaning.
    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDown:
            bar.start()
            hold = Timer.scheduledTimer(withTimeInterval: holdSeconds, repeats: false) {
                [weak self] _ in self?.onHold?()
            }
        case .leftMouseUp:
            bar.cancel()
            hold?.invalidate()
        default:
            super.sendEvent(event)
        }
    }
}

final class KeyboardLock: NSObject, NSApplicationDelegate {
    private var windows: [NSWindow] = []
    private var countdowns: [NSTextField] = []
    private var leakLabels: [NSTextField] = []
    private var secondsLeft = maximumSeconds

    func applicationDidFinishLaunching(_ notification: Notification) {
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification] {
            workspace.addObserver(self, selector: #selector(unlock), name: name, object: nil)
        }
        workspace.addObserver(
            self, selector: #selector(changeSpace),
            name: NSWorkspace.activeSpaceDidChangeNotification, object: nil)
        workspace.addObserver(
            self, selector: #selector(switchApp),
            name: NSWorkspace.didActivateApplicationNotification, object: nil)
        DistributedNotificationCenter.default().addObserver(
            self, selector: #selector(lockScreen), name: .init("com.apple.screenIsLocked"), object: nil,
            suspensionBehavior: .deliverImmediately)

        // While a password field has secure input on, keys bypass the taps and end up here.
        NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp]) { _ in
            reportLeak("key to this window")
            return nil
        }
        windows = NSScreen.screens.map(makeWindow)
        // Deprecated, but activate() is refused to a program that launchd started.
        NSApp.activate(ignoringOtherApps: true)
        windows.forEach { $0.makeKeyAndOrderFront(nil) }
        onLeak = { [weak self] in self?.showLeaks() }
        showLeaks()
        watchLeaks()

        showCountdown()
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
    }

    /// Only the front app may set these. Process switching includes Mission Control.
    func applicationDidBecomeActive(_ notification: Notification) {
        NSApp.presentationOptions = [.hideDock, .hideMenuBar, .disableProcessSwitching]
    }

    @objc private func unlock() {
        NSLog("unlocked. %@", describeLeaks())
        exit(0)
    }

    @objc private func lockScreen() {
        reportLeak("screen lock")
        unlock()
    }

    @objc private func changeSpace() {
        reportLeak("Space change")
    }

    @objc private func switchApp(_ notification: Notification) {
        let key = NSWorkspace.applicationUserInfoKey
        let app = notification.userInfo![key] as! NSRunningApplication
        if app != .current {
            reportLeak("switch to \(app.localizedName ?? "another app")")
        }
    }

    private func showLeaks() {
        leakLabels.forEach { $0.stringValue = describeLeaks() }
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
        window.level = .screenSaver
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)
        window.onHold = { [weak self] in self?.unlock() }

        let title = NSTextField(labelWithString: "Keyboard and trackpad locked")
        title.font = .systemFont(ofSize: 40, weight: .semibold)
        let countdown = NSTextField(labelWithString: "")
        countdowns.append(countdown)

        let leakLabel = NSTextField(wrappingLabelWithString: "")
        leakLabel.alignment = .center
        leakLabel.preferredMaxLayoutWidth = screen.frame.width * 0.6
        leakLabels.append(leakLabel)
        for label in [countdown, leakLabel] {
            label.font = .monospacedDigitSystemFont(ofSize: 15, weight: .medium)
            label.textColor = .secondaryLabelColor
        }

        let column = NSStackView(views: [title, window.bar, countdown, leakLabel])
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
}

/// Accessibility is "System & App Protection Override" since macOS 27, a list that this program
/// has to be added to by hand. So this opens the list, and shows the file to drag into it.
func showPermission() {
    let settings = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility"
    NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.executableURL!])
    NSWorkspace.shared.open(URL(string: settings)!)
}

guard AXIsProcessTrusted() else {
    showPermission()
    exit(0)
}
guard blockEvents() else {
    NSLog("cannot block events: macOS refused the event tap")
    exit(1)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let keyboardLock = KeyboardLock()
app.delegate = keyboardLock
app.run()
