// The slider in the menu, with one stop per AwakeMode.

import AppKit

final class ModeSlider: NSView {
    var onChange: ((AwakeMode) -> Void)?

    // From the edge of a slider to the center of its knob at the first stop.
    private static let knobInset = 8.0

    private let slider = NSSlider()
    private var shown = AwakeMode.off

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 244, height: 50))
        let modes = AwakeMode.allCases
        slider.frame = NSRect(x: 16, y: 22, width: 212, height: 26)
        slider.maxValue = Double(modes.count - 1)
        slider.numberOfTickMarks = modes.count
        slider.allowsTickMarkValuesOnly = true
        slider.isContinuous = false
        slider.target = self
        slider.action = #selector(slide)
        slider.setAccessibilityLabel("Keep awake")
        addSubview(slider)

        for mode in modes {
            let label = NSTextField(labelWithString: mode.title)
            label.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
            label.textColor = .secondaryLabelColor
            label.sizeToFit()
            let track = slider.frame.insetBy(dx: Self.knobInset, dy: 0)
            let stop = track.minX + track.width * Double(mode.rawValue) / slider.maxValue
            // The outer labels stay within the slider, in line with the rest of the menu.
            let x = min(
                max(stop - label.frame.width / 2, slider.frame.minX),
                slider.frame.maxX - label.frame.width)
            label.setFrameOrigin(NSPoint(x: x, y: 4))
            addSubview(label)
        }
    }

    required init?(coder: NSCoder) {
        fatalError("not used from a nib")
    }

    func show(_ mode: AwakeMode) {
        guard mode != shown else {
            return
        }
        shown = mode
        slider.integerValue = mode.rawValue
        slider.setAccessibilityValueDescription(mode.title)
    }

    @objc private func slide() {
        let mode = AwakeMode(rawValue: slider.integerValue)!
        guard mode != shown else {
            return
        }
        shown = mode
        // This still runs inside the drag. A menu that closes now leaves the knob held.
        RunLoop.main.perform(inModes: [.common]) { self.onChange?(mode) }
    }
}
