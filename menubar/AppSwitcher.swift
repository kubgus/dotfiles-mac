// cmd+tab for the apps that have a window on the current Space. Minimized windows, hidden apps
// and other Spaces do not count. While cmd is held, shift goes back and esc cancels.
//
// The window list is ordered front to back, which stands in for "most recently used".

import AppKit
import Carbon.HIToolbox

// Private: turns one of the system's own shortcuts off or on, until logout.
@_silgen_name("CGSSetSymbolicHotKeyEnabled")
private func CGSSetSymbolicHotKeyEnabled(_ key: Int32, _ isEnabled: Bool) -> Int32

// Private: the Spaces of a window, and the Spaces of every display.
@_silgen_name("CGSMainConnectionID")
private func CGSMainConnectionID() -> Int32
@_silgen_name("CGSCopySpacesForWindows")
private func CGSCopySpacesForWindows(_ connection: Int32, _ mask: Int32, _ windows: CFArray)
    -> CFArray
@_silgen_name("CGSCopyManagedDisplaySpaces")
private func CGSCopyManagedDisplaySpaces(_ connection: Int32) -> CFArray

private let allSpacesMask: Int32 = 7

// The system's cmd+tab and cmd+shift+tab.
private let systemSwitcherKeys: [Int32] = [1, 2]

private enum Shortcut: UInt32 {
    case next, previous, cancel
}

final class AppSwitcher {
    // A quick tap switches without a flash of the panel.
    private static let panelDelay = 0.1
    // Smaller windows are helpers that nobody sees.
    private static let minimumSide = 50.0

    private let panel = SwitcherPanel()
    private var apps: [NSRunningApplication] = []
    private var selected = 0
    private var openedAt = Date.distantPast
    private var isShiftDown = false
    // Set when shift alone has gone back, so that cmd+shift+tab does not go back twice.
    private var hasShiftStepped = false
    private var releaseTimer: Timer?
    private var cancelKey: EventHotKeyRef?

    func start() {
        var pressed = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let me = Unmanaged.passUnretained(self).toOpaque()
        InstallEventHandler(GetApplicationEventTarget(), { _, event, me in
            var id = EventHotKeyID()
            GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            let switcher = Unmanaged<AppSwitcher>.fromOpaque(me!).takeUnretainedValue()
            switcher.handle(Shortcut(rawValue: id.id)!)
            return noErr
        }, 1, &pressed, me, nil)

        setSystemSwitcher(isEnabled: false)
        _ = register(.next, key: kVK_Tab, modifiers: cmdKey)
        _ = register(.previous, key: kVK_Tab, modifiers: cmdKey | shiftKey)
    }

    func stop() {
        setSystemSwitcher(isEnabled: true)
    }

    private func setSystemSwitcher(isEnabled: Bool) {
        for key in systemSwitcherKeys {
            _ = CGSSetSymbolicHotKeyEnabled(key, isEnabled)
        }
    }

    private func register(_ shortcut: Shortcut, key: Int, modifiers: Int) -> EventHotKeyRef? {
        var reference: EventHotKeyRef?
        let id = EventHotKeyID(signature: 0x6D65_6E75, id: shortcut.rawValue)
        let result = RegisterEventHotKey(
            UInt32(key), UInt32(modifiers), id, GetApplicationEventTarget(), 0, &reference)
        if result != noErr {
            NSLog("cannot register the shortcut %d: error %d", shortcut.rawValue, result)
        }
        return reference
    }

    private func handle(_ shortcut: Shortcut) {
        switch shortcut {
        case .next: step(by: 1)
        case .previous: stepBack()
        case .cancel: close()
        }
    }

    private func stepBack() {
        isShiftDown = true
        if releaseTimer != nil && hasShiftStepped {
            hasShiftStepped = false
            return
        }
        step(by: -1)
    }

    private func step(by offset: Int) {
        if releaseTimer == nil {
            open(steppingBy: offset)
        }
        guard !apps.isEmpty else {
            return
        }
        selected = (selected + offset + apps.count) % apps.count
        panel.select(selected)
    }

