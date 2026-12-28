package com.nativescript.speechtranscription;

import android.os.Handler;
import android.os.Looper;

/**
 * Transcribes an audio file with whisper.cpp on a background thread.
 * Every callback is delivered on the main thread.
 */
public class WhisperTranscriber {
    private static boolean libraryLoaded = false;

    static {
        try {
            System.loadLibrary("speech_transcription");
            libraryLoaded = true;
        } catch (Throwable ignored) {
        }
    }

    public static boolean isLibraryLoaded() {
        return libraryLoaded;
    }

    public interface Callback {
        void onSegment(long startMs, long endMs, String text);

        /** 0 - 1 */
        void onProgress(float progress);

        void onDone(boolean cancelled);

        void onError(String message);
    }

    /** seconds of audio given to whisper at once, bounds the memory used */
    private static final int CHUNK_SECONDS = 300;

    private static native long nativeInit(String modelPath);

    private static native void nativeFree(long handle);

    private static native void nativeCancel(long handle);

    private native int nativeRun(long handle, float[] samples, int count, String language, int threads, long offsetMs);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();
    private volatile boolean cancelled = false;
    private long handle = 0;
    private Callback callback;
    private float chunkStartProgress = 0;
    private float chunkEndProgress = 0;

    public void start(final String modelPath, final String audioPath, final String language, final int threads, Callback callback) {
        this.callback = callback;
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    runInternal(modelPath, audioPath, language, threads);
                } catch (final Throwable error) {
                    postError(error.getMessage() != null ? error.getMessage() : error.toString());
                }
            }
        }, "speech-transcription");
        thread.setPriority(Thread.MIN_PRIORITY);
        thread.start();
    }

    public void cancel() {
        cancelled = true;
        synchronized (lock) {
            if (handle != 0) {
                nativeCancel(handle);
            }
        }
    }

    private void runInternal(String modelPath, String audioPath, final String language, final int threads) throws Exception {
        if (!libraryLoaded) {
            throw new IllegalStateException("libspeech_transcription.so could not be loaded");
        }
        synchronized (lock) {
            handle = nativeInit(modelPath);
            if (handle == 0) {
                throw new IllegalStateException("could not load the whisper model " + modelPath);
            }
        }
        try {
            final int usedThreads = threads > 0 ? threads : Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2));
            new AudioChunker(audioPath, CHUNK_SECONDS).decode(new AudioChunker.Sink() {
                @Override
                public boolean onChunk(float[] samples, int count, long offsetMs, float progress) {
                    if (cancelled) {
                        return false;
                    }
                    // the progress reported by decoding is the end of this chunk
                    chunkEndProgress = progress;
                    int result = nativeRun(handle, samples, count, language, usedThreads, offsetMs);
                    chunkStartProgress = progress;
                    postProgress(progress);
                    return !cancelled && result == 0;
                }
            });
        } finally {
            synchronized (lock) {
                nativeFree(handle);
                handle = 0;
            }
        }
        final boolean wasCancelled = cancelled;
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                callback.onDone(wasCancelled);
            }
        });
    }

    // called by the native code, on the transcription thread
    @SuppressWarnings("unused")
    private void onNativeSegment(final long startMs, final long endMs, final String text) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                callback.onSegment(startMs, endMs, text);
            }
        });
    }

    // called by the native code, `progress` is the percentage of the current chunk
    @SuppressWarnings("unused")
    private void onNativeChunkProgress(int progress) {
        postProgress(chunkStartProgress + (chunkEndProgress - chunkStartProgress) * progress / 100f);
    }

    private void postProgress(final float progress) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                callback.onProgress(progress);
            }
        });
    }

    private void postError(final String message) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                callback.onError(message);
            }
        });
    }
}
