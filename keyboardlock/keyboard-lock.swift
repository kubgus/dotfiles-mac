// Locks the keyboard and the trackpad for cleaning, under a dimmed window. Holding the trackpad
// pressed for 5 seconds unlocks. This is the one program with Accessibility, so it is short: it
// reads the type of an event and nothing else, stores nothing, and uses no network.
//
// menubar/ starts it through launchd, which makes the permission its own. The lock lasts as
// long as this process: at most 2 minutes, or until the screen locks.

import Carbon.HIToolbox
import SwiftUI

// Accessibility is "System & App Protection Override" since macOS 27, a list that this program
// has to be added to by hand. This opens it, and shows the file to drag into it.
guard AXIsProcessTrusted() else {
    let list = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility"
    NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.executableURL!])
    NSWorkspace.shared.open(URL(string: list)!)
    exit(0)
}

// The kernel ends this process then, even if it hangs.
let maximumSeconds: UInt32 = 120
alarm(maximumSeconds)
let deadline = Date().addingTimeInterval(Double(maximumSeconds))

// The press that unlocks, and 8, 9, 13 and 21, which windows get without any input.
let allowedTypes: Set<UInt32> = [
    CGEventType.leftMouseDown.rawValue, CGEventType.leftMouseUp.rawValue, 8, 9, 13, 21,
]
var taps: [CFMachPort] = []
var leaks: [UInt32: Int] = [:]

func addTap(
    at stage: CGEventTapLocation, _ place: CGEventTapPlacement, _ options: CGEventTapOptions,
    _ callback: CGEventTapCallBack
) {
    guard let tap = CGEvent.tapCreate(
        tap: stage, place: place, options: options, eventsOfInterest: .max, callback: callback,
        userInfo: nil)
    else {
        fatalError("macOS refused an event tap")
    }
    let source = CFMachPortCreateRunLoopSource(nil, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    taps.append(tap)
}

/// macOS turns a tap off when it was slow to answer once, and tells it so in place of an event.
func turnOnAgain(after type: CGEventType) -> Bool {
    guard type == .tapDisabledByTimeout || type == .tapDisabledByUserInput else {
        return false
    }
    taps.forEach { CGEvent.tapEnable(tap: $0, enable: true) }
    return true
}

// At every stage on the way to the apps, as macOS makes some gestures only after the first.
for stage in [CGEventTapLocation.cghidEventTap, .cgSessionEventTap, .cgAnnotatedSessionEventTap] {
    addTap(at: stage, .headInsertEventTap, .defaultTap) { _, type, event, _ in
        if turnOnAgain(after: type) {
            return nil
        }
        return allowedTypes.contains(type.rawValue) ? Unmanaged.passUnretained(event) : nil
    }
}

// Behind the blockers, so what it hears has got through.
addTap(at: .cgAnnotatedSessionEventTap, .tailAppendEventTap, .listenOnly) { _, type, event, _ in
    if !turnOnAgain(after: type) && !allowedTypes.contains(type.rawValue) {
        leaks[type.rawValue, default: 0] += 1
    }
    return Unmanaged.passUnretained(event)
}

// Below 1 the desktop shows through, to bystanders too. Near 0, clicks would pass through it.
let backgroundOpacity = 0.7

extension View {
    func addTextShadow() -> some View {
        shadow(color: .black, radius: 3, y: 1)
    }
}

struct LockView: View {
    @State private var isHeld = false

    var body: some View {
        VStack(spacing: 24) {
            Text("Keyboard and trackpad locked").font(.system(size: 40, weight: .semibold))
                .addTextShadow()
            Text("Hold to Unlock")
                .addTextShadow()
                .frame(width: 260, height: 44)
                .background(alignment: .leading) {
                    Color.white.opacity(0.35).frame(width: isHeld ? 260 : 0)
                }
                .background(.white.opacity(0.12))
                .clipShape(.capsule)
                .opacity(0.9)
                .animation(isHeld ? .linear(duration: 5) : nil, value: isHeld)
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                let left = Duration.seconds(max(0, deadline.timeIntervalSinceNow))
                let counts = leaks.map { "\($0.value) of type \($0.key)" }.joined(separator: ", ")
                VStack(spacing: 24) {
                    Text("Unlocks in \(left.formatted(.time(pattern: .minuteSecond)))")
                    Text("Leaked events: \(counts.isEmpty ? "none" : counts)")
                    // Another app may turn this on for a password field. Keys then skip every tap.
                    if IsSecureEventInputEnabled() {
                        Text("Secure input is on in another app, so keys may get through")
                    }
                }
            }
            .foregroundStyle(.secondary)
            .addTextShadow()
        }
        .font(.system(size: 15, weight: .medium).monospacedDigit())
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.black.opacity(backgroundOpacity))
        .environment(\.colorScheme, .dark)
        .onLongPressGesture(minimumDuration: 5) {
            exit(0)
        } onPressingChanged: {
            isHeld = $0
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let windows = NSScreen.screens.map { screen in
    let window = NSWindow(
        contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = NSHostingView(rootView: LockView())
    window.isOpaque = false
    window.backgroundColor = .clear
    window.level = .screenSaver
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    window.orderFrontRegardless()
    return window
}
// Deprecated, but activate() is refused to a program that launchd started. Only the front app
// may turn process switching off, which includes Mission Control.
app.activate(ignoringOtherApps: true)
app.presentationOptions = [.hideDock, .hideMenuBar, .disableProcessSwitching]

// A locked screen needs the keyboard for the password. The common modes include a held press.
let watchdog = Timer(timeInterval: 1, repeats: true) { _ in
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    if session?["CGSSessionScreenIsLocked"] != nil {
        exit(0)
    }
}
RunLoop.main.add(watchdog, forMode: .common)
app.run()
