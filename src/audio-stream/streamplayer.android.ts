import { Utils } from '@nativescript/core';
import { LoadOptions, StreamPlayerBase, StreamPlayerOptions, StreamSource, createError, streamKindOf, gainToVolume } from './streamplayer-common';
export * from './streamplayer-common';

// Media3 has no typings in @nativescript/types-android: the native objects are used loosely, nothing else is
declare const androidx: any;

const STATE_IDLE = 1;
const STATE_BUFFERING = 2;
const STATE_READY = 3;
const STATE_ENDED = 4;
const USAGE_MEDIA = 1;
const AUDIO_CONTENT_TYPE_MUSIC = 2;
const WAKE_MODE_NETWORK = 2;
const TRANSITION_REPEAT = 0;
const TRANSITION_AUTO = 1;
const TRANSITION_SEEK = 2;
const ERROR_IO_NETWORK_CONNECTION_FAILED = 2001;
const ERROR_IO_NETWORK_CONNECTION_TIMEOUT = 2002;
const ERROR_IO_BAD_HTTP_STATUS = 2004;
const ERROR_IO_FILE_NOT_FOUND = 2005;
const WATCH_INTERVAL_MS = 150;

function isUnset(value: number) {
    return value === undefined || value === null || value < 0 || value > 1e15;
}

function toJavaMap(headers?: Record<string, string>) {
    const map = new java.util.HashMap<string, string>();
    for (const key of Object.keys(headers ?? {})) {
        map.put(key, headers[key]);
    }
    return map;
}

/**
 * Streaming player on Media3 ExoPlayer. Plays progressive files, HLS (fMP4 FLAC included) and DASH, local files and content uris, with per item request headers, a preloaded next item for gapless playback, audio focus and noisy handling.
 * @platform android
 */
export class StreamPlayer extends StreamPlayerBase {
    private player: any;
    private hasItem = false;
    private watcher?: ReturnType<typeof setInterval>;
    private lastItemId?: string;
    private endedReported = false;
    private errorReported = false;

    constructor(options: StreamPlayerOptions = {}) {
        super(options);
        const media3 = androidx.media3;
        const context = Utils.android.getApplicationContext();
        const attributes = new media3.common.AudioAttributes.Builder().setUsage(USAGE_MEDIA).setContentType(AUDIO_CONTENT_TYPE_MUSIC).build();
        this.player = new media3.exoplayer.ExoPlayer.Builder(context)
            .setAudioAttributes(attributes, options.handleAudioFocus !== false)
            .setHandleAudioBecomingNoisy(options.pauseWhenNoisy !== false)
            .setWakeMode(WAKE_MODE_NETWORK)
            .build();
    }

    get positionMs() {
        return this.player ? this.player.getCurrentPosition() : 0;
    }

    get durationMs() {
        const duration = this.player ? this.player.getDuration() : 0;
        return isUnset(duration) ? 0 : duration;
    }

    get bufferedMs() {
        return this.player ? this.player.getBufferedPosition() : 0;
    }

    async load(source: StreamSource, options: { autoPlay?: boolean; startAtMs?: number } = {}) {
        this.hasItem = true;
        this._state = 'idle';
        this.lastItemId = source.id ?? source.url;
        this.endedReported = false;
        this.errorReported = false;
        this.player.setMediaSource(this.createMediaSource(source), options.startAtMs ?? 0);
        this.player.setPlayWhenReady(options.autoPlay !== false);
        this.player.prepare();
        this.setState('loading');
        this.startWatching();
    }

    async preloadNext(source: StreamSource) {
        this.clearNext();
        if (this.hasItem) {
            this.player.addMediaSource(this.createMediaSource(source));
        }
    }

    clearNext() {
        const count = this.player.getMediaItemCount();
        const current = this.player.getCurrentMediaItemIndex();
        if (count > current + 1) {
            this.player.removeMediaItems(current + 1, count);
        }
    }

    async play() {
        this.player.setPlayWhenReady(true);
        if (this.player.getPlaybackState() === STATE_ENDED) {
            this.player.seekTo(0);
        }
    }

    async pause() {
        this.player.setPlayWhenReady(false);
    }

    async stop() {
        this.hasItem = false;
        this.stopWatching();
        this.lastItemId = undefined;
        this.player.stop();
        this.player.clearMediaItems();
        this.setState('idle');
    }

    async seekTo(positionMs: number) {
        this.player.seekTo(positionMs);
        this.emitProgress();
    }

    setVolume(volume: number) {
        this.player.setVolume(volume);
    }

    setSpeed(speed: number) {
        this.player.setPlaybackSpeed(speed);
    }

    setReplayGain(gainDb: number) {
        this.player.setVolume(gainToVolume(gainDb));
    }

