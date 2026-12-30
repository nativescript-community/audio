import { EventData, Observable } from '@nativescript/core';

export type StreamPlayerState = 'idle' | 'loading' | 'buffering' | 'paused' | 'playing' | 'ended' | 'error';
export type StreamKind = 'progressive' | 'hls' | 'dash';
export type StreamPlayerErrorKind = 'network' | 'auth' | 'decode' | 'unsupported' | 'unknown';

export interface StreamSource {
    /** Identifies the item in `itemChanged`; defaults to the url. */
    id?: string;
    /** A remote url, a `file://` url, a `content://` uri (Android) or an absolute file path. */
    url: string;
    /** Sent with every request made for this item: user agent, authorization... */
    headers?: Record<string, string>;
    /** Decides the media source on Android; autodetected from the url (`.m3u8`) when missing. */
    kind?: StreamKind;
}

export interface LoadOptions {
    /** Start playing as soon as it is ready. Default true. */
    autoPlay?: boolean;
    startAtMs?: number;
}

export interface StreamPlayerOptions {
    /** Android: an `okhttp3.Call.Factory` (for example the client of `@nativescript-community/https`), so the player shares its connections, cache and interceptors. */
    okHttpClient?: any;
    /** Android: request and release audio focus by itself. Default true. */
    handleAudioFocus?: boolean;
    /** Pause when headphones are unplugged or the bluetooth route goes away. Default true. */
    pauseWhenNoisy?: boolean;
    /** Period of the `progress` event while playing. Default 250. */
    progressIntervalMs?: number;
}

export interface StateEventData extends EventData {
    state: StreamPlayerState;
}

export interface ProgressEventData extends EventData {
    positionMs: number;
    durationMs: number;
    bufferedMs: number;
}

export interface ItemChangedEventData extends EventData {
    /** `id` of the item now playing, `undefined` when the queue is empty. */
    id?: string;
    /** `auto`: the previous item finished and the preloaded one followed without a gap. */
    reason: 'auto' | 'seek' | 'repeat' | 'other';
}

export interface StreamPlayerError extends Error {
    kind: StreamPlayerErrorKind;
    /** Native error code or HTTP status when known. */
    code?: number | string;
}

export interface ErrorEventData extends EventData {
    error: StreamPlayerError;
}

export const StreamPlayerEvents = {
    state: 'state',
    progress: 'progress',
    itemChanged: 'itemChanged',
    ended: 'ended',
    error: 'error'
} as const;

export function createError(kind: StreamPlayerErrorKind, message: string, code?: number | string): StreamPlayerError {
    const error = new Error(message) as StreamPlayerError;
    error.kind = kind;
    error.code = code;
    return error;
}

export function streamKindOf(source: StreamSource): StreamKind {
    if (source.kind) {
        return source.kind;
    }
    return /\.m3u8(\?|$)/i.test(source.url) ? 'hls' : /\.mpd(\?|$)/i.test(source.url) ? 'dash' : 'progressive';
}

/** ReplayGain in dB to a linear volume. Players cannot amplify, so a positive gain is capped at 1. */
export function gainToVolume(gainDb: number): number {
    return Math.min(1, Math.pow(10, gainDb / 20));
}

export abstract class StreamPlayerBase extends Observable {
    protected _state: StreamPlayerState = 'idle';
    private ticker?: ReturnType<typeof setInterval>;
    protected readonly progressIntervalMs: number;

    constructor(protected readonly options: StreamPlayerOptions = {}) {
        super();
        this.progressIntervalMs = options.progressIntervalMs ?? 250;
    }

    get state(): StreamPlayerState {
        return this._state;
    }

    abstract get positionMs(): number;
    abstract get durationMs(): number;
    abstract get bufferedMs(): number;
    abstract load(source: StreamSource, options?: LoadOptions): Promise<void>;
    /** Queues the item after the current one: when the current ends, it starts without a gap. Replaces an item queued before. */
    abstract preloadNext(source: StreamSource): Promise<void>;
    abstract clearNext(): void;
    abstract play(): Promise<void>;
    abstract pause(): Promise<void>;
    abstract stop(): Promise<void>;
    abstract seekTo(positionMs: number): Promise<void>;
    abstract setVolume(volume: number): void;
    abstract setSpeed(speed: number): void;
    /** ReplayGain: attenuates by `gainDb` (negative) through the volume. */
    abstract setReplayGain(gainDb: number): void;
    abstract dispose(): Promise<void>;

    protected setState(state: StreamPlayerState) {
        if (state === this._state) {
            return;
        }
        this._state = state;
        this.notify<StateEventData>({ eventName: StreamPlayerEvents.state, object: this, state });
        if (state === 'playing') {
            this.startTicker();
        } else {
            this.stopTicker();
            this.emitProgress();
        }
    }

    protected emitProgress() {
        this.notify<ProgressEventData>({ eventName: StreamPlayerEvents.progress, object: this, positionMs: this.positionMs, durationMs: this.durationMs, bufferedMs: this.bufferedMs });
    }

    protected emitError(error: StreamPlayerError) {
        this._state = 'error';
        this.stopTicker();
        this.notify<ErrorEventData>({ eventName: StreamPlayerEvents.error, object: this, error });
        this.notify<StateEventData>({ eventName: StreamPlayerEvents.state, object: this, state: 'error' });
    }

    protected emitEnded() {
        this.notify({ eventName: StreamPlayerEvents.ended, object: this });
    }

    protected emitItemChanged(id: string | undefined, reason: ItemChangedEventData['reason']) {
        this.notify<ItemChangedEventData>({ eventName: StreamPlayerEvents.itemChanged, object: this, id, reason });
    }

    protected startTicker() {
        if (!this.ticker) {
            this.ticker = setInterval(() => this.onTick(), this.progressIntervalMs);
        }
    }

    protected stopTicker() {
        if (this.ticker) {
            clearInterval(this.ticker);
            this.ticker = undefined;
        }
    }

    protected onTick() {
        this.emitProgress();
    }
}
