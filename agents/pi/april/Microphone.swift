import AVFoundation
import CoreAudio

/// The built-in microphone, unless the user asked for the one of the headphones. Opening that of
/// Bluetooth headphones puts them into call mode, which ruins the music on them. So this is a
/// capture session with a device of its own: AVAudioEngine opens whatever is the default.
final class Microphone: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "microphone")
    private let format: AVAudioFormat
    private let onBuffer: (AVAudioPCMBuffer) -> Void
    private var gone: NSObjectProtocol?

    init(format: AVAudioFormat, isHeadphones: Bool, onBuffer: @escaping (AVAudioPCMBuffer) -> Void) throws {
        self.format = format
        self.onBuffer = onBuffer
        super.init()
        let found = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified)
        let kinds = isHeadphones
            ? [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE] : [kAudioDeviceTransportTypeBuiltIn]
        guard let device = found.devices.first(where: { kinds.contains(UInt32(bitPattern: $0.transportType)) }) else {
            throw Failure(description: isHeadphones ? "no headphones with a microphone" : "no built-in microphone")
        }
        gone = NotificationCenter.default.addObserver(
            forName: AVCaptureDevice.wasDisconnectedNotification, object: device, queue: nil
        ) { _ in
            emit("error", "the microphone was disconnected")
            exit(1)
        }
        let output = AVCaptureAudioDataOutput()
        output.audioSettings = format.settings
        output.setSampleBufferDelegate(self, queue: queue)
        session.addInput(try AVCaptureDeviceInput(device: device))
        session.addOutput(output)
    }

    func start() throws {
        session.startRunning()
        guard session.isRunning else { throw Failure(description: "the microphone did not start") }
    }

    func stop() {
        session.stopRunning()
    }

    func captureOutput(_: AVCaptureOutput, didOutput sample: CMSampleBuffer, from _: AVCaptureConnection) {
        let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(sample))
        guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
        buffer.frameLength = frames
        let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(
            sample, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList)
        if status == noErr { onBuffer(buffer) }
    }
}

/// In place of the microphone, for tests.
func play(_ path: String, format: AVAudioFormat, into feed: Feed) async throws {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    guard let converter = AVAudioConverter(from: file.processingFormat, to: format) else {
        throw Failure(description: "cannot read \(path)")
    }
    let frames = AVAudioFrameCount(file.processingFormat.sampleRate / 10)
    let clock = ContinuousClock()
    var due = clock.now
    while true {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames),
            let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(format.sampleRate / 5))
        else { return }
        if file.framePosition < file.length {
            try file.read(into: buffer, frameCount: frames)
        } else {
            buffer.frameLength = frames
        }
        var isGiven = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = isGiven ? .noDataNow : .haveData
            defer { isGiven = true }
            return isGiven ? nil : buffer
        }
        feed.send(out)
        // By the clock, or the time that the work takes would add up.
        due += .milliseconds(100)
        try await clock.sleep(until: due)
    }
}
