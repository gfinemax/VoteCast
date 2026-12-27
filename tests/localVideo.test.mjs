import test from 'node:test';
import assert from 'node:assert/strict';
import { alignVideo, connectVideoDesk, connectVideoScreen, createLocalDisplay, isVideoFile, playbackTime, screenKey } from '../src/lib/localVideo.js';
import { makeRundown, prepareProgram, programSettings, publishedProgram } from '../src/lib/broadcast.js';

const origin = 'https://example.com';
const key = screenKey({ kind: 'slides', id: 'slides', page: 3, sentAt: 10 });

test('material and music upload checks reject video files even without a MIME type', () => {
    assert.ok(isVideoFile({name:'test.MP4', type:''}));
    assert.ok(isVideoFile({name:'test.webm', type:'application/octet-stream'}));
    assert.ok(isVideoFile({name:'test.pdf', type:'video/quicktime'}));
    assert.equal(isVideoFile({name:'test.webm',type:'audio/webm'}), false);
    assert.equal(isVideoFile({name:'test.pdf',type:'application/pdf'}), false);
    assert.equal(isVideoFile({name:'test.png',type:'image/png'}), false);
});

test('video never enters a saved program, and legacy clips are skipped without deleting records', () => {
    const meeting = { id:1, items:[] };
    const legacy = {kind:'video', id:'old', after:'1:break', src:'https://example.com/movie.mp4'};
    const local = {kind:'local-video', id:'pc', src:'blob:https://example.com/object'};
    const image = {kind:'image', id:'image', after:'1:break', src:'https://example.com/photo.jpg'};
    const saved = Object.freeze([legacy, local, image]);
    assert.deepEqual(makeRundown(meeting, saved).filter(row=>row.custom).map(row=>row.id), ['image']);
    assert.equal(saved.length, 3);
    for (const clip of [legacy, local]) {
        assert.equal(prepareProgram(clip,meeting),null);
        assert.throws(()=>programSettings(clip), /내 PC/);
        assert.equal(publishedProgram({program:clip}).kind,'blank');
    }
    assert.throws(()=>programSettings({...image,src:local.src}), /내 PC/);
    assert.equal(programSettings(image).projector_data.program.src, image.src);
});

function setup(t, connected = true) {
    t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
    const clip = Object.assign(new EventTarget(), {
        src: 'blob:' + origin + '/local', currentTime: 3, playbackRate: 1, paused: true, readyState: 4,
        async play() { this.paused = false; },
        pause() { this.paused = true; }
    });
    const state = { clip };
    const sender = { postMessage(data) { receiver.onmessage?.({ data }); }, close() {} };
    const receiver = { postMessage(data) { if (connected) sender.onmessage?.({ data }); }, close() {} };
    const desk = connectVideoDesk(sender, key, {
        show: frame => { state.monitor = frame; },
        ready: ready => { state.ready = ready; },
        opening: opening => { state.opening = opening; },
        error: error => { state.error = error; }
    });
    const screen = connectVideoScreen(receiver, key, frame => { state.audience = frame; }, origin);
    t.after(() => { desk.close(); screen.close(); });
    return Object.assign(state, { sender, receiver, desk, screen });
}

test('steady video ticks reach the decoder without rendering the desk or projector again',()=>{
    const renders = [];
    const receive = createLocalDisplay(frame=>renders.push(frame));
    const frame = {key,kind:'local-video',src:'blob:one',ended:false,time:0};
    receive(frame);
    const times = [];
    const unsubscribe = renders[0].watch(clock=>times.push(clock.time));
    for (let time=1; time<=6; time++) receive({...frame,time});
    unsubscribe();
    receive({...frame,time:7});
    assert.deepEqual(times,[0,1,2,3,4,5,6]);
    assert.equal(renders.length,1);
    renders[0].watch(clock=>assert.equal(clock.time,7))();
    receive({...frame,time:8,ended:true});
    assert.equal(renders[1].ended,true);
    receive({...frame,time:8,ended:true});
    const slide = {key,kind:'slides',src:'blob:two',page:1};
    receive(slide);
    receive({...slide});
    receive({...slide,page:2});
    receive(null);
    assert.equal(renders.length,5);
    assert.equal(renders[3].page,2);
    assert.equal(renders[4],null);
});

test('gradual drift correction, immediate operator seeks and decoder recovery',()=>{
    const player = {currentTime:5,duration:30,paused:false,playbackRate:1,pause(){this.paused=true;}};
    const frame = {time:5.26,at:5000,rate:1,paused:false};
    alignVideo(player,frame,5000);
    assert.equal(player.currentTime,5);
    assert.equal(player.playbackRate,1.06);
    alignVideo(player,{...frame,time:4.9},5000);
    assert.equal(player.playbackRate,0.97);
    alignVideo(player,{...frame,time:5.06},5000);
    assert.equal(player.playbackRate,1);
    const recovery = {};
    alignVideo(player,{...frame,time:5.6},5000,recovery);
    assert.equal(player.currentTime,5.6);
    alignVideo(player,{...frame,time:6.2},5000,recovery);
    assert.equal(player.currentTime,5.6);
    alignVideo(player,{...frame,seek:true},5000,recovery);
    assert.equal(player.currentTime,5.26);
    alignVideo(player,{...frame,time:8,paused:true},5000);
    assert.equal(player.paused,true);
    assert.equal(player.currentTime,8);
});