    private func open(steppingBy offset: Int) {
        apps = Self.listApps()
        guard !apps.isEmpty else {
            return
        }
        // A front app without a window here is not in the list, so the first step forward has to
        // land on the first app, not on the second.
        let isFrontListed = apps[0] == NSWorkspace.shared.frontmostApplication
        selected = isFrontListed || offset < 0 ? 0 : -1
        openedAt = Date()
        isShiftDown = NSEvent.modifierFlags.contains(.shift)
        hasShiftStepped = false
        panel.fill(with: apps)
        cancelKey = register(.cancel, key: kVK_Escape, modifiers: cmdKey)

        // Polled, because watching modifier keys in other apps takes a permission.
        let timer = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in self?.poll() }
        RunLoop.main.add(timer, forMode: .common)
        releaseTimer = timer
    }

    private func poll() {
        guard NSEvent.modifierFlags.contains(.command) else {
            let app = apps[selected]
            close()
            app.activate()
            return
        }
        let wasShiftDown = isShiftDown
        isShiftDown = NSEvent.modifierFlags.contains(.shift)
        if isShiftDown && !wasShiftDown {
            step(by: -1)
            hasShiftStepped = true
        }
        if !panel.isVisible, Date().timeIntervalSince(openedAt) > Self.panelDelay {
            panel.show()
        }
    }

    private func close() {
        releaseTimer?.invalidate()
        releaseTimer = nil
        if let key = cancelKey {
            UnregisterEventHotKey(key)
            cancelKey = nil
        }
        panel.orderOut(nil)
    }

    static func listApps() -> [NSRunningApplication] {
        let windows = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[CFString: Any]]
        let spaces = listCurrentSpaces()
        var apps: [NSRunningApplication] = []
        for window in windows where isUserWindow(window) && isWindow(window, on: spaces) {
            let pid = window[kCGWindowOwnerPID] as! pid_t
            guard let app = NSRunningApplication(processIdentifier: pid),
                app.activationPolicy == .regular, !apps.contains(app)
            else {
                continue
            }
            apps.append(app)
        }
        return apps
    }

    /// One per display.
    private static func listCurrentSpaces() -> Set<Int> {
        let displays = CGSCopyManagedDisplaySpaces(CGSMainConnectionID()) as! [[String: Any]]
        return Set(displays.map { ($0["Current Space"] as! [String: Any])["id64"] as! Int })
    }

    /// During a swipe between Spaces, the windows of all of them count as on screen.
    private static func isWindow(_ window: [CFString: Any], on spaces: Set<Int>) -> Bool {
        let number = [window[kCGWindowNumber] as! Int] as CFArray
        let own = CGSCopySpacesForWindows(CGSMainConnectionID(), allSpacesMask, number) as! [Int]
        return !spaces.isDisjoint(with: own)
    }

    private static func isUserWindow(_ window: [CFString: Any]) -> Bool {
        let bounds = CGRect(
            dictionaryRepresentation: window[kCGWindowBounds] as! CFDictionary)!
        return window[kCGWindowLayer] as! Int == 0
            && window[kCGWindowAlpha] as! Double > 0
            && bounds.width >= minimumSide && bounds.height >= minimumSide
    }
}

final class SwitcherPanel: NSPanel {
    private static let largestTile = 120.0
    private static let padding = 16.0

    private let row = NSStackView()
    private var tiles: [NSView] = []

    init() {
        super.init(
            contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
            defer: false)
        level = .popUpMenu
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        isOpaque = false
        backgroundColor = .clear
        ignoresMouseEvents = true

        let background = NSVisualEffectView()
        background.material = .hudWindow
        background.state = .active
        background.wantsLayer = true
        background.layer!.cornerRadius = 24
        contentView = background

        row.spacing = 0
        row.translatesAutoresizingMaskIntoConstraints = false
        background.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: background.topAnchor, constant: Self.padding),
            row.leadingAnchor.constraint(equalTo: background.leadingAnchor, constant: Self.padding),
        ])
    }

    func fill(with apps: [NSRunningApplication]) {
        let screen = NSScreen.main!.visibleFrame
        let side = min(
            Self.largestTile, (screen.width * 0.9 - 2 * Self.padding) / Double(apps.count))
        tiles.forEach { $0.removeFromSuperview() }
        tiles = apps.map { Self.makeTile(for: $0, side: side) }
        tiles.forEach(row.addArrangedSubview)

        let size = NSSize(
            width: side * Double(apps.count) + 2 * Self.padding, height: side + 2 * Self.padding)
        setFrame(
            NSRect(
                x: screen.midX - size.width / 2, y: screen.midY - size.height / 2,
                width: size.width, height: size.height),
            display: false)
    }

    func select(_ index: Int) {
        for (position, tile) in tiles.enumerated() {
            let color = position == index ? NSColor.white.withAlphaComponent(0.2) : .clear
            tile.layer!.backgroundColor = color.cgColor
        }
    }

    func show() {
        orderFrontRegardless()
    }

    private static func makeTile(for app: NSRunningApplication, side: Double) -> NSView {
        let icon = NSImageView(image: app.icon!)
        icon.imageScaling = .scaleProportionallyUpOrDown
        let name = NSTextField(labelWithString: app.localizedName ?? "")
        name.font = .systemFont(ofSize: 12)
        name.alignment = .center
        name.lineBreakMode = .byTruncatingTail

        let tile = NSView()
        tile.wantsLayer = true
        tile.layer!.cornerRadius = 12
        for view in [icon, name] {
            view.translatesAutoresizingMaskIntoConstraints = false
            tile.addSubview(view)
        }
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: side),
            tile.heightAnchor.constraint(equalToConstant: side),
            icon.topAnchor.constraint(equalTo: tile.topAnchor, constant: 8),
            icon.centerXAnchor.constraint(equalTo: tile.centerXAnchor),
            icon.heightAnchor.constraint(equalToConstant: side - 40),
            icon.widthAnchor.constraint(equalTo: icon.heightAnchor),
            name.bottomAnchor.constraint(equalTo: tile.bottomAnchor, constant: -8),
            name.leadingAnchor.constraint(equalTo: tile.leadingAnchor, constant: 6),
            name.trailingAnchor.constraint(equalTo: tile.trailingAnchor, constant: -6),
        ])
        return tile
    }
}
