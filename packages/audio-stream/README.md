# @nativescript-community/audio-stream

A streaming audio player for music apps: **Media3 ExoPlayer** on Android, **AVQueuePlayer** on iOS.

It lives in its own package, next to [`@nativescript-community/audio`](../audio), because it pulls in Media3 (ExoPlayer, HLS, DASH, OkHttp data source), which is a big dependency that recorder / small-player users do not need. Use `audio` to record and play short sounds, `audio-stream` to stream and queue music.

## Installation

```bash
ns plugin add @nativescript-community/audio-stream
```

Android adds the `WAKE_LOCK` permission (the player keeps the cpu and wifi awake while playing with the screen off) and the Media3 dependencies (`media3Version` gradle property overrides the default `1.8.0`).

## Features

- progressive, HLS (and DASH on Android), `file://`, `content://` and absolute path sources
- per item request headers; optional okhttp `Call.Factory` (Android) to share the `@nativescript-community/https` client and cache
- one preloaded next item for **gapless** playback (`itemChanged` with `reason: 'auto'`)
- audio focus / interruption handling and pause when headphones are unplugged
- volume, speed and replay gain

## Usage

```ts
import { StreamPlayer, StreamPlayerEvents } from '@nativescript-community/audio-stream';

const player = new StreamPlayer({ okHttpClient /* Android, optional */ });
player.on(StreamPlayerEvents.itemChanged, ({ id, reason }) => console.log('now playing', id, reason)); // reason 'auto' = gapless handover
await player.load({ id: 'a', url: 'https://example.com/a.m3u8', headers: { Authorization: 'Bearer ...' } });
await player.preloadNext({ id: 'b', url: 'file:///sdcard/Music/b.flac' });
```

## API

| Method                                               | Description                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| _load(source, options?)_: `Promise<void>`            | Replace the queue with one item (`autoPlay` default true, `startAtMs`). |
| _preloadNext(source)_ / _clearNext()_                | Queue (or drop) the item that follows the current one without a gap.    |
| _play()_ / _pause()_ / _stop()_ / _seekTo(ms)_       | Transport.                                                              |
| _setVolume(v)_ / _setSpeed(s)_ / _setReplayGain(dB)_ | Output controls.                                                        |
| _positionMs_ / _durationMs_ / _bufferedMs_           | Read only position info.                                                |
| _dispose()_: `Promise<void>`                         | Release the native player.                                              |

Events: `state` (`idle | loading | buffering | paused | playing | ended | error`), `progress`, `itemChanged`, `ended`, `error` (with a `kind`: `network | auth | decode | unsupported | unknown`).

## Android note

The Media3 `Player.Listener` proxy does not receive callbacks in some NativeScript runtimes (quickjs), so the player polls the native player every 150 ms for state, item and error changes instead.

## License

Apache-2.0