test('brief desk buffering leaves the projector running and a late join gets the clock immediately',t=>{
    const state = setup(t);
    const {clip,desk,sender} = state;
    desk.start(clip,'test.webm');
    t.mock.timers.tick(950);
    clip.readyState=2;
    clip.dispatchEvent(new Event('waiting'));
    t.mock.timers.tick(100);
    assert.equal(state.audience.paused,false);
    clip.readyState=4;
    clip.dispatchEvent(new Event('playing'));
    clip.currentTime=4.25;
    sender.onmessage({data:{kind:'ready',key,join:true}});
    assert.equal(state.audience.time,4.25);
    clip.readyState=2;
    clip.dispatchEvent(new Event('waiting'));
    t.mock.timers.tick(181);
    assert.equal(state.audience.paused,true);
    clip.dispatchEvent(new Event('seeked'));
    assert.equal(state.audience.seek,true);
});

test('one click opens a missing projector and waits for the same screen before playing', t => {
    const state = setup(t, false);
    const { desk, clip, sender } = state;
    let windows = 0;
    const start = () => desk.start(clip, 'test.webm', () => ++windows);
    start();
    start();
    sender.onmessage({data:{kind:'ready',key:'other'}});
    assert.equal(windows, 1);
    assert.equal(state.opening, true);
    assert.equal(clip.paused, true);
    assert.equal(state.audience, undefined);
    sender.onmessage({data:{kind:'ready',key}});
    assert.equal(state.opening, false);
    assert.equal(clip.paused, false);
    assert.equal(state.audience.time, 3);
    desk.stop();
    start();
    assert.equal(windows, 1);
});

test('a recently closed projector is replaced immediately unless another answers', t => {
    const state = setup(t);
    const { screen, desk, clip, receiver } = state;
    screen.leaving();
    assert.equal(state.ready, true);
    receiver.onmessage = null;
    screen.leaving();
    assert.equal(state.ready, false);
    desk.start(clip, 'test.webm', () => true);
    assert.equal(state.opening, true);
    assert.equal(clip.paused, true);
});

test('blocked, cancelled and timed-out projector openings never play a clip later', t => {
    const state = setup(t, false);
    const { desk, clip, sender } = state;
    desk.start(clip,'test.webm',()=>false);
    assert.match(state.error,/팝업/);
    desk.start(clip,'test.webm',()=>true);
    t.mock.timers.tick(15000);
    assert.match(state.error,/송출창 연결/);
    assert.equal(state.opening,false);
    desk.start(clip,'test.webm',()=>true);
    desk.stop();
    sender.onmessage({data:{kind:'ready',key}});
    assert.equal(state.opening,false);
    assert.equal(clip.paused,true);
    assert.equal(state.audience,undefined);
});

test('file preview stays private, then transmits the selected time without the filename', t => {
    const state = setup(t);
    const { clip, desk } = state;
    assert.equal(state.ready, true);
    clip.dispatchEvent(new Event('playing'));
    assert.equal(state.audience, undefined);
    desk.start(clip, 'test.webm');
    assert.equal(state.monitor.label, 'test.webm');
    assert.equal(state.audience.label, undefined);
    assert.equal(state.audience.time, 3);
    assert.equal(playbackTime(state.audience, 90, 1500), 4.5);
    clip.pause();
    clip.currentTime = 12;
    clip.dispatchEvent(new Event('seeked'));
    assert.equal(playbackTime(state.audience, 90, 5000), 12);
    clip.play();
    clip.playbackRate = 2;
    clip.dispatchEvent(new Event('ratechange'));
    assert.equal(playbackTime(state.audience, 15, 1000), 14);
    assert.equal(playbackTime(state.audience, 15, 3000), 15);
    desk.stop();
    assert.equal(state.monitor, null);
    assert.equal(state.audience, null);
    clip.dispatchEvent(new Event('playing'));
    assert.equal(state.audience, null);
});

test('end of playback holds the final frame across heartbeats, replay and manual release', t => {
    const state = setup(t);
    const { desk, clip } = state;
    desk.start(clip, 'test.webm');
    clip.currentTime = 15;
    clip.ended = true;
    clip.dispatchEvent(new Event('ended'));
    assert.equal(state.monitor.ended, true);
    assert.equal(state.audience.paused, true);
    assert.equal(state.audience.time, 15);
    for (let second = 0; second < 60; second++) t.mock.timers.tick(1000);
    assert.equal(state.audience.ended, true);
    assert.equal(playbackTime(state.audience, 20), 15);
    assert.equal(state.monitor.time, 15);
    assert.equal(state.error, undefined);
    clip.ended = false;
    clip.currentTime = 0;
    clip.play();
    clip.dispatchEvent(new Event('playing'));
    assert.equal(state.audience.ended, false);
    assert.equal(state.audience.paused, false);
    assert.equal(state.audience.time, 0);
    clip.currentTime = 15;
    clip.ended = true;
    clip.dispatchEvent(new Event('ended'));
    desk.stop();
    t.mock.timers.tick(7000);
    assert.equal(state.monitor, null);
    assert.equal(state.audience, null);
});

