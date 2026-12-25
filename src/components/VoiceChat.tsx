import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { getUserPreferences } from './SettingsPage';

export type VoiceUserStatus = 'off' | 'muted' | 'joined' | 'talking';

export function VoiceStatusBadge({
  status,
  hostMuted = false,
}: {
  status?: VoiceUserStatus;
  hostMuted?: boolean;
}) {
  if (status === 'talking') {
    return (
      <span
        title="Talking"
        className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/25 text-emerald-300 ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse"
      >
        <Mic className="w-3 h-3" />
      </span>
    );
  }
  if (status === 'joined') {
    return (
      <span
        title="In voice chat"
        className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-400"
      >
        <Mic className="w-3 h-3" />
      </span>
    );
  }
  if (status === 'muted') {
    return (
      <span
        title={hostMuted ? 'Muted by host' : 'Muted'}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-rose-500/15 text-rose-400"
      >
        <MicOff className="w-3 h-3" />
      </span>
    );
  }
  return (
    <span
      title={hostMuted ? 'Host muted (not in voice)' : 'Not in voice chat'}
      className="inline-flex items-center justify-center text-xs leading-none"
    >
      {hostMuted ? '🤐' : '😶'}
    </span>
  );
}

interface VoiceChatProps {
  roomChannel: string;
  userId: string;
  displayName: string;
  forceMuted?: boolean;
  localMutedPeerIds?: string[];
  onStatusMapChange?: (statusMap: Record<string, VoiceUserStatus>) => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function VoiceChat({
  roomChannel,
  userId,
  displayName,
  forceMuted = false,
  localMutedPeerIds = [],
  onStatusMapChange,
}: VoiceChatProps) {
  const [joined, setJoined] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [talking, setTalking] = useState(false);
  const [peerCount, setPeerCount] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [streamVersion, setStreamVersion] = useState(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef>(new Map());
  const audioElsRef = useRef>(new Map());
  const pendingIceRef = useRef>(new Map());
  const disconnectTimersRef = useRef>(new Map());
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const statusChRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastTrackedStatusRef = useRef<VoiceUserStatus>('off');
  const localMutedRef = useRef<string[]>(localMutedPeerIds);
  const speakerMutedRef = useRef<boolean>(speakerMuted);
  const joinedRef = useRef(false);
  const micMutedRef = useRef(false);
  const forceMutedRef = useRef(forceMuted);
  const hiddenAtRef = useRef<number | null>(null);
  const lastRecoverAtRef = useRef(0);
  const hasSubscribedOnceRef = useRef(false);

  joinedRef.current = joined;
  micMutedRef.current = micMuted;
  forceMutedRef.current = forceMuted;

  useEffect(() => {
    localMutedRef.current = localMutedPeerIds;
    audioElsRef.current.forEach((audio, peerId) => {
      audio.muted = speakerMutedRef.current || localMutedPeerIds.includes(peerId);
    });
  }, [localMutedPeerIds]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    audioElsRef.current.forEach((audio, peerId) => {
      audio.muted = speakerMuted || localMutedRef.current.includes(peerId);
    });
  }, [speakerMuted]);

  const currentVoiceStatus: VoiceUserStatus = !joined
    ? 'off'
    : forceMuted || micMuted
      ? 'muted'
      : talking
        ? 'talking'
        : 'joined';

  const currentVoiceStatusRef = useRef<VoiceUserStatus>(currentVoiceStatus);
  currentVoiceStatusRef.current = currentVoiceStatus;

  const updateCount = useCallback(() => {
    setPeerCount(peersRef.current.size);
  }, []);

  const clearDisconnectTimer = useCallback((peerId: string) => {
    const timer = disconnectTimersRef.current.get(peerId);
    if (timer) {
      window.clearTimeout(timer);
      disconnectTimersRef.current.delete(peerId);
    }
  }, []);

  const removePeer = useCallback(
    (peerId: string) => {
      clearDisconnectTimer(peerId);
      pendingIceRef.current.delete(peerId);

      const pc = peersRef.current.get(peerId);
      if (pc) {
        try {
          pc.onicecandidate = null;
          pc.ontrack = null;
          pc.onconnectionstatechange = null;
          pc.close();
        } catch {
          // ignore close errors
        }
        peersRef.current.delete(peerId);
      }

      const audio = audioElsRef.current.get(peerId);
      if (audio) {
        audio.srcObject = null;
        audio.remove();
        audioElsRef.current.delete(peerId);
      }

      updateCount();
    },
    [clearDisconnectTimer, updateCount]
  );

  const resumeAllAudio = useCallback(() => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    audioElsRef.current.forEach((audio, peerId) => {
      audio.muted = speakerMutedRef.current || localMutedRef.current.includes(peerId);
      if (audio.paused) {
        audio.play().catch(() => {});
      }
    });
  }, []);

