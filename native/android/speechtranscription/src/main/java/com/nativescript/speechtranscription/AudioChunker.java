package com.nativescript.speechtranscription;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;

/**
 * Decodes any audio file Android can play (mp3, aac, m4a, ogg, flac, wav...) to 16kHz mono float samples,
 * delivered by chunks so that long files never have to fit in memory.
 */
class AudioChunker {
    static final int TARGET_SAMPLE_RATE = 16000;

    interface Sink {
        /** return false to stop decoding */
        boolean onChunk(float[] samples, int count, long offsetMs, float progress) throws Exception;
    }

    private final String path;
    private final int chunkSamples;

    AudioChunker(String path, int chunkSeconds) {
        this.path = path;
        this.chunkSamples = chunkSeconds * TARGET_SAMPLE_RATE;
    }

    void decode(Sink sink) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        try {
            extractor.setDataSource(path);
            int trackIndex = -1;
            MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat candidate = extractor.getTrackFormat(i);
                String mime = candidate.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    trackIndex = i;
                    format = candidate;
                    break;
                }
            }
            if (trackIndex < 0) {
                throw new IOException("no audio track in " + path);
            }
            extractor.selectTrack(trackIndex);
            final long durationUs = format.containsKey(MediaFormat.KEY_DURATION) ? format.getLong(MediaFormat.KEY_DURATION) : 0;
            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();

            int sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);

            final float[] chunk = new float[chunkSamples];
            int chunkCount = 0;
            long producedSamples = 0;
            long chunkOffsetSamples = 0;
            // box filter resampling state
            double accumulator = 0;
            int accumulated = 0;
            double position = 0;
            final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inputDone = false;
            boolean outputDone = false;

            while (!outputDone) {
                if (!inputDone) {
                    int inputIndex = codec.dequeueInputBuffer(10000);
                    if (inputIndex >= 0) {
                        ByteBuffer inputBuffer = codec.getInputBuffer(inputIndex);
                        int size = extractor.readSampleData(inputBuffer, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(inputIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(inputIndex, 0, size, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }
                int outputIndex = codec.dequeueOutputBuffer(info, 10000);
                if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outputFormat = codec.getOutputFormat();
                    sampleRate = outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels = outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                } else if (outputIndex >= 0) {
                    ByteBuffer outputBuffer = codec.getOutputBuffer(outputIndex);
                    if (info.size > 0 && outputBuffer != null) {
                        outputBuffer.position(info.offset);
                        outputBuffer.limit(info.offset + info.size);
                        ShortBuffer shorts = outputBuffer.order(ByteOrder.nativeOrder()).asShortBuffer();
                        final double step = (double) sampleRate / TARGET_SAMPLE_RATE;
                        while (shorts.remaining() >= channels) {
                            float mono = 0;
                            for (int c = 0; c < channels; c++) {
                                mono += shorts.get() / 32768f;
                            }
                            accumulator += mono / channels;
                            accumulated++;
                            position += 1;
                            if (position >= step) {
                                position -= step;
                                chunk[(int) (producedSamples - chunkOffsetSamples)] = (float) (accumulator / accumulated);
                                accumulator = 0;
                                accumulated = 0;
                                producedSamples++;
                                if (producedSamples - chunkOffsetSamples == chunkSamples) {
                                    float progress = durationUs > 0 ? Math.min(1f, (float) ((double) producedSamples / TARGET_SAMPLE_RATE * 1000000 / durationUs)) : 0;
                                    if (!sink.onChunk(chunk, chunkSamples, chunkOffsetSamples * 1000 / TARGET_SAMPLE_RATE, progress)) {
                                        return;
                                    }
                                    chunkOffsetSamples = producedSamples;
                                    chunkCount++;
                                }
                            }
                        }
                    }
                    codec.releaseOutputBuffer(outputIndex, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true;
                    }
                }
            }
            final int remaining = (int) (producedSamples - chunkOffsetSamples);
            // whisper ignores clips shorter than 1s
            if (remaining > TARGET_SAMPLE_RATE / 2) {
                sink.onChunk(chunk, remaining, chunkOffsetSamples * 1000 / TARGET_SAMPLE_RATE, 1f);
            }
        } finally {
            if (codec != null) {
                try {
                    codec.stop();
                } catch (Exception ignored) {
                }
                codec.release();
            }
            extractor.release();
        }
    }
}