test('only local object URLs for the same publication can overlay the audience screen', t => {
    const state = setup(t);
    const { sender, clip, desk } = state;
    const changed = screenKey({ kind: 'slides', id: 'slides', page: 3, sentAt: 20 });
    assert.notEqual(changed, key);
    desk.start(clip, 'test.webm');
    sender.postMessage({ kind: 'local-video', key: changed, src: clip.src + 'other' });
    sender.postMessage({ kind: 'local-video', key, src: 'https://example.com/video' });
    sender.postMessage({ kind: 'local-video', key, src: 'blob:https://example.com.other/test' });
    sender.postMessage({ kind: 'stop', key, src: clip.src + 'other' });
    assert.equal(state.audience.src, clip.src);
    desk.stop();
    assert.equal(clip.paused, true);
    assert.equal(state.audience, null);
});

test('local slides and images replace held video without broadcasting filenames or changing the program', t => {
    const state = setup(t);
    const { desk, clip } = state;
    const pdf = { kind:'slides', title:'private.pdf', src:clip.src+'pdf', page:2 };
    desk.start(clip, 'test.webm');
    clip.ended = true;
    clip.dispatchEvent(new Event('ended'));
    desk.present(pdf);
    assert.equal(clip.paused, true);
    assert.equal(state.monitor.title, pdf.title);
    assert.deepEqual(state.audience, {kind:'slides', key, src:pdf.src, page:2});
    desk.turnPage(3);
    desk.turnPage(0);
    clip.dispatchEvent(new Event('playing'));
    assert.equal(state.audience.page, 3);
    assert.equal(pdf.page, 2);
    assert.throws(()=>programSettings(pdf), /내 PC/);
    desk.present({kind:'image', src:clip.src+'img', title:'private.png'});
    assert.equal(state.audience.kind, 'image');
    assert.equal(state.audience.title, undefined);
    desk.start(clip,'test.webm');
    assert.equal(state.audience.kind,'local-video');
    desk.stop();
    assert.equal(state.audience,null);
});

test('switching a held video to another local video detaches the old player', t => {
    const state = setup(t);
    const { desk,clip } = state;
    const next = Object.assign(new EventTarget(),{...clip,src:clip.src+'next'});
    desk.start(clip,'first.webm');
    clip.ended = true;
    clip.dispatchEvent(new Event('ended'));
    assert.equal(state.audience.ended,true);
    desk.start(next,'second.webm');
    assert.equal(clip.paused,true);
    assert.equal(next.paused,false);
    clip.dispatchEvent(new Event('error'));
    assert.equal(state.audience.src,next.src);
    assert.equal(state.monitor.label,'second.webm');
    assert.equal(state.audience.label,undefined);
});

test('documents wait for the right projector and reject external sources and invalid pages', t => {
    const state = setup(t,false);
    const { desk, clip, sender } = state;
    const pdf = {kind:'slides', key, src:clip.src, page:1};
    desk.present(pdf,()=>true);
    assert.equal(state.opening,true);
    desk.stop();
    sender.onmessage({data:{key,kind:'ready'}});
    assert.equal(state.audience,undefined);
    sender.postMessage({...pdf, page:-1});
    sender.postMessage({...pdf, src:'https://example.com/upload.pdf'});
    sender.postMessage({...pdf, kind:'image', src:'blob:https://other.example/abc'});
    assert.equal(state.audience,undefined);
    desk.present(pdf);
    assert.equal(state.audience.page,1);
    t.mock.timers.tick(7000);
    assert.equal(state.audience,null);
    assert.equal(state.monitor,null);
});

test('a decoder failure stops the desk audio and restores both views', t => {
    const state = setup(t);
    state.desk.start(state.clip, 'test.webm');
    state.screen.failed(state.clip.src);
    assert.match(state.error, /재생하지 못했습니다/);
    assert.equal(state.audience, null);
    assert.equal(state.monitor, null);
    assert.equal(state.clip.paused, true);
});

test('a disconnected window cannot leave a stale clip or its sound playing', t => {
    const state = setup(t);
    state.desk.start(state.clip, 'test.webm');
    state.sender.postMessage = () => {};
    t.mock.timers.tick(7000);
    assert.equal(state.ready, false);
    assert.equal(state.clip.paused, true);
    assert.equal(state.monitor, null);
    assert.equal(state.audience, null);
    assert.match(state.error, /연결이 끊겨/);
    state.desk.start(state.clip, 'test.webm');
    assert.equal(state.clip.paused, true);
});
