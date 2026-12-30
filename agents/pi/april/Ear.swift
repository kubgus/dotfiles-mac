// The gate and the limit of the privacy rule in main.swift.
import AVFoundation
import Speech

// How one calls her. The recognizer drops a name that runs into the word before it, more so with an
// accent, unless it expects both together.
let callings = [
    "April", "OK April", "Okay April", "Hey April", "So April", "And April", "Yes April", "No April", "Alright April",
    "April run", "April what", "April can you", "April tell",
]
let pauseSeconds = 1.6
// In a sentence for April, which ends it for good. She has mostly acted before.
let longPauseSeconds = 7.0
// The next recognizer starts first and overlaps, so that the name is not cut in two.
let nextStartsAt = 10.0
let replacedAt = 13.0
// Where no sentence ends before the name, this much of what was said in front of it goes along.
let wordsBeforeName = 12
// Since the name. The user can talk for long, but a television that says it must not stream on.
let longestTurn = 300.0

/// Passes the sound to every recognizer that runs.
final class Feed: @unchecked Sendable {
    private let lock = NSLock()
    private var inputs: [ObjectIdentifier: AsyncStream<AnalyzerInput>.Continuation] = [:]

    func add(_ id: ObjectIdentifier, _ input: AsyncStream<AnalyzerInput>.Continuation) {
        lock.withLock { inputs[id] = input }
    }

    func remove(_ id: ObjectIdentifier) {
        lock.withLock { inputs.removeValue(forKey: id) }?.finish()
    }

    func send(_ buffer: AVAudioPCMBuffer) {
        lock.withLock {
            inputs.values.forEach { $0.yield(AnalyzerInput(buffer: buffer)) }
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
    /// How long nothing new was said, if anything was said before.
    var silence: TimeInterval { text.isEmpty ? 0 : Date().timeIntervalSince(changedAt) }

    func start(words: [String], feed: Feed, onChange: @escaping @Sendable () async -> Void) async throws {
        let context = AnalysisContext()
        context.contextualStrings[.general] = callings + words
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

    /// From the sentence with the name on, as far as the recognizer can tell where that begins.
    /// Nothing if the recognizer has thought better of it, and there is no name any more.
    private static func cut(_ text: String) -> String {
        guard let name = text.range(of: namePattern, options: [.regularExpression, .caseInsensitive]) else { return "" }
        let before = text[..<name.lowerBound]
        let start = before.lastIndex(where: { ".!?".contains($0) }).map(text.index(after:)) ?? text.startIndex
        let kept = text[start..<name.lowerBound].split(separator: " ").suffix(wordsBeforeName)
        return (kept.first.map { text[$0.startIndex...] } ?? text[name.lowerBound...]).trimmingCharacters(in: .whitespaces)
    }

    private func look(at recognizer: Recognizer) async {
        guard recognizer === current, !isFlushing else { return }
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
        if isFlushing { return }
        let age = await current.age
        let isForApril = isAwake || (isOpen && !shown.isEmpty)
        let isPaused = await current.silence > (isForApril ? longPauseSeconds : pauseSeconds)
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

    /// isAsked: whoever asked waits for an utterance, even an empty one.
    func flush(isAsked: Bool = false) async throws {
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
            isOpen = false
        } else if isAsked {
            emit("utterance", "")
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