  const applyMuteToStream = useCallback((stream: MediaStream | null, muted: boolean) => {
    stream?.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
  }, []);

  const flushPendingIce = useCallback(async (remoteId: string, pc: RTCPeerConnection) => {
    const queue = pendingIceRef.current.get(remoteId);
    if (!queue || queue.length === 0) return;
    pendingIceRef.current.delete(remoteId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale ICE candidate
      }
    }
  }, []);

  const attachTrackEndedHandler = useCallback((stream: MediaStream) => {
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (!joinedRef.current || document.hidden) return;
        // Try to re-acquire mic if the OS killed it (e.g., phone call)
        void ensureLocalStreamRef.current(true);
      };
    });
  }, []);

  const ensureLocalStream = useCallback(
    async (forceReplace = false): Promise<boolean> => {
      const existing = localStreamRef.current;
      const hasLiveTrack =
        !!existing && existing.getAudioTracks().some((t) => t.readyState === 'live');

      if (!forceReplace && hasLiveTrack) {
        applyMuteToStream(existing, forceMutedRef.current || micMutedRef.current);
        return false;
      }

      try {
        const freshStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const muted = forceMutedRef.current || micMutedRef.current;
        applyMuteToStream(freshStream, muted);
        attachTrackEndedHandler(freshStream);

        // Stop old dead/stale tracks
        if (existing && existing !== freshStream) {
          existing.getTracks().forEach((t) => t.stop());
        }
        localStreamRef.current = freshStream;

        const newTrack = freshStream.getAudioTracks()[0];
        if (newTrack) {
          peersRef.current.forEach((pc) => {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) {
              sender.replaceTrack(newTrack).catch(() => {});
            } else {
              try {
                pc.addTrack(newTrack, freshStream);
              } catch {
                // ignore duplicate track errors
              }
            }
          });
        }

        setStreamVersion((v) => v + 1);
        setErrorMsg('');
        return true;
      } catch {
        setErrorMsg('Mic unavailable — tap Reconnect');
        return false;
      }
    },
    [applyMuteToStream, attachTrackEndedHandler]
  );

  const ensureLocalStreamRef = useRef(ensureLocalStream);
  ensureLocalStreamRef.current = ensureLocalStream;

  const announceJoin = useCallback(() => {
    if (!channelRef.current || !joinedRef.current) return;
    channelRef.current.send({
      type: 'broadcast',
      event: 'join',
      payload: { from: userId, name: displayName, ts: Date.now() },
    });
  }, [userId, displayName]);

  const recoverVoiceSession = useCallback(
    async (forceRenegotiate = false) => {
      if (!joinedRef.current) return;
      const now = Date.now();
      if (!forceRenegotiate && now - lastRecoverAtRef.current < 1500) return;
      lastRecoverAtRef.current = now;

      setReconnecting(true);
      try {
        resumeAllAudio();
        const replacedMic = await ensureLocalStream(forceRenegotiate);

        if (statusChRef.current) {
          statusChRef.current.track({ status: currentVoiceStatusRef.current }).catch(() => {});
        }

        let hasUnhealthyPeer = peersRef.current.size === 0;
        peersRef.current.forEach((pc) => {
          if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
            hasUnhealthyPeer = true;
          }
        });

        if (forceRenegotiate || replacedMic || hasUnhealthyPeer) {
          // Tear down stale/failed peers so everyone rebuilds clean connections
          Array.from(peersRef.current.entries()).forEach(([peerId, pc]) => {
            if (forceRenegotiate || ['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
              removePeer(peerId);
            }
          });
          announceJoin();
        }
      } finally {
        window.setTimeout(() => setReconnecting(false), 600);
      }
    },
    [announceJoin, ensureLocalStream, removePeer, resumeAllAudio]
  );

  const recoverVoiceSessionRef = useRef(recoverVoiceSession);
  recoverVoiceSessionRef.current = recoverVoiceSession;

  // Voice status presence channel
  useEffect(() => {
    const sch = supabase.channel(`${roomChannel}_status`, {
      config: { presence: { key: userId } },
    });
    sch
      .on('presence', { event: 'sync' }, () => {
        const state = sch.presenceState();
        const nextMap: Record<string, VoiceUserStatus> = {};
        Object.entries(state).forEach(([uid, entries]) => {
          const latest = entries[entries.length - 1] as { status?: VoiceUserStatus } | undefined;
          if (latest?.status) nextMap[uid] = latest.status;
        });
        onStatusMapChange?.(nextMap);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          lastTrackedStatusRef.current = currentVoiceStatusRef.current;
          await sch.track({ status: currentVoiceStatusRef.current });
        }
      });
    statusChRef.current = sch;

    return () => {
      statusChRef.current = null;
      supabase.removeChannel(sch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomChannel, userId]);

  useEffect(() => {
    if (statusChRef.current && lastTrackedStatusRef.current !== currentVoiceStatus) {
      lastTrackedStatusRef.current = currentVoiceStatus;
      statusChRef.current.track({ status: currentVoiceStatus }).catch(() => {});
    }
  }, [currentVoiceStatus]);

  const leaveVoice = useCallback(() => {
    try {
      Array.from(peersRef.current.keys()).forEach((k) => removePeer(k));
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        localStreamRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    } catch {
      // ensure unmount never crashes
    }
    hasSubscribedOnceRef.current = false;
    hiddenAtRef.current = null;
    setJoined(false);
    setTalking(false);
    setReconnecting(false);
    setPeerCount(0);
  }, [removePeer]);

  useEffect(() => {
    return () => {
      leaveVoice();
    };
  }, [roomChannel, leaveVoice]);

  // Mobile phone-call / background-tab / network recovery listeners
  useEffect(() => {
    if (!joined) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        return;
      }
      const awayMs = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = null;
      // Returning from a phone call / app switch (> 2.5s): force fresh peer recovery
      void recoverVoiceSessionRef.current(awayMs > 2500);
    };

    const handlePageShow = () => {
      void recoverVoiceSessionRef.current(true);
    };

    const handleFocus = () => {
      resumeAllAudio();
      if (localStreamRef.current?.getAudioTracks().some((t) => t.readyState !== 'live')) {
        void recoverVoiceSessionRef.current(true);
      }
    };

    const handleOnline = () => {
      void recoverVoiceSessionRef.current(true);
    };

    // Unblock autoplay / suspended AudioContext on next user tap after a phone call
    const handlePointerDown = () => {
      resumeAllAudio();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('pointerdown', handlePointerDown);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [joined, resumeAllAudio]);

  useEffect(() => {
    if (forceMuted) {
      setMicMuted(true);
      setTalking(false);
      applyMuteToStream(localStreamRef.current, true);
    }
  }, [forceMuted, applyMuteToStream]);

  // Talking indicator (re-attaches whenever local stream is replaced)
  useEffect(() => {
    if (!joined || !localStreamRef.current || forceMuted || micMuted) {
      setTalking(false);
      return;
    }
    let iv: number | undefined;
    let src: MediaStreamAudioSourceNode | null = null;
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current || new AC();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      src = ctx.createMediaStreamSource(localStreamRef.current);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      iv = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        setTalking(sum / data.length > 12);
      }, 180);
    } catch {
      // ignore AudioContext errors
    }

    return () => {
      if (iv) window.clearInterval(iv);
      if (src) {
        try {
          src.disconnect();
        } catch {
          // ignore disconnect errors
        }
      }
    };
  }, [joined, forceMuted, micMuted, streamVersion]);

  const createPeer = (remoteId: string): RTCPeerConnection => {
    // Always replace any old peer connection cleanly
    removePeer(remoteId);

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current.set(remoteId, pc);
    updateCount();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && channelRef.current) {
        channelRef.current.send({
          type: 'broadcast',
          event: 'ice',
          payload: { from: userId, to: remoteId, candidate: e.candidate },
        });
      }
    };

    pc.ontrack = (e) => {
      let audio = audioElsRef.current.get(remoteId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        document.body.appendChild(audio);
        audioElsRef.current.set(remoteId, audio);
      }
      audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      audio.muted = speakerMutedRef.current || localMutedRef.current.includes(remoteId);
      audio.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        clearDisconnectTimer(remoteId);
        resumeAllAudio();
        return;
      }

      if (pc.connectionState === 'disconnected') {
        // Give mobile networks 5s to recover before tearing down
        if (!disconnectTimersRef.current.has(remoteId)) {
          const timer = window.setTimeout(() => {
            disconnectTimersRef.current.delete(remoteId);
            const currentPc = peersRef.current.get(remoteId);
            if (currentPc && ['disconnected', 'failed', 'closed'].includes(currentPc.connectionState)) {
              removePeer(remoteId);
              if (joinedRef.current && userId.localeCompare(remoteId) > 0) {
                announceJoin();
              }
            }
          }, 5000);
          disconnectTimersRef.current.set(remoteId, timer);
        }
        return;
      }

      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        removePeer(remoteId);
        if (joinedRef.current && userId.localeCompare(remoteId) > 0) {
          window.setTimeout(() => {
            if (joinedRef.current && !peersRef.current.has(remoteId)) {
              announceJoin();
            }
          }, 800);
        }
      }
    };

    return pc;
  };

  const joinVoice = async () => {
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const shouldMute = forceMutedRef.current || getUserPreferences().voiceAutoMute;
      applyMuteToStream(stream, shouldMute);
      attachTrackEndedHandler(stream);
      setMicMuted(shouldMute);
      localStreamRef.current = stream;
      setStreamVersion((v) => v + 1);

      const ch = supabase.channel(roomChannel, {
        config: { broadcast: { self: false } },
      });
      channelRef.current = ch;

      ch.on('broadcast', { event: 'join' }, async ({ payload }) => {
        if (!payload?.from || payload.from === userId || !joinedRef.current) return;
        try {
          await ensureLocalStream(false);
          const pc = createPeer(payload.from);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ch.send({
            type: 'broadcast',
            event: 'offer',
            payload: { from: userId, to: payload.from, sdp: offer },
          });
        } catch {
          // ignore transient offer error
        }
      });

      ch.on('broadcast', { event: 'offer' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from || !joinedRef.current) return;
        try {
          await ensureLocalStream(false);
          const existing = peersRef.current.get(payload.from);
          const isPolite = userId.localeCompare(payload.from) > 0;

          if (existing && existing.signalingState !== 'stable' && !isPolite) {
            return;
          }

          const pc =
            existing && existing.signalingState === 'stable'
              ? existing
              : createPeer(payload.from);

          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await flushPendingIce(payload.from, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ch.send({
            type: 'broadcast',
            event: 'answer',
            payload: { from: userId, to: payload.from, sdp: answer },
          });
        } catch {
          // ignore transient offer/answer error
        }
      });

      ch.on('broadcast', { event: 'answer' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from) return;
        const pc = peersRef.current.get(payload.from);
        if (!pc || pc.signalingState !== 'have-local-offer') return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await flushPendingIce(payload.from, pc);
        } catch {
          // ignore transient answer error
        }
      });

      ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from || !payload?.candidate) return;
        const pc = peersRef.current.get(payload.from);
        if (!pc || !pc.remoteDescription) {
          const queue = pendingIceRef.current.get(payload.from) || [];
          queue.push(payload.candidate);
          pendingIceRef.current.set(payload.from, queue);
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          // ignore late ICE candidate
        }
      });

      ch.on('broadcast', { event: 'leave' }, ({ payload }) => {
        if (payload?.from) removePeer(payload.from);
      });

      hasSubscribedOnceRef.current = false;
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (!hasSubscribedOnceRef.current) {
            hasSubscribedOnceRef.current = true;
            ch.send({
              type: 'broadcast',
              event: 'join',
              payload: { from: userId, name: displayName, ts: Date.now() },
            });
          } else if (joinedRef.current) {
            // Channel reconnected after backgrounding/call
            void recoverVoiceSessionRef.current(true);
          }
        }
      });

      setJoined(true);
    } catch {
      setErrorMsg('Mic permission denied');
    }
  };

  const toggleMic = () => {
    if (forceMuted) return;
    const next = !micMuted;
    setMicMuted(next);
    if (next) setTalking(false);
    applyMuteToStream(localStreamRef.current, next);
    if (!next) {
      resumeAllAudio();
      void ensureLocalStream(false);
    }
  };

  const toggleSpeaker = () => {
    const next = !speakerMuted;
    setSpeakerMuted(next);
    if (!next) resumeAllAudio();
  };

  const handleLeave = () => {
    channelRef.current?.send({
      type: 'broadcast',
      event: 'leave',
      payload: { from: userId },
    });
    leaveVoice();
  };

  if (!joined) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          onClick={joinVoice}
          title="Join Voice Chat"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-teal-600/20 hover:bg-teal-600/35 text-teal-300 border border-teal-500/40"
        >
          <Mic className="w-3.5 h-3.5" />
          Voice
        </button>
        {errorMsg && <span className="text-[10px] text-rose-400">{errorMsg}</span>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <button
        onClick={toggleMic}
        disabled={forceMuted}
        title={forceMuted ? 'Muted by host' : micMuted ? 'Unmute Mic' : 'Mute Mic'}
        className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
          forceMuted
            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 opacity-75 cursor-not-allowed'
            : micMuted
              ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
              : talking
                ? 'bg-emerald-500/30 text-emerald-200 border-emerald-400 ring-2 ring-emerald-400/70'
                : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
        }`}
      >
        {micMuted || forceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
        {forceMuted ? 'Host Muted' : micMuted ? 'Muted' : 'Mic On'}
      </button>

      <button
        onClick={toggleSpeaker}
        title={speakerMuted ? 'Unmute Voice Chat Speakers' : 'Mute Voice Chat Speakers'}
        className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-bold border ${
          speakerMuted
            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
            : 'bg-slate-800 text-slate-200 border-slate-700'
        }`}
      >
        {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        <span>{speakerMuted ? 'Voice Off' : 'Voice Audio'}</span>
      </button>

      <span className="text-[10px] text-slate-400 px-1">{peerCount} connected</span>

      <button
        onClick={() => void recoverVoiceSession(true)}
        disabled={reconnecting}
        title="Reconnect Voice Chat"
        className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-60"
      >
        <RefreshCw className={`w-3 h-3 ${reconnecting ? 'animate-spin' : ''}`} />
        <span>Reconnect</span>
      </button>

      <button
        onClick={handleLeave}
        title="Leave Voice Chat"
        className="px-2 py-1.5 rounded-lg text-[10px] font-bold bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 border border-rose-500/40"
      >
        Leave Voice
      </button>

      {errorMsg && <span className="text-[10px] text-rose-400">{errorMsg}</span>}
    </div>
  );
}
