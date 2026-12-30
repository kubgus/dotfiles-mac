// Turns speech into text with Apple's on-device dictation, for the voice extension of pi.
//
//   dotfiles-voice-listen --locale en_US [--words "git,Opus"] [--file speech.wav]
//
// Prints one JSON object per line: {"ready":true}, {"status":"..."}, {"partial":"..."} while the user speaks,
// {"utterance":"..."} after a pause or a "flush", and {"error":"..."}. Reads "mute", "unmute"
// and "flush" from stdin, and ends when stdin closes. While muted the microphone is dropped,
// so that pi does not hear itself. Nothing leaves the Mac: macOS may download the model of
// a language on its first use. --words are names to expect. --file reads a recording instead
// of the microphone.
import AVFoundation
import CoreAudio
import Speech

let pauseSeconds = 1.6

func emit(_ key: String, _ value: Any) {
    let data = try! JSONSerialization.data(withJSONObject: [key: value])
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

struct Failure: Error, CustomStringConvertible {
    let description: String
}

/// The words since the last utterance.
actor Heard {
    private var finished = ""
    private var pending = ""
    private var changedAt = Date()
    private var isMuted = false

    var text: String { (finished + pending).trimmingCharacters(in: .whitespaces) }

    var isPaused: Bool { !text.isEmpty && Date().timeIntervalSince(changedAt) > pauseSeconds }

    /// Results for what was said before the mute still arrive during it.
    func setMuted(_ muted: Bool) {
        isMuted = muted
        _ = take()
    }

    func add(_ words: String, isFinal: Bool) {
        if isMuted { return }
        let before = text
        if isFinal {
            finished += words
            pending = ""
        } else {
            pending = words
        }
        if text != before {
            changedAt = Date()
            emit("partial", text)
        }
    }

    func take() -> String {
        defer {
            finished = ""
            pending = ""
        }
        return text
    }
}

final class Mute: @unchecked Sendable {
    private let lock = NSLock()
    private var muted = false
    var isOn: Bool {
        get { lock.withLock { muted } }
        set { lock.withLock { muted = newValue } }
    }
}

/// Only ever the built-in microphone. Opening the one of Bluetooth headphones puts them into call
/// mode, which ruins the music on them. So this is a capture session with a device of its own:
/// AVAudioEngine opens whatever is the default.
final class Microphone: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "microphone")
    private let format: AVAudioFormat
    private let onBuffer: (AVAudioPCMBuffer) -> Void

    init(format: AVAudioFormat, onBuffer: @escaping (AVAudioPCMBuffer) -> Void) throws {
        self.format = format
        self.onBuffer = onBuffer
        super.init()
        let found = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified)
        guard let device = found.devices.first(where: { $0.transportType == Int32(kAudioDeviceTransportTypeBuiltIn) }) else {
            throw Failure(description: "this Mac has no built-in microphone, and no other one is used")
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

func option(_ name: String) -> String? {
    let arguments = CommandLine.arguments
    guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return nil }
    return arguments[at + 1]
}

func run() async throws {
    let wanted = Locale(identifier: option("--locale") ?? "en_US")
    guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) else {
        throw Failure(description: "dictation does not support \(wanted.identifier)")
    }
    let transcriber = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        emit("status", "downloading the \(locale.identifier) model...")
        try await request.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
        throw Failure(description: "no audio format for \(locale.identifier)")
    }
    let context = AnalysisContext()
    context.contextualStrings[.general] = (option("--words") ?? "").split(separator: ",").map(String.init)
    try await analyzer.setContext(context)
    let heard = Heard()
    let results = Task {
        for try await result in transcriber.results {
            await heard.add(String(result.text.characters), isFinal: result.isFinal)
        }
    }

    if let path = option("--file") {
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
        try await analyzer.start(inputAudioFile: file, finishAfterFile: true)
        try await results.value
        emit("utterance", await heard.take())
        return
    }

    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    try await analyzer.start(inputSequence: stream)
    let mute = Mute()
    guard await AVCaptureDevice.requestAccess(for: .audio) else {
        throw Failure(description: "no microphone access: allow it for the terminal in System Settings, Privacy")
    }
    let microphone = try Microphone(format: format) { buffer in
        if !mute.isOn { input.yield(AnalyzerInput(buffer: buffer)) }
    }
    try microphone.start()
    emit("ready", true)

    @Sendable func flush() async {
        try? await analyzer.finalize(through: nil)
        // The last results are still on their way to the task above.
        try? await Task.sleep(for: .milliseconds(250))
        emit("utterance", await heard.take())
    }
    let pauses = Task {
        while !Task.isCancelled {
            try await Task.sleep(for: .milliseconds(200))
            if await heard.isPaused { await flush() }
        }
    }
    for try await line in FileHandle.standardInput.bytes.lines {
        switch line {
        case "mute":
            mute.isOn = true
            await heard.setMuted(true)
            try await analyzer.finalize(through: nil)
        case "unmute":
            await heard.setMuted(false)
            mute.isOn = false
        case "flush":
            await flush()
        default:
            emit("error", "unknown command \(line)")
        }
    }
    pauses.cancel()
    microphone.stop()
}

do {
    try await run()
} catch {
    emit("error", "\(error)")
    exit(1)
}
