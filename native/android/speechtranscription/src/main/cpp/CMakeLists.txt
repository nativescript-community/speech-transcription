cmake_minimum_required(VERSION 3.22.1)
project(speech_transcription)

set(CMAKE_CXX_STANDARD 17)

# whisper.cpp / ggml options: cpu only, no openmp (would need to ship libomp), nothing but the library
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)

add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../../../../../whisper.cpp whisper.build)

add_library(speech_transcription SHARED whisper_jni.cpp)
target_link_libraries(speech_transcription whisper log android)
# 16 KB page size, required for Android 15+ devices
target_link_options(speech_transcription PRIVATE -Wl,-z,max-page-size=16384)
