// The ear of April, the voice of pi: turns speech into text with Apple's on-device dictation.
//
//   dotfiles-april --locale en_US [--words "git,Opus"] [--headphones] [--file speech.wav]
//
// Prints one JSON object per line: {"ready":true}, {"status":"..."}, {"error":"..."}, and only for
// words that are meant for April: {"wake":true} at the name, {"partial":"..."} while the user goes
// on, and {"utterance":"..."} after a pause or a "flush". Reads from stdin: "open" takes words
// without the name too, "close" ends that, "mute" and "unmute", "flush". Ends when stdin closes.
// --file plays a recording into it instead of the microphone, at the speed of speech.
//
// Privacy: everything in the room is heard, so what is not meant for April never leaves this
// process, and nothing is written to a disk. Apple's recognizer has no way to forget, and hands old
// words back with new ones. So it is replaced at each pause, and before it is 30 s old. Only a
// sentence for April can outlast that, until its end. While "open", every word counts as for
// April. Memory is freed, not wiped.
import AVFoundation
import CoreAudio
import Speech

let pauseSeconds = 1.6
// The next recognizer starts first and overlaps, so that the name is not cut in two.
let nextStartsAt = 23.0
let replacedAt = 26.0
// Since the name. A television that says it must not stream on.
let longestTurn = 45.0

