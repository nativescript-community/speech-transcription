import { Utils } from '@nativescript/core';
import { TranscribeOptions, TranscriptionSegment, createTask, languageCode } from './index.common';

export * from './index.common';

const NATIVE_CLASS = 'com.nativescript.speechtranscription.WhisperTranscriber';

function getTranscriberClass() {
    return (global as any).com?.nativescript?.speechtranscription?.WhisperTranscriber as typeof com.nativescript.speechtranscription.WhisperTranscriber;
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
            reject(new Error(`${NATIVE_CLASS} not found, is the plugin native library included?`));
            return () => {};
        }
        if (!modelPath) {
            reject(new Error('modelPath is required on Android'));
            return () => {};
        }
        const segments: TranscriptionSegment[] = [];
        const transcriber = new TranscriberClass();
        transcriber.start(
            modelPath,
            filePath,
            languageCode(language) || '',
            threads || 0,
            new TranscriberClass.Callback({
                onSegment(startMs, endMs, text) {
                    const segment = { startMs: Number(startMs), endMs: Number(endMs), text: String(text).trim() };
                    segments.push(segment);
                    onSegment?.(segment);
                },
                onProgress(progress) {
                    onProgress?.(progress);
                },
                onDone(cancelled) {
                    resolve(segments);
                },
                onError(message) {
                    reject(new Error(String(message)));
                }
            })
        );
        return () => transcriber.cancel();
    });
}