    async dispose() {
        this.stopTicker();
        this.stopWatching();
        this.player?.release();
        this.player = undefined;
        this.hasItem = false;
    }

    private createMediaSource(source: StreamSource) {
        const media3 = androidx.media3;
        const context = Utils.android.getApplicationContext();
        const properties = toJavaMap(source.headers);
        const httpFactory = this.options.okHttpClient ? new media3.datasource.okhttp.OkHttpDataSource.Factory(this.options.okHttpClient) : new media3.datasource.DefaultHttpDataSource.Factory();
        httpFactory.setDefaultRequestProperties(properties);
        // DefaultDataSource routes file, content and asset uris itself and hands http(s) to the factory above
        const dataSourceFactory = new media3.datasource.DefaultDataSource.Factory(context, httpFactory);
        const uri = source.url.startsWith('/') ? 'file://' + source.url : source.url;
        const item = new media3.common.MediaItem.Builder().setUri(uri).setMediaId(source.id ?? source.url).build();
        switch (streamKindOf(source)) {
            case 'hls':
                return new media3.exoplayer.hls.HlsMediaSource.Factory(dataSourceFactory).createMediaSource(item);
            case 'dash':
                return new media3.exoplayer.dash.DashMediaSource.Factory(dataSourceFactory).createMediaSource(item);
            default:
                return new media3.exoplayer.source.ProgressiveMediaSource.Factory(dataSourceFactory).createMediaSource(item);
        }
    }

    /**
     * The Media3 `Player.Listener` proxy never receives its callbacks under the NativeScript runtime, so the player is observed
     * instead: state, item transitions (the preloaded next item taking over is the gapless case), the end of the queue and errors.
     */
    private startWatching() {
        if (!this.watcher) {
            this.watcher = setInterval(() => this.watch(), WATCH_INTERVAL_MS);
        }
    }

    private stopWatching() {
        if (this.watcher) {
            clearInterval(this.watcher);
            this.watcher = undefined;
        }
    }

    private watch() {
        if (!this.player || !this.hasItem) {
            return;
        }
        const failure = this.player.getPlayerError();
        if (failure) {
            if (!this.errorReported) {
                this.errorReported = true;
                this.onPlayerError(failure);
            }
            return;
        }
        const current = this.player.getCurrentMediaItem();
        const id = current ? String(current.mediaId) : undefined;
        if (id && id !== this.lastItemId) {
            this.lastItemId = id;
            this.endedReported = false;
            this.onMediaItemTransition(current, TRANSITION_AUTO);
        }
        if (this.player.getPlaybackState() === STATE_ENDED) {
            if (!this.endedReported) {
                this.endedReported = true;
                this.setState('ended');
                this.emitEnded();
            }
            return;
        }
        this.refreshState();
    }

    private refreshState() {
        if (!this.player || this._state === 'error') {
            return;
        }
        switch (this.player.getPlaybackState()) {
            case STATE_IDLE:
                this.setState(this.hasItem ? 'loading' : 'idle');
                break;
            case STATE_BUFFERING:
                this.setState('buffering');
                break;
            case STATE_READY:
                this.setState(this.player.getPlayWhenReady() ? 'playing' : 'paused');
                break;
        }
    }

    private onMediaItemTransition(mediaItem: any, reason: number) {
        const id = mediaItem ? String(mediaItem.mediaId) : undefined;
        if (reason === TRANSITION_AUTO) {
            // the item that just ended is no use any more
            const index = this.player.getCurrentMediaItemIndex();
            if (index > 0) {
                this.player.removeMediaItems(0, index);
            }
        }
        this.emitItemChanged(id, reason === TRANSITION_AUTO ? 'auto' : reason === TRANSITION_SEEK ? 'seek' : reason === TRANSITION_REPEAT ? 'repeat' : 'other');
    }

    private onPlayerError(error: any) {
        const code = error.errorCode as number;
        const message = `${error.getErrorCodeName()}: ${error.getMessage()}`;
        if (code === ERROR_IO_NETWORK_CONNECTION_FAILED || code === ERROR_IO_NETWORK_CONNECTION_TIMEOUT) {
            this.emitError(createError('network', message, code));
        } else if (code === ERROR_IO_BAD_HTTP_STATUS) {
            const status = Number(error.getCause()?.responseCode);
            this.emitError(createError(status === 401 || status === 403 ? 'auth' : 'network', message, Number.isFinite(status) ? status : code));
        } else if (code === ERROR_IO_FILE_NOT_FOUND) {
            this.emitError(createError('unsupported', message, code));
        } else if (code >= 3000 && code < 4000) {
            this.emitError(createError('unsupported', message, code));
        } else if (code >= 4000 && code < 5000) {
            this.emitError(createError('decode', message, code));
        } else {
            this.emitError(createError('unknown', message, code));
        }
    }
}
