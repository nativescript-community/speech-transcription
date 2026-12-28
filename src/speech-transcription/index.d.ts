export * from './index.common';
import { TranscribeOptions, TranscriptionTask } from './index.common';

/**
 * Whether transcription can run on this device.
 * iOS: a speech recognizer exists for `language`. Android: the native library loaded.
 */
export function isAvailable(language?: string): Promise<boolean>;

/**
 * Asks for the permissions needed to transcribe.
 * iOS: speech recognition authorization. Android: nothing is needed, always resolves `true`.
 */
export function requestPermission(): Promise<boolean>;

/**
 * Transcribes an audio file in the background.
 * Segments are delivered through `onSegment` while the file is being processed.
 * All callbacks run on the main thread.
 */
export function transcribe(filePath: string, options?: TranscribeOptions): TranscriptionTask;
