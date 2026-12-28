declare namespace com {
    namespace nativescript {
        namespace speechtranscription {
            class WhisperTranscriber {
                static isLibraryLoaded(): boolean;
                constructor();
                start(modelPath: string, audioPath: string, language: string, threads: number, callback: WhisperTranscriber.Callback): void;
                cancel(): void;
            }
            namespace WhisperTranscriber {
                class Callback {
                    constructor(implementation: {
                        onSegment(startMs: number, endMs: number, text: string): void;
                        onProgress(progress: number): void;
                        onDone(cancelled: boolean): void;
                        onError(message: string): void;
                    });
                }
            }
        }
    }
}
