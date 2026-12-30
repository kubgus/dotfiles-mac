// The ear of April, the voice of pi: turns speech into text with Apple's on-device dictation.
//
//   dotfiles-april --locale en_US [--words "git,Opus"] [--headphones] [--file speech.wav]
//
// Prints one JSON object per line: {"ready":true}, {"status":"..."}, {"error":"..."}, and only for
// words that are meant for April: {"wake":true} at the name, {"partial":"..."} while the user goes
// on, and {"utterance":"..."} after a pause or a "flush". Reads from stdin: "open" takes words
// without the name too, "close" ends that, "mute" and "unmute", "flush". Ends when stdin closes.
// With --outputs it only prints {"outputs":[{"name":"...","kind":"..."}]}, and with --output "name" it moves the sound of
// the Mac there. --file plays a recording into it instead of the microphone, at the speed of speech.
//
// Privacy: everything in the room is heard, so what is not meant for April never leaves this
// process, and nothing is written to a disk. Apple's recognizer has no way to forget, and hands old
// words back with new ones. So it is replaced at each pause, and after 13 s without one. A sentence
// for April keeps its recognizer to the end, 45 s at most, and with it what was said just before.
// While "open", every word counts as for April. Memory is freed, not wiped.
import AVFoundation
import Speech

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
    if CommandLine.arguments.contains("--outputs") {
        emit("outputs", listOutputs().map { ["name": $0.name, "kind": $0.kind] })
    } else if let name = option("--output") {
        try useOutput(name)
    } else {
        try await run()
    }
} catch {
    emit("error", "\(error)")
    exit(1)
}