func emit(_ key: String, _ value: Any) {
    let data = try! JSONSerialization.data(withJSONObject: [key: value])
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

struct Failure: Error, CustomStringConvertible {
    let description: String
}

/// Passes the sound to every recognizer that runs.
final class Feed: @unchecked Sendable {
    private let lock = NSLock()
    private var inputs: [ObjectIdentifier: AsyncStream<AnalyzerInput>.Continuation] = [:]
    private var isMuted = false

    func setMuted(_ muted: Bool) { lock.withLock { isMuted = muted } }

    func add(_ id: ObjectIdentifier, _ input: AsyncStream<AnalyzerInput>.Continuation) {
        lock.withLock { inputs[id] = input }
    }

    func remove(_ id: ObjectIdentifier) {
        lock.withLock { inputs.removeValue(forKey: id) }?.finish()
    }

    func send(_ buffer: AVAudioPCMBuffer) {
        lock.withLock {
            if !isMuted { inputs.values.forEach { $0.yield(AnalyzerInput(buffer: buffer)) } }
        }
    }
}

/// One recognizer and the words it has heard since the last pause.
actor Recognizer {
    let bornAt = Date()
    private let analyzer: SpeechAnalyzer
    private let transcriber: DictationTranscriber
    private var results: Task<Void, Error>?
    private var finished = ""
    private var pending = ""
    private var changedAt = Date()

    init(locale: Locale) {
        transcriber = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
        analyzer = SpeechAnalyzer(modules: [transcriber])
    }

    var age: TimeInterval { Date().timeIntervalSince(bornAt) }
    var text: String { (finished + pending).trimmingCharacters(in: .whitespaces) }
    var isPaused: Bool { !text.isEmpty && Date().timeIntervalSince(changedAt) > pauseSeconds }

    func start(words: [String], feed: Feed, onChange: @escaping @Sendable () async -> Void) async throws {
        let context = AnalysisContext()
        context.contextualStrings[.general] = words
        try await analyzer.setContext(context)
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        try await analyzer.start(inputSequence: stream)
        feed.add(ObjectIdentifier(self), input)
        results = Task {
            for try await result in transcriber.results {
                add(String(result.text.characters), isFinal: result.isFinal)
                await onChange()
            }
        }
    }

    private func add(_ words: String, isFinal: Bool) {
        let before = text
        if isFinal {
            finished += words
            pending = ""
        } else {
            pending = words
        }
        if text != before { changedAt = Date() }
    }

    /// Makes the last words as good as they get.
    func finalize() async {
        try? await analyzer.finalize(through: nil)
        // The last results are still on their way to the task above.
        try? await Task.sleep(for: .milliseconds(250))
    }

    func forget() {
        finished = ""
        pending = ""
    }

    func end(feed: Feed) async {
        feed.remove(ObjectIdentifier(self))
        await analyzer.cancelAndFinishNow()
        results?.cancel()
        forget()
    }
}

/// Decides which words are for April, and keeps every recognizer short-lived.
actor Ear {
    private let locale: Locale
    private let words: [String]
    private let feed: Feed
    private var current: Recognizer
    private var next: Recognizer?
    private var isOpen = false
    private var isAwake = false
    private var turnBeganAt = Date()
    private var isMuted = false
    private var isFlushing = false
    private var shown = ""

    init(locale: Locale, words: [String], feed: Feed) {
        self.locale = locale
        self.words = words
        self.feed = feed
        current = Recognizer(locale: locale)
    }

    func start() async throws { try await start(current) }

    private func start(_ recognizer: Recognizer) async throws {
        try await recognizer.start(words: words, feed: feed) { [weak self] in await self?.look(at: recognizer) }
    }

    private static let namePattern = "\\b(april|apríl)\\b"

    private static func hasName(_ text: String) -> Bool {
        text.range(of: namePattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// From the sentence with the name on. What was said before it was not for April.
    /// Nothing if the recognizer has thought better of it, and there is no name any more.
    private static func cut(_ text: String) -> String {
        guard let name = text.range(of: namePattern, options: [.regularExpression, .caseInsensitive]) else { return "" }
        let before = text[..<name.lowerBound]
        guard let end = before.lastIndex(where: { ".!?".contains($0) }) else { return text }
        return text[text.index(after: end)...].trimmingCharacters(in: .whitespaces)
    }

    private func look(at recognizer: Recognizer) async {
        guard recognizer === current, !isFlushing, !isMuted else { return }
        let heard = await recognizer.text
        let text = isOpen ? heard : Self.cut(heard)
        if !isAwake && Self.hasName(text) {
            isAwake = true
            turnBeganAt = Date()
            emit("wake", true)
        }
        if isAwake || isOpen, !text.isEmpty, text != shown {
            if shown.isEmpty && !isAwake { turnBeganAt = Date() }
            shown = text
            emit("partial", text)
        }
    }

    /// Called a few times per second.
    func tick() async throws {
        if isFlushing || isMuted { return }
        let age = await current.age
        let isPaused = await current.isPaused
        let isTooLong = !shown.isEmpty && Date().timeIntervalSince(turnBeganAt) > longestTurn
        if isPaused || isTooLong {
            try await flush()
            return
        }
        // A sentence for April goes on until its end.
        if isAwake || (isOpen && !shown.isEmpty) { return }
        if age > replacedAt, let next {
            await replace(with: next)
        } else if age > nextStartsAt, next == nil {
            let fresh = Recognizer(locale: locale)
            next = fresh
            try await start(fresh)
        }
    }

    func flush() async throws {
        if isFlushing { return }
        isFlushing = true
        defer { isFlushing = false }
        let old = current
        let isForApril = isAwake || isOpen
        let fresh = Recognizer(locale: locale)
        try await start(fresh)
        if isForApril {
            await old.finalize()
            let text = await old.text
            emit("utterance", isOpen ? text : Self.cut(text))
        }
        isAwake = false
        shown = ""
        await replace(with: fresh)
    }

    /// With a new recognizer, because the voice of April can be in the old one.
    func setOpen(_ open: Bool) async throws {
        // And without the name, nothing of an open time may come out after it.
        if open != isOpen && !isAwake { try await renew() }
        isOpen = open
    }

    private func renew() async throws {
        let fresh = Recognizer(locale: locale)
        try await start(fresh)
        await replace(with: fresh)
    }

    /// What was said before a mute must not come out after it, so it ends with the recognizer.
    func setMuted(_ muted: Bool) async throws {
        feed.setMuted(muted)
        isMuted = true
        isAwake = false
        shown = ""
        if muted {
            await current.end(feed: feed)
            await next?.end(feed: feed)
            next = nil
            return
        }
        try await renew()
        isMuted = false
    }

    private func replace(with fresh: Recognizer) async {
        let old = current
        let unused = next === fresh ? nil : next
        current = fresh
        next = nil
        await old.end(feed: feed)
        await unused?.end(feed: feed)
        // It may have heard the name during the overlap.
        await look(at: fresh)
    }
}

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

func option(_ name: String) -> String? {
    let arguments = CommandLine.arguments
    guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return nil }
    return arguments[at + 1]
}

func prepare(_ locale: Locale) async throws -> AVAudioFormat {
    let transcriber = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        emit("status", "downloading the \(locale.identifier) model...")
        try await request.downloadAndInstall()
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
        throw Failure(description: "no audio format for \(locale.identifier)")
    }
    return format
}

func run() async throws {
    let wanted = Locale(identifier: option("--locale") ?? "en_US")
    guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) else {
        throw Failure(description: "dictation does not support \(wanted.identifier)")
    }
    let format = try await prepare(locale)
    let feed = Feed()
    let words = ["April"] + (option("--words") ?? "").split(separator: ",").map(String.init)
    let ear = Ear(locale: locale, words: words, feed: feed)
    try await ear.start()

    var microphone: Microphone?
    if let path = option("--file") {
        Task {
            do {
                try await play(path, format: format, into: feed)
            } catch {
                emit("error", "\(error)")
            }
        }
    } else {
        guard await AVCaptureDevice.requestAccess(for: .audio) else {
            throw Failure(description: "no microphone access: allow it for the terminal in System Settings, Privacy")
        }
        microphone = try Microphone(
            format: format, isHeadphones: CommandLine.arguments.contains("--headphones")
        ) { feed.send($0) }
        try microphone?.start()
    }
    emit("ready", true)

    Task {
        do {
            while true {
                try await Task.sleep(for: .milliseconds(200))
                try await ear.tick()
            }
        } catch {
            emit("error", "\(error)")
            exit(1)
        }
    }
    for try await line in FileHandle.standardInput.bytes.lines {
        switch line {
        case "open": try await ear.setOpen(true)
        case "close": try await ear.setOpen(false)
        case "mute": try await ear.setMuted(true)
        case "unmute": try await ear.setMuted(false)
        case "flush": try await ear.flush()
        default: emit("error", "unknown command \(line)")
        }
    }
    microphone?.stop()
}

do {
    try await run()
} catch {
    emit("error", "\(error)")
    exit(1)
}
