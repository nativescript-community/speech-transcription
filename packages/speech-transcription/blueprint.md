{{ load:../../tools/readme/edit-warning.md }}
{{ template:title }}
{{ template:badges }}
{{ template:description }}

{{ template:toc }}

## Installation
Run the following command from the root of your project:

`ns plugin add {{ pkg.name }}`

## Engines

| | Engine | Notes |
|---|---|---|
| Android | [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | offline, you provide a `ggml` model file (`modelPath`). Audio is decoded with `MediaCodec` (mp3, aac, m4a, ogg, flac, wav...) |
| iOS | Apple Speech (`SFSpeechURLRecognitionRequest`) | on-device, no model to ship. Needs `NSSpeechRecognitionUsageDescription` in `Info.plist` |

## Usage

```ts
import { requestPermission, transcribe } from '@nativescript-community/speech-transcription';

await requestPermission();
const task = transcribe(audioPath, {
    language: 'fr',
    modelPath, // Android only
    onSegment: (segment) => console.log(segment.startMs, segment.endMs, segment.text),
    onProgress: (progress) => console.log(Math.round(progress * 100) + '%')
});
// task.cancel();
const segments = await task.promise;
```

`transcribe` runs in the background (a native thread), segments are delivered **while** the file is processed, the callbacks are called on the main thread.

## API
{{ load:../../tools/readme/demos-and-development.md }}
{{ load:../../tools/readme/questions.md }}
