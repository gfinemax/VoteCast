// A local file overlays one published screen. Never put blob URLs in the
// shared program, public storage or the meeting's saved rundown.
export const videoChannel = 'votecast:local-video:1';

// File pickers can be switched to "All files" even with an accept filter.
export function isVideoFile(file) {
    return /^video\//i.test(file.type) || (!/^audio\//i.test(file.type)
        && /\.(mp4|webm|mov|m4v|avi|mkv|wmv|mpg|mpeg|flv|3gp|ogv|mts|m2ts)$/i.test(file.name));
}

export const videoFileHint = '동영상은 업로드할 수 없습니다. 총회 운영의 다음 송출 준비 → 동영상 불러오기를 이용하세요.';

export function screenKey(program) {
    return JSON.stringify([program.kind, program.id, program.sentAt, program.page]);
}

export function playbackTime(frame, duration, now = Date.now()) {
    const elapsed = frame.paused ? 0 : Math.max(0, now - frame.at) / 1000;
    return Math.min(duration, frame.time + elapsed * frame.rate);
}

// A clock tick should update a playing video, not rerender the desk, the next
// PDF, or the projector. New viewers (e.g. the enlarged monitor) get the latest
// clock immediately. Only local React consumers ever see the watch function.
export function createLocalDisplay(show) {
    let current, listeners;
    return frame => {
        if (!frame) {
            current = null;
            listeners = null;
            show(null);
            return;
        }
        const same = current && current.src === frame.src && current.key === frame.key && current.kind === frame.kind;
        const previous = current;
        current = frame;
        if (frame.kind !== 'local-video') {
            if (!same || previous.page !== frame.page) show(frame);
            return;
        }
        if (same && previous.ended === frame.ended) {
            for (const update of listeners) update(frame);
            return;
        }
        const group = new Set();
        listeners = group;
        show({...frame, watch(update) {
            group.add(update);
            update(group === listeners ? current : frame);
            return ()=>group.delete(update);
        }});
    };
}

// Seek on operator commands, startup and large discontinuities only. Seeking
// forces a decoder to go back to a keyframe, which may visibly stall playback.
export function alignVideo(video, frame, now = Date.now(), recovery = {}) {
    if (Number.isNaN(video.duration)) return;
    const target = playbackTime(frame, video.duration, now);
    const drift = target - video.currentTime;
    const gap = Math.abs(drift);
    const stopped = frame.paused || frame.ended || target >= video.duration;
    if (stopped && !video.paused) video.pause();
    if (frame.ended) {
        if (!video.ended && gap > 0.001) video.currentTime = target;
        return;
    }
    const direct = frame.seek || stopped;
    // Allow one immediate correction after a stall. Only an automatic jump
    // starts the cooldown; an operator seek always takes precedence.
    const limit = video.paused ? 0.1 : now < recovery.until ? 1 : 0.45;
    let rate = frame.rate;
    if (direct ? gap > 0.02 : gap > limit && !video.seeking) {
        if (!direct && !video.paused) recovery.until = now + 2500;
        video.currentTime = target;
    } else if (!direct && !video.seeking && gap > 0.08) {
        // A small fixed correction avoids changing the playback rate every tick.
        const correction = gap > 0.3 ? 0.1 : gap > 0.15 ? 0.06 : 0.03;
        rate = Math.max(0.0625,Math.min(16,rate * (1 + Math.sign(drift) * correction)));
    }
    if (Math.abs(video.playbackRate - rate) > 0.001) video.playbackRate = rate;
    if (!stopped && video.paused) return video.play();
}

