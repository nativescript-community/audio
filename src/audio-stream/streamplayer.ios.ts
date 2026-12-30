import { Utils } from '@nativescript/core';
import { LoadOptions, StreamPlayerBase, StreamPlayerOptions, StreamSource, createError, gainToVolume } from './streamplayer-common';
export * from './streamplayer-common';

const TIMESCALE = 1000;

function toSeconds(time: CMTime): number {
    const seconds = CMTimeGetSeconds(time);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function toUrl(url: string): NSURL {
    return url.indexOf('://') === -1 ? NSURL.fileURLWithPath(url) : NSURL.URLWithString(url);
}

/**
 * Streaming player on AVQueuePlayer. Plays progressive files, HLS and local files, with per item request headers, a queued next item for gapless playback, interruption and route change handling.
 * @platform ios
 */
export class StreamPlayer extends StreamPlayerBase {
    private player: AVQueuePlayer;
    private ids = new WeakMap<AVPlayerItem, string>();
    private currentItem?: AVPlayerItem;
    private observers: any[] = [];
    private hasItem = false;
    private sessionPrepared = false;

    constructor(options: StreamPlayerOptions = {}) {
        super(options);
        this.player = AVQueuePlayer.alloc().init();
        this.player.automaticallyWaitsToMinimizeStalling = true;
        this.observe(AVPlayerItemDidPlayToEndTimeNotification, (notification: NSNotification) => this.onItemEnded(notification.object as AVPlayerItem));
        this.observe(AVPlayerItemFailedToPlayToEndTimeNotification, (notification: NSNotification) => {
            const error = notification.userInfo?.objectForKey(AVPlayerItemFailedToPlayToEndTimeErrorKey) as NSError | undefined;
            this.fail(error);
        });
        this.observe(AVAudioSessionInterruptionNotification, (notification: NSNotification) => this.onInterruption(notification));
        if (options.pauseWhenNoisy !== false) {
            this.observe(AVAudioSessionRouteChangeNotification, (notification: NSNotification) => this.onRouteChange(notification));
        }
    }

    get positionMs() {
        return this.player ? toSeconds(this.player.currentTime()) * 1000 : 0;
    }

    get durationMs() {
        const item = this.player?.currentItem;
        return item ? toSeconds(item.duration) * 1000 : 0;
    }

    get bufferedMs() {
        const ranges = this.player?.currentItem?.loadedTimeRanges;
        if (!ranges?.count) {
            return this.positionMs;
        }
        const range = (ranges.objectAtIndex(0) as NSValue).CMTimeRangeValue;
        return (toSeconds(range.start) + toSeconds(range.duration)) * 1000;
    }

    async load(source: StreamSource, options: LoadOptions = {}) {
        this.prepareSession();
        this.hasItem = true;
        this._state = 'idle';
        this.player.removeAllItems();
        const item = this.createItem(source);
        this.player.insertItemAfterItem(item, null);
        this.currentItem = item;
        this.setState('loading');
        if (options.startAtMs) {
            await this.seekTo(options.startAtMs);
        }
        if (options.autoPlay !== false) {
            this.player.play();
        }
    }

    async preloadNext(source: StreamSource) {
        this.clearNext();
        if (this.hasItem) {
            this.player.insertItemAfterItem(this.createItem(source), null);
        }
    }

    clearNext() {
        const items = this.player.items();
        for (let index = items.count - 1; index > 0; index--) {
            this.player.removeItem(items.objectAtIndex(index) as AVPlayerItem);
        }
    }

    async play() {
        this.prepareSession();
        const item = this.player.currentItem;
        if (item && this._state === 'ended') {
            await this.seekTo(0);
        }
        this.player.play();
    }

    async pause() {
        this.player.pause();
        this.refreshState();
    }

    async stop() {
        this.hasItem = false;
        this.player.pause();
        this.player.removeAllItems();
        this.currentItem = undefined;
        this.setState('idle');
    }

    seekTo(positionMs: number): Promise<void> {
        return new Promise((resolve) => {
            const target = CMTimeMakeWithSeconds(positionMs / 1000, TIMESCALE);
            this.player.seekToTimeToleranceBeforeToleranceAfterCompletionHandler(target, kCMTimeZero, kCMTimeZero, () => {
                this.emitProgress();
                resolve();
            });
        });
    }

    setVolume(volume: number) {
        this.player.volume = volume;
    }

    setSpeed(speed: number) {
        this.player.defaultRate = speed;
        if (this._state === 'playing') {
            this.player.rate = speed;
        }
    }

    setReplayGain(gainDb: number) {
        this.player.volume = gainToVolume(gainDb);
    }

    async dispose() {
        this.stopTicker();
        this.observers.forEach((observer) => NSNotificationCenter.defaultCenter.removeObserver(observer));
        this.observers = [];
        this.player.pause();
        this.player.removeAllItems();
        this.player = undefined;
    }

    protected onTick() {
        this.checkTransition();
        this.emitProgress();
    }

    private observe(name: string, callback: (notification: NSNotification) => void) {
        this.observers.push(NSNotificationCenter.defaultCenter.addObserverForNameObjectQueueUsingBlock(name, null, NSOperationQueue.mainQueue, callback));
    }

    private prepareSession() {
        if (this.sessionPrepared) {
            return;
        }
        this.sessionPrepared = true;
        const session = AVAudioSession.sharedInstance();
        session.setCategoryModeRouteSharingPolicyOptionsError(AVAudioSessionCategoryPlayback, AVAudioSessionModeDefault, AVAudioSessionRouteSharingPolicy.LongFormAudio, 0 as AVAudioSessionCategoryOptions);
        session.setActiveError(true);
    }

    private createItem(source: StreamSource): AVPlayerItem {
        const options: any = source.headers && Object.keys(source.headers).length ? { AVURLAssetHTTPHeaderFieldsKey: source.headers } : null;
        const asset = AVURLAsset.URLAssetWithURLOptions(toUrl(source.url), options);
        const item = AVPlayerItem.playerItemWithAsset(asset);
        this.ids.set(item, source.id ?? source.url);
        return item;
    }

    /** The queue advances by itself at the end of an item: the change is seen on the next tick or at the end notification, whichever comes first. */
    private checkTransition() {
        const item = this.player?.currentItem;
        if (item && item !== this.currentItem) {
            this.currentItem = item;
            this.emitItemChanged(this.ids.get(item), 'auto');
        }
        if (item?.status === AVPlayerItemStatus.Failed) {
            this.fail(item.error);
            return;
        }
        this.refreshState();
    }

    private refreshState() {
        if (!this.player || this._state === 'error' || !this.hasItem) {
            return;
        }
        const item = this.player.currentItem;
        if (!item) {
            return;
        }
        switch (this.player.timeControlStatus) {
            case AVPlayerTimeControlStatus.Playing:
                this.setState('playing');
                break;
            case AVPlayerTimeControlStatus.WaitingToPlayAtSpecifiedRate:
                this.setState('buffering');
                break;
            default:
                this.setState(item.status === AVPlayerItemStatus.ReadyToPlay || this._state === 'paused' || this._state === 'playing' ? 'paused' : 'loading');
        }
    }

    private onItemEnded(item: AVPlayerItem) {
        const hasNext = this.player.items().count > 1;
        if (hasNext) {
            // AVQueuePlayer moves on by itself
            this.checkTransition();
            return;
        }
        this.setState('ended');
        this.emitEnded();
    }

    private onInterruption(notification: NSNotification) {
        const info = notification.userInfo;
        const type = info?.objectForKey(AVAudioSessionInterruptionTypeKey) as number;
        if (type === AVAudioSessionInterruptionType.Began) {
            this.player.pause();
            this.refreshState();
        } else if (type === AVAudioSessionInterruptionType.Ended) {
            const flags = info?.objectForKey(AVAudioSessionInterruptionOptionKey) as number;
            if (flags & AVAudioSessionInterruptionOptions.ShouldResume) {
                this.player.play();
            }
        }
    }

    private onRouteChange(notification: NSNotification) {
        const reason = notification.userInfo?.objectForKey(AVAudioSessionRouteChangeReasonKey) as number;
        if (reason === AVAudioSessionRouteChangeReason.OldDeviceUnavailable) {
            this.player.pause();
            this.refreshState();
        }
    }

    private fail(error?: NSError) {
        const message = error?.localizedDescription ?? 'Playback failed';
        const code = error?.code;
        const domain = error?.domain;
        if (domain === NSURLErrorDomain) {
            this.emitError(createError(code === -1013 || code === -1012 ? 'auth' : 'network', message, code));
        } else if (code === -11828 || code === -11800) {
            this.emitError(createError('unsupported', message, code));
        } else {
            this.emitError(createError('decode', message, code));
        }
    }
}
