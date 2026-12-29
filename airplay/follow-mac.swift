// Makes a mirrored AirPlay display follow the built-in one: "optimize for this Mac".
// macOS remembers that choice per display, so a new TV starts as "optimize for TV".
// Extended desktops and wired monitors are left alone. Choosing "optimize for TV" by
// hand is undone while this runs.

import AppKit

// "airp", the model number CoreGraphics reports for an AirPlay display.
let airPlayModel: UInt32 = 0x6169_7270

func followMac() {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    CGGetOnlineDisplayList(UInt32(ids.count), &ids, &count)
    guard let mac = ids.prefix(Int(count)).first(where: { CGDisplayIsBuiltin($0) != 0 }) else {
        return
    }
    let tv = CGDisplayMirrorsDisplay(mac)
    guard tv != kCGNullDirectDisplay, CGDisplayModelNumber(tv) == airPlayModel else {
        return
    }

    var config: CGDisplayConfigRef?
    CGBeginDisplayConfiguration(&config)
    CGConfigureDisplayMirrorOfDisplay(config, mac, kCGNullDirectDisplay)
    CGConfigureDisplayMirrorOfDisplay(config, tv, mac)
    let result = CGCompleteDisplayConfiguration(config, .forSession)
    let outcome = result == .success ? "flipped" : "failed with \(result.rawValue)"
    NSLog("display %u: %@", tv, outcome)
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

CGDisplayRegisterReconfigurationCallback({ _, flags, _ in
    if flags.contains(.beginConfigurationFlag) {
        return
    }
    // A display cannot be reconfigured from inside this callback.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: followMac)
}, nil)

followMac()
app.run()
