import { TimedWord, TranscribeOptions, TranscriptionSegment, createTask, groupWordsInLines } from './index.common';

export * from './index.common';

function createRecognizer(language?: string) {
    if (language) {
        return SFSpeechRecognizer.alloc().initWithLocale(NSLocale.alloc().initWithLocaleIdentifier(language.replace('_', '-')));
    }
    return SFSpeechRecognizer.new();
}

export async function isAvailable(language?: string) {
    const recognizer = createRecognizer(language);
    return !!recognizer && recognizer.available;
}

export function requestPermission() {
    return new Promise<boolean>((resolve) => {
        SFSpeechRecognizer.requestAuthorization((status) => resolve(status === SFSpeechRecognizerAuthorizationStatus.Authorized));
    });
}

function getWords(transcription: SFTranscription) {
    const words: TimedWord[] = [];
    const nativeSegments = transcription.segments;
    for (let index = 0; index < nativeSegments.count; index++) {
        const word = nativeSegments.objectAtIndex(index);
        words.push({ startMs: word.timestamp * 1000, endMs: (word.timestamp + word.duration) * 1000, text: word.substring });
    }
    return words;
}

export function transcribe(filePath: string, { language, onProgress, onSegment }: TranscribeOptions = {}) {
    return createTask((resolve, reject) => {
        const recognizer = createRecognizer(language);
        if (!recognizer || !recognizer.available) {
            reject(new Error(`speech recognition is not available for "${language || 'the device language'}"`));
            return () => {};
        }
        const url = NSURL.fileURLWithPath(filePath);
        const duration = AVURLAsset.URLAssetWithURLOptions(url, null).duration;
        const durationMs = duration.timescale ? (duration.value / duration.timescale) * 1000 : 0;
        const request = SFSpeechURLRecognitionRequest.alloc().initWithURL(url);
        request.shouldReportPartialResults = true;
        request.addsPunctuation = true;
        if (recognizer.supportsOnDeviceRecognition) {
            // no duration limit when it runs on the device
            request.requiresOnDeviceRecognition = true;
        }
        // results are delivered on the main thread
        recognizer.queue = NSOperationQueue.mainQueue;

        let lines: TranscriptionSegment[] = [];
        let emitted = 0;
        let cancelled = false;
        let done = false;
        const emitNewLines = (stableCount: number) => {
            for (; emitted < stableCount; emitted++) {
                onSegment?.(lines[emitted]);
            }
        };
        const task = recognizer.recognitionTaskWithRequestResultHandler(request, (result, error) => {
            if (done) {
                return;
            }
            if (result) {
                const words = getWords(result.bestTranscription);
                lines = groupWordsInLines(words);
                // the last line can still change until the result is final
                emitNewLines(result.final ? lines.length : Math.max(lines.length - 1, 0));
                if (durationMs > 0 && words.length) {
                    onProgress?.(Math.min(words[words.length - 1].endMs / durationMs, 1));
                }
                if (result.final) {
                    done = true;
                    onProgress?.(1);
                    resolve(lines);
                    return;
                }
            }
            if (error) {
                done = true;
                if (cancelled) {
                    // keep what was found, the last line was not final
                    resolve(lines);
                } else {
                    reject(new Error(error.localizedDescription));
                }
            }
        });
        return () => {
            cancelled = true;
            task.cancel();
        };
    });
}
