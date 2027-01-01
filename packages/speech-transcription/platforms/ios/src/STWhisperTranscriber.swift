import AVFoundation
import Foundation
#if canImport(whisper)
import whisper
#endif

/// Transcribes an audio file with whisper.cpp on a background thread, like `WhisperTranscriber` on Android.
/// Every callback is delivered on the main thread.
@objcMembers
@objc(STWhisperTranscriber)
public class STWhisperTranscriber: NSObject {
    static let sampleRate = 16000.0
    /// seconds of audio given to whisper at once, bounds the memory used
    static let chunkSeconds = 300

    public static func isLibraryLoaded() -> Bool {
        #if canImport(whisper)
        return true
        #else
        return false
        #endif
    }

    private let lock = NSLock()
    private var cancelledFlag = false
    fileprivate var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelledFlag
    }

    private var onSegment: ((Int, Int, String) -> Void)?
    private var onProgress: ((Float) -> Void)?
    private var onDone: ((Bool) -> Void)?
    private var onError: ((String) -> Void)?

    public func start(
        _ modelPath: String,
        _ audioPath: String,
        _ language: String,
        _ threads: Int,
        _ onSegment: @escaping (Int, Int, String) -> Void,
        _ onProgress: @escaping (Float) -> Void,
        _ onDone: @escaping (Bool) -> Void,
        _ onError: @escaping (String) -> Void
    ) {
        self.onSegment = onSegment
        self.onProgress = onProgress
        self.onDone = onDone
        self.onError = onError
        let thread = Thread { [self] in
            do {
                try run(modelPath, audioPath, language, threads)
            } catch {
                let message = (error as NSError).localizedDescription
                DispatchQueue.main.async { self.onError?(message) }
            }
        }
        thread.name = "speech-transcription"
        thread.qualityOfService = .utility
        thread.start()
    }

    public func cancel() {
        lock.lock()
        cancelledFlag = true
        lock.unlock()
    }

    private func fail(_ message: String) -> NSError {
        return NSError(domain: "SpeechTranscription", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    #if canImport(whisper)
    /// what the whisper callbacks need, passed through their `user_data`
    private final class RunData {
        let owner: STWhisperTranscriber
        var offsetMs = 0
        var chunkStartProgress: Float = 0
        var chunkEndProgress: Float = 0
        init(owner: STWhisperTranscriber) { self.owner = owner }
    }

    private func run(_ modelPath: String, _ audioPath: String, _ language: String, _ threads: Int) throws {
        var contextParams = whisper_context_default_params()
        #if targetEnvironment(simulator)
        contextParams.use_gpu = false
        #else
        contextParams.use_gpu = true
        #endif
        guard let context = whisper_init_from_file_with_params(modelPath, contextParams) else {
            throw fail("could not load the whisper model \(modelPath)")
        }
        defer { whisper_free(context) }

        let usedThreads = threads > 0 ? threads : max(1, min(4, ProcessInfo.processInfo.activeProcessorCount / 2))
        let data = RunData(owner: self)
        let dataPointer = Unmanaged.passUnretained(data).toOpaque()

        try decode(audioPath, chunkSamples: STWhisperTranscriber.chunkSeconds * Int(STWhisperTranscriber.sampleRate)) { samples, offsetMs, progress in
            if self.isCancelled {
                return false
            }
            data.offsetMs = offsetMs
            data.chunkEndProgress = progress
            let result = self.transcribe(context, samples, language, usedThreads, data, dataPointer)
            data.chunkStartProgress = progress
            DispatchQueue.main.async { self.onProgress?(progress) }
            return !self.isCancelled && result == 0
        }
        let wasCancelled = isCancelled
        DispatchQueue.main.async { self.onDone?(wasCancelled) }
    }

    private func transcribe(_ context: OpaquePointer, _ samples: [Float], _ language: String, _ threads: Int, _ data: RunData, _ dataPointer: UnsafeMutableRawPointer) -> Int32 {
        var params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY)
        params.print_progress = false
        params.print_realtime = false
        params.print_timestamps = false
        params.print_special = false
        params.translate = false
        params.n_threads = Int32(threads)
        // `detect_language` would make whisper only detect the language and return without decoding: "auto" is enough
        params.detect_language = false
        params.new_segment_callback = { context, _, newCount, userData in
            guard let context = context, let userData = userData else { return }
            let data = Unmanaged<RunData>.fromOpaque(userData).takeUnretainedValue()
            let total = whisper_full_n_segments(context)
            if newCount <= 0 || total < newCount {
                return
            }
            for index in (total - newCount)..<total {
                // whisper timestamps are in 10ms units
                let start = data.offsetMs + Int(whisper_full_get_segment_t0(context, index)) * 10
                let end = data.offsetMs + Int(whisper_full_get_segment_t1(context, index)) * 10
                let text = whisper_full_get_segment_text(context, index).map { String(cString: $0) } ?? ""
                DispatchQueue.main.async { data.owner.onSegment?(start, end, text) }
            }
        }
        params.new_segment_callback_user_data = dataPointer
        params.progress_callback = { _, _, progress, userData in
            guard let userData = userData else { return }
            let data = Unmanaged<RunData>.fromOpaque(userData).takeUnretainedValue()
            let value = data.chunkStartProgress + (data.chunkEndProgress - data.chunkStartProgress) * Float(progress) / 100
            DispatchQueue.main.async { data.owner.onProgress?(value) }
        }
        params.progress_callback_user_data = dataPointer
        params.abort_callback = { userData in
            guard let userData = userData else { return false }
            return Unmanaged<RunData>.fromOpaque(userData).takeUnretainedValue().owner.isCancelled
        }
        params.abort_callback_user_data = dataPointer

        let languageCode = language.isEmpty ? "auto" : language
        return languageCode.withCString { code -> Int32 in
            params.language = code
            return samples.withUnsafeBufferPointer { whisper_full(context, params, $0.baseAddress, Int32($0.count)) }
        }
    }

    /// Decodes any audio file the system can read to 16kHz mono float samples, delivered by chunks so that long files never have to fit in memory.
    /// `sink` returns false to stop decoding.
    private func decode(_ path: String, chunkSamples: Int, _ sink: ([Float], Int, Float) -> Bool) throws {
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
        let inputFormat = file.processingFormat
        guard let outputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: STWhisperTranscriber.sampleRate, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: inputFormat, to: outputFormat) else {
            throw fail("can not read the audio of \(path)")
        }
        let total = max(file.length, 1)
        let inputCapacity: AVAudioFrameCount = 32768
        let outputCapacity = AVAudioFrameCount(Double(inputCapacity) * STWhisperTranscriber.sampleRate / inputFormat.sampleRate) + 1024
        guard let inputBuffer = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: inputCapacity),
              let outputBuffer = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: outputCapacity) else {
            throw fail("not enough memory to decode \(path)")
        }

        var chunk: [Float] = []
        chunk.reserveCapacity(chunkSamples)
        var produced = 0
        var chunkOffset = 0
        var finished = false

        func append(_ buffer: AVAudioPCMBuffer) -> Bool {
            guard let channel = buffer.floatChannelData?[0] else { return true }
            var index = 0
            let count = Int(buffer.frameLength)
            while index < count {
                let take = min(chunkSamples - chunk.count, count - index)
                chunk.append(contentsOf: UnsafeBufferPointer(start: channel + index, count: take))
                index += take
                produced += take
                if chunk.count == chunkSamples {
                    let progress = min(1, Float(file.framePosition) / Float(total))
                    if !sink(chunk, chunkOffset * 1000 / Int(STWhisperTranscriber.sampleRate), progress) {
                        return false
                    }
                    chunkOffset = produced
                    chunk.removeAll(keepingCapacity: true)
                }
            }
            return true
        }

        while !finished {
            // reading past the end of some files (mp3) throws instead of returning no frames
            let endOfFile = file.framePosition >= file.length
            if endOfFile {
                inputBuffer.frameLength = 0
            } else {
                try file.read(into: inputBuffer, frameCount: inputCapacity)
            }
            var supplied = false
            var error: NSError?
            outputBuffer.frameLength = 0
            let status = converter.convert(to: outputBuffer, error: &error) { _, inputStatus in
                if supplied || endOfFile {
                    inputStatus.pointee = endOfFile ? .endOfStream : .noDataNow
                    return nil
                }
                supplied = true
                inputStatus.pointee = .haveData
                return inputBuffer
            }
            if status == .error {
                throw error ?? fail("can not decode \(path)")
            }
            if !append(outputBuffer) {
                return
            }
            finished = endOfFile
        }
        if !chunk.isEmpty {
            _ = sink(chunk, chunkOffset * 1000 / Int(STWhisperTranscriber.sampleRate), 1)
        }
    }
    #else
    private func run(_ modelPath: String, _ audioPath: String, _ language: String, _ threads: Int) throws {
        throw fail("whisper.xcframework is not part of the app")
    }
    #endif
}