// The desk player owns the sound and the clock. Each window decodes the same
// local file, so a second projector never adds another audio track.
export function connectVideoDesk(channel, key, { show, ready, error, opening, started }) {
    let video, material, label, lastReply = null, pending, buffering, checking = false;
    // Keep sending the last frame on the normal heartbeat until the operator cuts away.
    const events = ['playing', 'pause', 'waiting', 'seeked', 'ratechange', 'ended'];

    function sync(event) {
        if (material) {
            const {kind,src,page} = material;
            channel.postMessage({ kind, key, src, page });
            show({ ...material, key });
            return;
        }
        if (!video) return;
        const frame = {
            kind: 'local-video', key, src: video.src,
            ended: video.ended, seek: event?.type === 'seeked',
            paused: video.ended || video.paused || video.readyState < 3,
            time: video.currentTime, rate: video.playbackRate, at: Date.now()
        };
        channel.postMessage(frame);
        show({ ...frame, label });
    }

    function mediaChanged(event) {
        clearTimeout(buffering);
        buffering = null;
        // A transient buffer underrun on the desk need not stop an already
        // smooth projector. Explicit pause, seek and end are never delayed.
        if (event.type==='waiting' && !video.paused) {
            buffering = setTimeout(()=>{
                buffering = null;
                sync();
            },180);
        } else sync(event);
    }

    function cancelOpen() {
        if (!pending) return;
        clearTimeout(pending.timer);
        pending = null;
        opening?.(false);
    }

    function release() {
        material = null;
        if (!video) return;
        clearTimeout(buffering);
        buffering = null;
        for (const event of events) video.removeEventListener(event, mediaChanged);
        video.removeEventListener('error', stop);
        video.pause();
        video = null;
    }

    function stop() {
        cancelOpen();
        if (!video && !material) return;
        channel.postMessage({ kind: 'stop', key, src: (video || material).src });
        release();
        show(null);
    }

    function tick() {
        if (lastReply !== null && Date.now() - lastReply > 5000) {
            lastReply = null;
            ready(false);
            if (video || material) {
                stop();
                error('이 PC의 송출창 연결이 끊겨 로컬 송출을 종료했습니다.');
            }
        }
        if (buffering) return;
        if (video || material) sync();
        else channel.postMessage({ kind: 'check', key });
    }

    channel.onmessage = ({ data }) => {
        if (data?.key !== key) return;
        if (data.kind === 'ready') {
            const changed = checking || lastReply === null;
            lastReply = Date.now();
            checking = false;
            if (changed) ready(true);
            if (pending) {
                const { begin } = pending;
                cancelOpen();
                begin();
            } else if (data.join && (video || material)) sync();
        } else if (data.kind === 'leaving') {
            // Check for other windows before opening a replacement.
            checking = true;
            ready(false);
            channel.postMessage({ kind: 'check', key });
        } else if (data.kind === 'failed' && (video || material) && data.src === (video || material).src) {
            const message = video ? '송출창에서 영상을 재생하지 못했습니다.' : '송출창에서 자료를 표시하지 못했습니다.';
            stop();
            error(message+' 파일 형식과 송출창을 확인하세요.');
        } else if (isLocalFrame(data) && (video || material) && data.src !== (video || material).src) {
            // Another studio tab took over.
            stop();
        }
    };

    function play(source, name) {
        release();
        video = source;
        label = name;
        if (video.ended) video.currentTime = 0;
        for (const event of events) video.addEventListener(event, mediaChanged);
        video.addEventListener('error', stop);
        video.play().catch(cause => {
            if (video !== source || cause.name === 'AbortError') return;
            stop();
            error('영상을 재생할 수 없습니다. 재생 권한을 확인하고 다시 송출하세요.');
        });
        started?.();
        sync();
    }

    function whenConnected(begin, openWindow) {
        if (!checking && lastReply !== null && Date.now() - lastReply < 5000) return begin();
        if (!openWindow?.()) return error('송출창이 차단되었습니다. 팝업을 허용하고 다시 송출하세요.');
        opening?.(true);
        pending = { begin, timer: setTimeout(() => {
            cancelOpen();
            error('송출창 연결을 확인하지 못했습니다. 송출창의 로그인과 연결 상태를 확인하세요.');
        }, 15000) };
    }

    tick();
    const timer = setInterval(tick, 1000);
    return {
        start(source, name, openWindow) {
            if (!source || video===source || pending) return;
            whenConnected(()=>play(source,name), ()=>{
                source.pause();
                return openWindow?.();
            });
        },
        present(program, openWindow) {
            if (pending || !isLocalFrame(program) || program.kind==='local-video' || !program.src?.startsWith('blob:')) return;
            whenConnected(()=>{
                release();
                material = program;
                started?.();
                sync();
            },openWindow);
        },
        turnPage(page) {
            if (material?.kind !== 'slides' || !Number.isSafeInteger(page) || page < 1) return;
            material = { ...material, page };
            sync();
        },
        stop,
        close() {
            clearInterval(timer);
            stop();
            channel.close();
        }
    };
}

function isLocalFrame(data) {
    return data.kind==='local-video' || data.kind==='image' ||
        (data.kind==='slides' && Number.isSafeInteger(data.page) && data.page>=1);
}

export function connectVideoScreen(channel, key, show, origin = location.origin) {
    let src, timeout;
    function clear() {
        clearTimeout(timeout);
        src = null;
        show(null);
    }
    const ready = () => channel.postMessage({ kind: 'ready', key });
    channel.onmessage = ({ data }) => {
        if (data?.key !== key) return;
        if (data.kind === 'check') ready();
        if (data.kind === 'stop' && src === data.src) clear();
        if (!isLocalFrame(data) || typeof data.src !== 'string'
            || !data.src.startsWith('blob:' + origin + '/')) return;
        ready();
        if (data.kind !== 'local-video') {
            data = {kind:data.kind, key, src:data.src, page:data.page};
        }
        src = data.src;
        show(data);
        clearTimeout(timeout);
        timeout = setTimeout(clear, 6000);
    };
    // A new projector should not have to wait up to a full second for a tick.
    channel.postMessage({ kind:'ready', key, join:true });
    return {
        leaving() {
            channel.postMessage({ kind: 'leaving', key });
        },
        failed(url) {
            if (url !== src) return;
            channel.postMessage({ kind: 'failed', key, src });
            clear();
        },
        close() {
            clear();
            channel.close();
        }
    };
}
