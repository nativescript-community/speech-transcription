import { TranscribeOptions, TranscriptionSegment, createTask, languageCode } from './index.common';

export * from './index.common';

interface WhisperTranscriber {
    start(
        modelPath: string,
        audioPath: string,
        language: string,
        threads: number,
        onSegment: (startMs: number, endMs: number, text: string) => void,
        onProgress: (progress: number) => void,
        onDone: (cancelled: boolean) => void,
        onError: (message: string) => void
    ): void;
    cancel(): void;
}

/** the Swift class `STWhisperTranscriber` of platforms/ios/src */
interface WhisperTranscriberClass {
    isLibraryLoaded(): boolean;
    new (): WhisperTranscriber;
}

function getTranscriberClass() {
    return (global as any).STWhisperTranscriber as WhisperTranscriberClass;
}

export async function isAvailable(language?: string) {
    try {
        return !!getTranscriberClass() && getTranscriberClass().isLibraryLoaded();
    } catch (error) {
        return false;
    }
}

export async function requestPermission() {
    return true;
}

export function transcribe(filePath: string, { language, modelPath, onProgress, onSegment, threads }: TranscribeOptions = {}) {
    return createTask((resolve, reject) => {
        const TranscriberClass = getTranscriberClass();
        if (!TranscriberClass) {
            reject(new Error('STWhisperTranscriber not found, is the plugin native code included?'));
            return () => {};
        }
        if (!modelPath) {
            reject(new Error('modelPath is required'));
            return () => {};
        }
        const segments: TranscriptionSegment[] = [];
        const transcriber = new TranscriberClass();
        transcriber.start(
            modelPath,
            filePath,
            languageCode(language) || '',
            threads || 0,
            (startMs, endMs, text) => {
                const segment = { startMs: Number(startMs), endMs: Number(endMs), text: String(text).trim() };
                segments.push(segment);
                onSegment?.(segment);
            },
            (progress) => onProgress?.(progress),
            () => resolve(segments),
            (message) => reject(new Error(String(message)))
        );
        return () => transcriber.cancel();
    });
}
