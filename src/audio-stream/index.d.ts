import { LoadOptions, StreamPlayerBase, StreamPlayerOptions, StreamSource } from './streamplayer-common';

export * from './streamplayer-common';

/**
 * Streaming player: Media3 ExoPlayer on Android, AVQueuePlayer on iOS. Plays progressive files, HLS (and DASH on Android), local files, with per item request headers, a queued next item for gapless playback, audio focus / interruption and noisy handling.
 * Events (`on(StreamPlayerEvents.x, ...)`): `state`, `progress`, `itemChanged`, `ended`, `error`.
 */
export declare class StreamPlayer extends StreamPlayerBase {
    constructor(options?: StreamPlayerOptions);
    readonly positionMs: number;
    readonly durationMs: number;
    readonly bufferedMs: number;
    load(source: StreamSource, options?: LoadOptions): Promise<void>;
    preloadNext(source: StreamSource): Promise<void>;
    clearNext(): void;
    play(): Promise<void>;
    pause(): Promise<void>;
    stop(): Promise<void>;
    seekTo(positionMs: number): Promise<void>;
    setVolume(volume: number): void;
    setSpeed(speed: number): void;
    setReplayGain(gainDb: number): void;
    dispose(): Promise<void>;
}
