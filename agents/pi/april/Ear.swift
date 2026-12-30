// The gate and the limit of the privacy rule in main.swift.
import AVFoundation
import Speech

let pauseSeconds = 1.6
// The next recognizer starts first and overlaps, so that the name is not cut in two.
let nextStartsAt = 10.0
let replacedAt = 13.0
// Where no sentence ends before the name, this much of what was said in front of it goes along.
let wordsBeforeName = 12
// Since the name. A television that says it must not stream on.
let longestTurn = 45.0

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
