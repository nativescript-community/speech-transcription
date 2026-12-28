#include <jni.h>
#include <atomic>
#include <string>
#include <vector>
#include "whisper.h"

namespace {

struct Handle {
    whisper_context *ctx = nullptr;
    std::atomic<bool> cancelled{false};
};

struct RunData {
    JNIEnv *env;
    jobject transcriber;
    jmethodID onSegment;
    jmethodID onChunkProgress;
    jlong offsetMs;
};

void newSegmentCallback(whisper_context *ctx, whisper_state *, int nNew, void *userData) {
    auto *data = static_cast<RunData *>(userData);
    const int total = whisper_full_n_segments(ctx);
    for (int i = total - nNew; i < total; i++) {
        // whisper timestamps are in 10ms units
        const jlong start = data->offsetMs + whisper_full_get_segment_t0(ctx, i) * 10;
        const jlong end = data->offsetMs + whisper_full_get_segment_t1(ctx, i) * 10;
        const char *text = whisper_full_get_segment_text(ctx, i);
        jstring jtext = data->env->NewStringUTF(text ? text : "");
        data->env->CallVoidMethod(data->transcriber, data->onSegment, start, end, jtext);
        data->env->DeleteLocalRef(jtext);
    }
}

void progressCallback(whisper_context *, whisper_state *, int progress, void *userData) {
    auto *data = static_cast<RunData *>(userData);
    data->env->CallVoidMethod(data->transcriber, data->onChunkProgress, static_cast<jint>(progress));
}

bool abortCallback(void *userData) {
    return static_cast<Handle *>(userData)->cancelled.load();
}

} // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_nativescript_speechtranscription_WhisperTranscriber_nativeInit(JNIEnv *env, jclass, jstring modelPath) {
    const char *path = env->GetStringUTFChars(modelPath, nullptr);
    whisper_context_params params = whisper_context_default_params();
    params.use_gpu = false;
    whisper_context *ctx = whisper_init_from_file_with_params(path, params);
    env->ReleaseStringUTFChars(modelPath, path);
    if (!ctx) {
        return 0;
    }
    auto *handle = new Handle();
    handle->ctx = ctx;
    return reinterpret_cast<jlong>(handle);
}

JNIEXPORT void JNICALL Java_com_nativescript_speechtranscription_WhisperTranscriber_nativeFree(JNIEnv *, jclass, jlong handlePtr) {
    auto *handle = reinterpret_cast<Handle *>(handlePtr);
    if (handle) {
        whisper_free(handle->ctx);
        delete handle;
    }
}

JNIEXPORT void JNICALL Java_com_nativescript_speechtranscription_WhisperTranscriber_nativeCancel(JNIEnv *, jclass, jlong handlePtr) {
    auto *handle = reinterpret_cast<Handle *>(handlePtr);
    if (handle) {
        handle->cancelled = true;
    }
}

/** returns 0 on success */
JNIEXPORT jint JNICALL Java_com_nativescript_speechtranscription_WhisperTranscriber_nativeRun(JNIEnv *env, jobject thiz, jlong handlePtr, jfloatArray samples, jint nSamples,
                                                                                               jstring language, jint threads, jlong offsetMs) {
    auto *handle = reinterpret_cast<Handle *>(handlePtr);
    jclass cls = env->GetObjectClass(thiz);
    RunData data{env, thiz, env->GetMethodID(cls, "onNativeSegment", "(JJLjava/lang/String;)V"), env->GetMethodID(cls, "onNativeChunkProgress", "(I)V"), offsetMs};

    const char *lang = env->GetStringUTFChars(language, nullptr);
    const std::string langCode(lang);
    env->ReleaseStringUTFChars(language, lang);

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.print_special = false;
    params.translate = false;
    params.n_threads = threads > 0 ? threads : 4;
    params.language = langCode.empty() ? "auto" : langCode.c_str();
    // `detect_language` would make whisper only detect the language and return without decoding: "auto" is enough
    params.detect_language = false;
    params.new_segment_callback = newSegmentCallback;
    params.new_segment_callback_user_data = &data;
    params.progress_callback = progressCallback;
    params.progress_callback_user_data = &data;
    params.abort_callback = abortCallback;
    params.abort_callback_user_data = handle;

    jfloat *pcm = env->GetFloatArrayElements(samples, nullptr);
    const int result = whisper_full(handle->ctx, params, pcm, nSamples);
    env->ReleaseFloatArrayElements(samples, pcm, JNI_ABORT);
    return result;
}

} // extern "C"
