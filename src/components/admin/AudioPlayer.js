'use client';

import React, { useState, useRef, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { isVideoFile, videoFileHint } from '@/lib/localVideo';
import { Play, Pause, Volume2, VolumeX, Music, ListMusic, Trash2, Minimize2, Loader2, Plus, Disc, Repeat, Repeat1 } from 'lucide-react';

const repeatLabels = { off: '반복 끔', all: '전체 반복', one: '한 곡 반복' };
const nextRepeat = { off: 'all', all: 'one', one: 'off' };

export default function BgmPlayer() {
    // UI State
    const [isOpen, setIsOpen] = useState(false); // Popup toggle
    const [view, setView] = useState('PLAYER'); // 'PLAYER' | 'LIST'

    // Audio State
    const audioRef = useRef(null);
    const [playlist, setPlaylist] = useState([]);
    const [currentTrack, setCurrentTrack] = useState(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [repeat, setRepeat] = useState('all');
    const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat;
    const [volume, setVolume] = useState(0.5);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);

    // Data State
    const [isLoading, setIsLoading] = useState(true);
    const [isUploading, setIsUploading] = useState(false);

    useEffect(() => {
        audioRef.current.volume = 0.5;
        let cancelled = false;
        supabase.from('bgm_tracks').select('*').order('created_at', { ascending: false })
            .then(({ data, error }) => {
                if (cancelled) return;
                if (error) console.error('Error fetching playlist:', error);
                setPlaylist(data || []);
                setIsLoading(false);
            });
        return () => { cancelled = true; };
    }, []);

    const handleDelete = async (e, id, url) => {
        e.stopPropagation();
        if (!confirm('삭제하시겠습니까?')) return;

        try {
            // Logic to delete from storage could be added here parsing the URL
            // ...

            const { error } = await supabase.from('bgm_tracks').delete().eq('id', id);
            if (error) throw error;

            setPlaylist(playlist.filter(t => t.id !== id));
            if (currentTrack?.id === id) {
                setIsPlaying(false);
                setCurrentTrack(null);
                if (audioRef.current) audioRef.current.src = "";
            }
        } catch (error) {
            console.error('Delete failed:', error);
        }
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (isVideoFile(file)) {
            e.target.value = '';
            return alert(videoFileHint);
        }

        try {
            setIsUploading(true);
            const fileExt = file.name.split('.').pop();
            const fileName = `${crypto.randomUUID()}.${fileExt}`;
            const filePath = `tracks/${fileName}`;

            // 1. Upload to Storage
            const { error: uploadError } = await supabase.storage
                .from('bgm-files')
                .upload(filePath, file);

            if (uploadError) throw uploadError;

            // 2. Get Public URL
            const { data: { publicUrl } } = supabase.storage
                .from('bgm-files')
                .getPublicUrl(filePath);

            // 3. Save to DB
            const { data: track, error: dbError } = await supabase
                .from('bgm_tracks')
                .insert([
                    { title: file.name.replace(/\.[^/.]+$/, ""), url: publicUrl, size: file.size }
                ])
                .select()
                .single();

            if (dbError) throw dbError;

            // 4. Update List
            setPlaylist([track, ...playlist]);

            // Auto-play if empty
            if (!currentTrack) {
                startTrack(track);
            }

        } catch (error) {
            console.error('Upload failed:', error);
            alert('업로드 실패: ' + error.message);
        } finally {
            setIsUploading(false);
        }
    };

    function startTrack(track) {
        const audio = audioRef.current;
        if (!audio || !track) return;
        if (track.id !== currentTrack?.id) {
            setCurrentTrack(track);
            setCurrentTime(0);
            setDuration(0);
            audio.src = track.url;
        } else {
            audio.currentTime = 0;
        }
        audio.play().catch(handlePlayError);
    }

    function handlePlayError(error) {
        if (error.name === 'AbortError') return;
        setIsPlaying(false);
        console.error('Play error:', error);
    }

    function togglePlay() {
        const audio = audioRef.current;
        if (!audio) return;
        if (!currentTrack) {
            if (playlist.length) startTrack(playlist[0]);
            else { setView('LIST'); setIsOpen(true); }
        } else if (audio.paused) {
            audio.play().catch(handlePlayError);
        } else {
            audio.pause();
        }
    }

    function skip(direction) {
        if (!playlist.length) return;
        const index = playlist.findIndex(track => track.id === currentTrack?.id);
        const next = index < 0 ? 0 : (index + direction + playlist.length) % playlist.length;
        startTrack(playlist[next]);
    }

    // Native looping also handles a playlist containing just one track.
    const loopTrack = repeat === 'one' || (repeat === 'all' && playlist.length === 1);
    function onEnded() {
        if (repeat === 'off' && currentTrack?.id === playlist.at(-1)?.id) {
            setIsPlaying(false);
            return;
        }
        if (loopTrack) startTrack(currentTrack);
        else skip(1);
    }

    // Audio Events
    const onTimeUpdate = () => setCurrentTime(audioRef.current?.currentTime || 0);
    const onLoadedMetadata = () => setDuration(audioRef.current?.duration || 0);

    // Keep the same audio element mounted when the playlist is collapsed.
    return <>
        <audio ref={audioRef} loop={loopTrack} onTimeUpdate={onTimeUpdate} onLoadedMetadata={onLoadedMetadata}
            onPlay={()=>setIsPlaying(true)} onPause={()=>setIsPlaying(false)} onEnded={onEnded}/>
        <div className="vc-audio">
            <button onClick={()=>{setView('LIST');setIsOpen(true);}}><Music size={17}/>배경음악</button>
            <button aria-label={isPlaying?'일시 정지':'음악 재생'} onClick={togglePlay}>
                {isPlaying ? <Pause size={16}/> : <Play size={16}/>}
            </button>
            <button className="min-w-0 flex-1" onClick={()=>{setView('PLAYER');setIsOpen(true);}}>
                <span className="truncate">{currentTrack?.title || '선곡'}</span>
            </button>
            <button type="button" className={`-my-1 shrink-0 rounded-md p-1 ${repeat === 'off' ? 'text-slate-400' : 'bg-emerald-400/15 text-emerald-300'}`}
                aria-label={`배경음악 ${repeatLabels[repeat]}, ${repeatLabels[nextRepeat[repeat]]}으로 변경`}
                title={`${repeatLabels[repeat]} · 다음 설정은 ${repeatLabels[nextRepeat[repeat]]}`}
                onClick={()=>setRepeat(nextRepeat[repeat])}>
                <RepeatIcon size={18}/>
            </button>
            <Volume2 size={17}/>
            <input type="range" aria-label="배경음악 볼륨" className="w-1/4 accent-emerald-400" value={volume} min={0} max={1} step={0.05}
                onChange={e=>{setVolume(+e.target.value);audioRef.current.volume=+e.target.value;}}/>
            <button aria-label="재생 목록" onClick={()=>{setView('LIST');setIsOpen(!isOpen);}}><ListMusic size={18}/></button>
        </div>
        {isOpen && <div className="absolute bottom-14 left-0 z-40 flex max-h-[70dvh] w-full max-w-sm flex-col overflow-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-700/50 bg-slate-800/30">
                <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5 tracking-wider">
                    <ListMusic size={14} /> EVENT MUSIC
                </span>
                <button
                    aria-label="음악 창 닫기" onClick={() => setIsOpen(false)}
                    className="p-1 rounded-full hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                >
                    <Minimize2 size={16} />
                </button>
            </div>

            <div role="group" aria-label="반복 재생" className="mx-3 mt-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-800 p-1">
                {Object.entries(repeatLabels).map(([mode,label]) => (
                    <button key={mode} type="button" aria-pressed={repeat === mode} onClick={()=>setRepeat(mode)}
                        className="flex min-h-9 items-center justify-center gap-1 rounded-md text-xs font-semibold text-slate-300 hover:bg-slate-700 aria-pressed:bg-emerald-400 aria-pressed:text-slate-950">
                        {mode === 'one' ? <Repeat1 size={15}/> : mode === 'all' && <Repeat size={15}/>}
                        {label}
                    </button>
                ))}
            </div>

            {/* View Switching */}
            {view === 'PLAYER' ? (
                // PLAYER VIEW
                <div className="p-6 flex flex-col items-center">
                    {/* Album Art / Visual */}
                    <div className="w-32 h-32 rounded-full bg-gradient-to-br from-slate-800 to-slate-700 mb-6 flex items-center justify-center shadow-inner relative group">
                        <div className={`absolute inset-0 rounded-full border-2 border-slate-600/30 ${isPlaying ? 'animate-[spin_8s_linear_infinite]' : ''}`}></div>
                        <Disc size={48} className={`text-slate-500 transition-all ${isPlaying ? 'text-emerald-500/80' : ''}`} />
                    </div>

                    {/* Meta */}
                    <div className="text-center w-full mb-6">
                        <h3 className="text-lg font-bold text-white truncate px-2">
                            {currentTrack ? currentTrack.title : "재생할 곡을 선택하세요"}
                        </h3>
                        <p className="text-xs text-slate-400 font-mono mt-1">
                            {isPlaying ? "Now Playing" : "Ready"}
                        </p>
                    </div>

                    {/* Progress */}
                    <div className="w-full space-y-2 mb-6">
                        <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                            <span>{fmt(currentTime)}</span>
                            <span>{fmt(duration)}</span>
                        </div>
                        <div
                            className="relative w-full h-1.5 bg-slate-700 rounded-full cursor-pointer group"
                            onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect();
                                const pct = (e.clientX - rect.left) / rect.width;
                                if (audioRef.current) audioRef.current.currentTime = pct * duration;
                            }}
                        >
                            <div
                                className="absolute top-0 left-0 h-full bg-emerald-500 rounded-full group-hover:bg-emerald-400 transition-all"
                                style={{ width: `${duration ? (currentTime / duration) * 100 : 0}%` }}
                            >
                                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity"></div>
                            </div>
                        </div>
                    </div>

                    {/* Controls */}
                    <div className="flex items-center justify-center gap-6 w-full mb-4">
                        <button aria-label="이전 곡" onClick={()=>skip(-1)} className="text-slate-400 hover:text-white transition-colors">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rotate-180"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19"></line></svg>
                        </button>

                        <button aria-label={isPlaying?'일시 정지':'음악 재생'}
                            onClick={togglePlay}
                            className={`w-14 h-14 rounded-full flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-all ${isPlaying
                                ? 'bg-emerald-500 text-white shadow-emerald-500/30'
                                : 'bg-white text-slate-900 shadow-white/10'
                                }`}
                        >
                            {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-1" />}
                        </button>

                        <button aria-label="다음 곡" onClick={()=>skip(1)} className="text-slate-400 hover:text-white transition-colors">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19"></line></svg>
                        </button>
                    </div>

                    {/* Footer Actions */}
                    <div className="w-full flex justify-between items-center mt-2 px-2">
                        <div className="flex items-center gap-2 group">
                            {volume === 0 ? <VolumeX size={14} className="text-slate-500" /> : <Volume2 size={14} className="text-slate-400 group-hover:text-emerald-400 transition-colors" />}
                            <input
                                type="range" min="0" max="1" step="0.05"
                                value={volume}
                                onChange={(e) => {
                                    setVolume(parseFloat(e.target.value));
                                    if (audioRef.current) audioRef.current.volume = parseFloat(e.target.value);
                                }}
                                className="w-20 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-slate-400 hover:[&::-webkit-slider-thumb]:bg-white"
                            />
                        </div>
                        <button
                            onClick={() => setView('LIST')}
                            className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 rounded-full transition-colors"
                        >
                            <ListMusic size={12} /> LIST
                        </button>
                    </div>
                </div>
            ) : (
                // LIST VIEW
                <div className="flex-1 flex flex-col min-h-[360px]">
                    <div className="flex-1 overflow-y-auto p-2 scrollbar-hide space-y-1">
                        {isLoading && <div className="text-center py-4 text-xs text-slate-500">로딩 중...</div>}

                        {!isLoading && playlist.length === 0 && (
                            <div className="flex flex-col items-center justify-center h-40 text-slate-500">
                                <Music size={24} className="mb-2 opacity-50" />
                                <span className="text-xs">등록된 음악이 없습니다.</span>
                            </div>
                        )}

                        {playlist.map((track, i) => (
                            <div
                                key={track.id || i}
                                onClick={() => currentTrack?.id === track.id ? togglePlay() : startTrack(track)}
                                className={`group flex items-center justify-between p-3 rounded-lg cursor-pointer transition-colors ${currentTrack?.id === track.id
                                    ? 'bg-white/10 border border-white/5'
                                    : 'hover:bg-white/5 border border-transparent'
                                    }`}
                            >
                                <div className="flex items-center gap-3 overflow-hidden">
                                    <div className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${currentTrack?.id === track.id ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-500'}`}>
                                        {currentTrack?.id === track.id && isPlaying ? (
                                            <div className="flex gap-0.5 items-end h-3 pb-0.5">
                                                <span className="w-0.5 bg-emerald-400 animate-[bounce_1s_infinite] h-2"></span>
                                                <span className="w-0.5 bg-emerald-400 animate-[bounce_1.4s_infinite] h-3"></span>
                                                <span className="w-0.5 bg-emerald-400 animate-[bounce_0.8s_infinite] h-2"></span>
                                            </div>
                                        ) : (
                                            <span className="text-[10px] font-mono">{i + 1}</span>
                                        )}
                                    </div>
                                    <span className={`text-xs font-medium truncate ${currentTrack?.id === track.id ? 'text-emerald-400' : 'text-slate-300 group-hover:text-white'}`}>
                                        {track.title}
                                    </span>
                                </div>
                                <button
                                    onClick={(e) => handleDelete(e, track.id, track.url)}
                                    className="p-1.5 text-slate-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                                >
                                    <Trash2 size={12} />
                                </button>
                            </div>
                        ))}
                    </div>

                    <div className="p-3 border-t border-slate-700/50 bg-slate-800/50 space-y-2">
                        <label className={`flex items-center justify-center w-full py-2 border border-dashed border-slate-600 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer transition-colors gap-2 ${isUploading ? 'opacity-50 pointer-events-none' : ''}`}>
                            <input type="file" accept="audio/*" className="hidden" onChange={handleFileUpload} />
                            {isUploading ? (
                                <Loader2 size={14} className="animate-spin text-emerald-500" />
                            ) : (
                                <Plus size={14} className="text-emerald-500" />
                            )}
                            <span className="text-xs font-bold text-slate-300">
                                {isUploading ? '업로드 중...' : '새로운 음악 추가'}
                            </span>
                        </label>
                        <button
                            onClick={() => setView('PLAYER')}
                            className="w-full py-2 text-xs font-bold text-slate-400 hover:text-white transition-colors"
                        >
                            플레이어로 돌아가기
                        </button>
                    </div>
                </div>
            )}
        </div>}
    </>;
}

function fmt(s) {
    if (!s) return "0:00";
    const m = Math.floor(s / 60);
    const sc = Math.floor(s % 60);
    return `${m}:${sc < 10 ? '0' : ''}${sc}`;
}
