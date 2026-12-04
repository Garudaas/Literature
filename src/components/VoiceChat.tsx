import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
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
      <span title="In voice chat" className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-400">
        <Mic className="w-3 h-3" />
      </span>
    );
  }
  if (status === 'muted') {
    return (
      <span title={hostMuted ? 'Muted by host' : 'Muted'} className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-rose-500/15 text-rose-400">
        <MicOff className="w-3 h-3" />
      </span>
    );
  }
  return (
    <span title={hostMuted ? 'Host muted (not in voice)' : 'Not in voice chat'} className="inline-flex items-center justify-center text-xs leading-none">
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

const ICE_SERVERS = {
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
  const [errorMsg, setErrorMsg] = useState('');

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef(new Map());
  const audioElsRef = useRef(new Map());
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const statusChRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastTrackedStatusRef = useRef<VoiceUserStatus>('off');
  const localMutedRef = useRef<string[]>(localMutedPeerIds);
  const speakerMutedRef = useRef<boolean>(speakerMuted);

  useEffect(() => {
    localMutedRef.current = localMutedPeerIds;
    audioElsRef.current?.forEach((audio: HTMLAudioElement, peerId: string) => {
      audio.muted = speakerMutedRef.current || localMutedPeerIds.includes(peerId);
    });
  }, [localMutedPeerIds]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    audioElsRef.current?.forEach((audio: HTMLAudioElement, peerId: string) => {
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
          lastTrackedStatusRef.current = currentVoiceStatus;
          await sch.track({ status: currentVoiceStatus });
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

  const updateCount = () => {
    setPeerCount(peersRef.current ? peersRef.current.size : 0);
  };

  const removePeer = (peerId: string) => {
    const pc = peersRef.current?.get(peerId) as RTCPeerConnection | undefined;
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore close errors
      }
      peersRef.current.delete(peerId);
    }
    const audio = audioElsRef.current?.get(peerId) as HTMLAudioElement | undefined;
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      audioElsRef.current.delete(peerId);
    }
    updateCount();
  };

  const leaveVoice = () => {
    try {
      if (peersRef.current) {
        Array.from(peersRef.current.keys()).forEach((k) => removePeer(String(k)));
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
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
    setJoined(false);
    setTalking(false);
    setPeerCount(0);
  };

  useEffect(() => {
    return () => {
      leaveVoice();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomChannel]);

  useEffect(() => {
    if (forceMuted) {
      setMicMuted(true);
      setTalking(false);
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
  }, [forceMuted]);

  useEffect(() => {
    if (!joined || !localStreamRef.current || forceMuted || micMuted) {
      setTalking(false);
      return;
    }
    let iv: number | undefined;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current || new AC();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(localStreamRef.current);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      iv = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        setTalking(avg > 12);
      }, 180);
    } catch {
      // ignore AudioContext errors
    }

    return () => {
      if (iv) window.clearInterval(iv);
    };
  }, [joined, forceMuted, micMuted]);

  const getOrCreatePeer = (remoteId: string): RTCPeerConnection => {
    const existing = peersRef.current.get(remoteId) as RTCPeerConnection | undefined;
    if (existing) return existing;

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
      let audio = audioElsRef.current.get(remoteId) as HTMLAudioElement | undefined;
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        document.body.appendChild(audio);
        audioElsRef.current.set(remoteId, audio);
      }
      audio.srcObject = e.streams[0];
      audio.muted = speakerMutedRef.current || localMutedRef.current.includes(remoteId);
      audio.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        removePeer(remoteId);
      }
    };

    return pc;
  };

  const joinVoice = async () => {
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const shouldMute = forceMuted || getUserPreferences().voiceAutoMute;
      if (shouldMute) {
        stream.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        setMicMuted(true);
      } else {
        setMicMuted(false);
      }
      localStreamRef.current = stream;

      const ch = supabase.channel(roomChannel, {
        config: { broadcast: { self: false } },
      });
      channelRef.current = ch;

      ch.on('broadcast', { event: 'join' }, async ({ payload }) => {
        if (!payload?.from || payload.from === userId) return;
        const pc = getOrCreatePeer(payload.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ch.send({
          type: 'broadcast',
          event: 'offer',
          payload: { from: userId, to: payload.from, sdp: offer },
        });
      });

      ch.on('broadcast', { event: 'offer' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from) return;
        const pc = getOrCreatePeer(payload.from);
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ch.send({
          type: 'broadcast',
          event: 'answer',
          payload: { from: userId, to: payload.from, sdp: answer },
        });
      });

      ch.on('broadcast', { event: 'answer' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from) return;
        const pc = peersRef.current.get(payload.from) as RTCPeerConnection | undefined;
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      });

      ch.on('broadcast', { event: 'ice' }, async ({ payload }) => {
        if (payload?.to !== userId || !payload?.from || !payload?.candidate) return;
        const pc = peersRef.current.get(payload.from) as RTCPeerConnection | undefined;
        if (pc) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {
            // ignore late ICE candidate
          }
        }
      });

      ch.on('broadcast', { event: 'leave' }, ({ payload }) => {
        if (payload?.from) removePeer(payload.from);
      });

      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          ch.send({
            type: 'broadcast',
            event: 'join',
            payload: { from: userId, name: displayName },
          });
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
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleSpeaker = () => {
    setSpeakerMuted((v) => !v);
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
    <div className="flex items-center gap-1.5">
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
        onClick={handleLeave}
        title="Leave Voice Chat"
        className="px-2 py-1.5 rounded-lg text-[10px] font-bold bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 border border-rose-500/40"
      >
        Leave Voice
      </button>
    </div>
  );
}
