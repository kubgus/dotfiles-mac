// A menu bar cup that keeps the Mac awake, an app switcher on cmd+tab, and the menu item that
// starts keyboardlock/.
//
// None of it may need a permission, but for the camera, which nosleep uses. That rules out
// event taps, reading or moving the windows of other apps, and window titles.

import AppKit

final class MenuBar: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let menu = NSMenu()
    private let sliderItem = NSMenuItem()
    private var slider = ModeSlider()
    private var shownCup: AwakeMode?
    private let awake = AwakeControl()
    private let switcher = AppSwitcher()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let lockItem = NSMenuItem(
            title: "Lock Keyboard for Cleaning", action: #selector(lockKeyboard), keyEquivalent: "")
        lockItem.target = self
        let quitItem = NSMenuItem(
            title: "Quit", action: #selector(NSApplication.terminate), keyEquivalent: "")
        menu.items = [
            .sectionHeader(title: "Keep Awake"), sliderItem, .separator(), lockItem, .separator(),
            quitItem,
        ]
        menu.delegate = self
        statusItem.autosaveName = "menubar"
        statusItem.menu = menu

        // nosleep also starts and stops in a terminal, so its state is read, not remembered.
        // The common modes include an open menu.
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.refresh() }
        timer.tolerance = 0.5
        RunLoop.main.add(timer, forMode: .common)
        refresh()
        switcher.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        awake.stopOwnNosleep()
        switcher.stop()
    }

    /// Every opening gets a new slider, so that none keeps the state of an interrupted drag.
    func menuNeedsUpdate(_ menu: NSMenu) {
        slider = ModeSlider()
        slider.onChange = { [weak self] mode in self?.setMode(mode) }
        sliderItem.view = slider
        refresh()
    }

    private func refresh() {
        awake.refresh()
        slider.show(awake.shownMode)

        let mode = awake.mode
        guard mode != shownCup else {
            return
        }
        shownCup = mode
        let cup = NSImage(
            systemSymbolName: mode == .off ? "cup.and.saucer" : "cup.and.saucer.fill",
            accessibilityDescription: "Keep awake: \(mode.title)")!
        // Orange, because this one can drain the battery in a bag.
        let orange = NSImage.SymbolConfiguration(paletteColors: [.systemOrange])
        statusItem.button!.image = mode == .lidShut ? cup.withSymbolConfiguration(orange) : cup
    }

    private func setMode(_ mode: AwakeMode) {
        // The menu would stay in front of the fingerprint dialog.
        if mode == .lidShut {
            menu.cancelTracking()
        }
        awake.set(mode)
        refresh()
    }

    @objc private func lockKeyboard() {
        // A program of its own, as blocking keys takes Accessibility. See keyboardlock/.
        let launchctl = Process()
        launchctl.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        launchctl.arguments = ["kickstart", "gui/\(getuid())/com.kubgus.keyboard-lock"]
        do {
            try launchctl.run()
        } catch {
            NSLog("cannot start the keyboard lock: %@", error.localizedDescription)
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let menuBar = MenuBar()
app.delegate = menuBar

// launchd stops it with SIGTERM, which would skip applicationWillTerminate.
signal(SIGTERM, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termination.setEventHandler { app.terminate(nil) }
termination.resume()

app.run()
