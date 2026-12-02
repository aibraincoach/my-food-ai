# Dictation microphone level

The shared VoiceRecorder now shows microphone startup and five live input bars while recording. Tap starts and stops as before; hold-to-talk was not added. The bars use existing muted/text tokens, and reduced motion removes their colour transition. The PM adopted the two EN/JA labels on Dec 2; the Japanese is awaiting the reviewer's double-read, not native review.

The analyser sits alongside the existing AudioWorklet on the same microphone source. Its 512-sample time-domain RMS updates the meter on animation frames. Cleanup cancels the frame and disconnects the analyser/source, stops owned tracks and closes the context. The worklet, WAV encoder, transcription request and upload limits are unchanged.

The adopted silence floor is −50 dBFS RMS, `10 ** (-50 / 20)` (approximately 0.0031623). The final silence decision examines captured PCM in 128-sample windows, independent of animation frames. A background/throttled UI cannot discard a valid recording just because no frame saw its signal. If no captured window exceeds the floor, the existing localized `noAudioRecorded` error appears and no `/api/transcribe` request is sent. This fixed threshold is not evidence of accuracy with physical microphones or quiet human speech.

`src/lib/meta/transcribe.ts` still sends model `muse-voice-transcribe-1.0`, `audioEncoding: WAV` and `mode: PUSH_TO_TALK`, with no language field. Language selection therefore remains the transcription service's behavior; changing that belongs with #1219.

Focused checks:

```sh
node --import ./scripts/lib/server-only.mjs --import tsx --test --test-concurrency=1 tests/audio-level.test.mjs tests/voice-recorder-level.test.mjs tests/voice-submit-lifecycle.test.mjs tests/voice-size.test.mjs tests/transcribe-retry.test.mjs
```

The recorder tests load the real component with controlled browser APIs: tone/rest, silence before upload, EN/JA labels, starting/sending states, transcript delivery and stop/unmount cleanup. The existing composer tests check typed+spoken caption preservation and submit fencing on phone/desktop capture and the drink sheet. These are not physical-device or full-app browser proof. `transcribe-access.test.mjs` additionally requires the owned disposable app/DB and synthetic accounts; do not run it as a standalone offline unit test.
