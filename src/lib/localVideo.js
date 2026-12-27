// A local clip overlays one published screen. Never put blob URLs in the
// shared program, public storage or the meeting's saved rundown.
export const videoChannel = 'votecast:local-video:1';

// File pickers can be switched to "All files" even with an accept filter.
export function isVideoFile(file) {
    return /^video\//i.test(file.type) || (!/^audio\//i.test(file.type)
        && /\.(mp4|webm|mov|m4v|avi|mkv|wmv|mpg|mpeg|flv|3gp|ogv|mts|m2ts)$/i.test(file.name));
}

export const videoFileHint = '동영상은 업로드할 수 없습니다. 총회 운영의 영상 → 내 PC에서 열기를 이용하세요.';

export function screenKey(program) {
    return JSON.stringify([program.kind, program.id, program.sentAt, program.page]);
}

export function playbackTime(frame, duration, now = Date.now()) {
    const elapsed = frame.paused ? 0 : Math.max(0, now - frame.at) / 1000;
    return Math.min(duration, frame.time + elapsed * frame.rate);
}

// The desk player owns the sound and the clock. Each window decodes the same
// local file, so a second projector never adds another audio track.
export function connectVideoDesk(channel, key, { show, ready, error }) {
    let video, label, lastReply = null;
    const events = ['playing', 'pause', 'waiting', 'seeked', 'ratechange'];

    function sync() {
        if (!video) return;
        const frame = {
            kind: 'local-video', key, src: video.src,
            paused: video.paused || video.readyState < 3,
            time: video.currentTime, rate: video.playbackRate, at: Date.now()
        };
        channel.postMessage(frame);
        show({ ...frame, label });
    }

    function stop() {
        if (!video) return;
        for (const event of events) video.removeEventListener(event, sync);
        video.removeEventListener('ended', stop);
        video.removeEventListener('error', stop);
        channel.postMessage({ kind: 'stop', key, src: video.src });
        video.pause();
        video = null;
        show(null);
    }

    function tick() {
        if (lastReply !== null && Date.now() - lastReply > 5000) {
            lastReply = null;
            ready(false);
            if (video) {
                stop();
                error('이 PC의 송출창 연결이 끊겨 영상 송출을 종료했습니다.');
            }
        }
        if (video) sync();
        else channel.postMessage({ kind: 'check', key });
    }

    channel.onmessage = ({ data }) => {
        if (data?.key !== key) return;
        if (data.kind === 'ready') {
            lastReply = Date.now();
            ready(true);
        } else if (data.kind === 'failed' && video && data.src === video.src) {
            stop();
            error('송출창에서 영상을 재생하지 못했습니다. 파일 형식과 송출창을 확인하세요.');
        } else if (data.kind === 'local-video' && video && data.src !== video.src) {
            // Another studio tab took over.
            stop();
        }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return {
        start(source, name) {
            if (lastReply === null || !source || video) return;
            video = source;
            label = name;
            if (video.ended) video.currentTime = 0;
            for (const event of events) video.addEventListener(event, sync);
            video.addEventListener('ended', stop);
            video.addEventListener('error', stop);
            video.play().catch(cause => {
                if (video !== source || cause.name === 'AbortError') return;
                stop();
                error('영상을 재생할 수 없습니다. 미리보기에서 재생을 확인하세요.');
            });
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
        if (data.kind !== 'local-video' || typeof data.src !== 'string'
            || !data.src.startsWith('blob:' + origin + '/')) return;
        ready();
        src = data.src;
        show(data);
        clearTimeout(timeout);
        timeout = setTimeout(clear, 6000);
    };
    ready();
    return {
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
