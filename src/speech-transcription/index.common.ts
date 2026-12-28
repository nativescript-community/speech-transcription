export interface TranscriptionSegment {
    /** ms from the start of the file */
    startMs: number;
    endMs: number;
    text: string;
}

export interface TranscribeOptions {
    /** ISO 639-1 code (`fr`) or locale (`fr-FR`). Android: auto detected when empty. iOS: the device language when empty */
    language?: string;
    /** Android: path of a whisper.cpp `ggml` model file, required */
    modelPath?: string;
    /** Android: number of threads used by whisper, defaults to half of the cores */
    threads?: number;
    /** called for each new segment, as soon as it is known */
    onSegment?: (segment: TranscriptionSegment) => void;
    /** 0 - 1 */
    onProgress?: (progress: number) => void;
}

export interface TranscriptionTask {
    /** resolves with all the segments, rejects on error. Resolves with the segments found so far when cancelled */
    promise: Promise<TranscriptionSegment[]>;
    cancel(): void;
}

export interface TimedWord {
    startMs: number;
    endMs: number;
    text: string;
}

const SENTENCE_END = /[.!?…]$/;

/**
 * Groups timed words into lines: breaks on sentence end, on a pause or when the line gets too long.
 * Used on iOS where the engine returns words.
 */
export function groupWordsInLines(words: TimedWord[], { maxLineMs = 6000, maxWords = 14, pauseMs = 700 } = {}): TranscriptionSegment[] {
    const lines: TranscriptionSegment[] = [];
    let current: TimedWord[] = [];
    const flush = () => {
        if (current.length) {
            lines.push({ startMs: current[0].startMs, endMs: current[current.length - 1].endMs, text: current.map((word) => word.text).join(' ') });
            current = [];
        }
    };
    for (const word of words) {
        const previous = current[current.length - 1];
        if (previous && (word.startMs - previous.endMs > pauseMs || word.endMs - current[0].startMs > maxLineMs || current.length >= maxWords)) {
            flush();
        }
        current.push(word);
        if (SENTENCE_END.test(word.text)) {
            flush();
        }
    }
    flush();
    return lines;
}

export function languageCode(language?: string) {
    return language ? language.split(/[-_]/)[0].toLowerCase() : undefined;
}

export function createTask(run: (resolve: (segments: TranscriptionSegment[]) => void, reject: (error: Error) => void) => () => void): TranscriptionTask {
    let cancel: () => void;
    const promise = new Promise<TranscriptionSegment[]>((resolve, reject) => {
        cancel = run(resolve, reject);
    });
    return { promise, cancel: () => cancel?.() };
}
