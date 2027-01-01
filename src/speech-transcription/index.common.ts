export interface TranscriptionSegment {
    /** ms from the start of the file */
    startMs: number;
    endMs: number;
    text: string;
}

export interface TranscribeOptions {
    /** ISO 639-1 code (`fr`) or locale (`fr-FR`). Auto detected when empty */
    language?: string;
    /** path of a whisper.cpp `ggml` model file, required */
    modelPath?: string;
    /** number of threads used by whisper, defaults to half of the cores (4 at most) */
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
