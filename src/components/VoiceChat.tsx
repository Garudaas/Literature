import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneCall, PhoneOff, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface VoiceChatProps {
  gameId: string;
  userId: string;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function VoiceChat({ gameId, userId }: VoiceChatProps) {
  const [joined, setJoined] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [peerCount, setPeerCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef>(new Map());
  const audiosRef = useRef>(new Map());
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const updatePeerCount = () => {
    setPeerCount(peersRef.current.size);
  };

  const cleanupPeer = (peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerId);
    }
    const audio = audiosRef.current.get(peerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      audiosRef.current.delete(peerId);
    }
    updatePeerCount();
  };

  const cleanupAll = () => {
    Array.from(peersRef.current.keys()).forEach(cleanupPeer);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    setJoined(false);
    setPeerCount(0);
  };

  useEffect(() => {
    return () => cleanupAll();
  }, [gameId]);

  const createPeerConnection = (peerId: string) => {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current.set(peerId, pc);
    updatePeerCount();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && channelRef.current) {
        channelRef.current.send({
          type: 'broadcast',
          event: 'voice-signal',
          payload: { from: userId, to: peerId, kind: 'ice', candidate: e.candidate },
        });
      }
    };

    pc.ontrack = (e) => {
      let audio = audiosRef.current.get(peerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audiosRef.current.set(peerId, audio);
      }
      audio.srcObject = e.streams[0];
      audio.muted = deafened;
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        cleanupPeer(peerId);
      }
    };

    return pc;
  };

  const joinVoice = async () => {
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localStreamRef.current = stream;

      const ch = supabase.channel(`voice-room-${gameId}`, {
        config: { broadcast: { self: false } },
      });
      channelRef.current = ch;

      ch.on('broadcast', { event: 'voice-join' }, async ({ payload }) => {
        const peerId = payload?.userId as string;
        if (!peerId || peerId === userId) return;
        const pc = createPeerConnection(peerId);
        // Deterministic offerer so both sides don't offer at once
        if (userId < peerId) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ch.send({
            type: 'broadcast',
            event: 'voice-signal',
            payload: { from: userId, to: peerId, kind: 'offer', sdp: offer },
          });
        } else {
          // Announce back so the lower-ID peer initiates the offer
          ch.send({
            type: 'broadcast',
            event: 'voice-join',
            payload: { userId },
          });
        }
      });

      ch.on('broadcast', { event: 'voice-leave' }, ({ payload }) => {
        if (payload?.userId) cleanupPeer(payload.userId);
      });

      ch.on('broadcast', { event: 'voice-signal' }, async ({ payload }) => {
        if (!payload || payload.to !== userId) return;
        const peerId = payload.from as string;
        const pc = createPeerConnection(peerId);
        if (payload.kind === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ch.send({
            type: 'broadcast',
            event: 'voice-signal',
            payload: { from: userId, to: peerId, kind: 'answer', sdp: answer },
          });
        } else if (payload.kind === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          }
        } else if (payload.kind === 'ice' && payload.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        }
      });

      await ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          ch.send({ type: 'broadcast', event: 'voice-join', payload: { userId } });
        }
      });

      setJoined(true);
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
    }
  };

  const leaveVoice = () => {
    channelRef.current?.send({
      type: 'broadcast',
      event: 'voice-leave',
      payload: { userId },
    });
    cleanupAll();
  };

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleDeafen = () => {
    const next = !deafened;
    setDeafened(next);
    audiosRef.current.forEach((audio) => {
      audio.muted = next;
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {!joined ? (
        <button
          onClick={joinVoice}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-500/40 transition"
        >
          <PhoneCall className="w-3.5 h-3.5" />
          Join Voice
        </button>
      ) : (
        <>
          <button
            onClick={toggleMic}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
              micMuted
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
            }`}
          >
            {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            {micMuted ? 'Muted' : 'Mic On'}
          </button>
          <button
            onClick={toggleDeafen}
            title={deafened ? 'Unmute others' : 'Mute others'}
            className="p-1.5 rounded-lg text-[11px] bg-slate-800 text-slate-200 border border-slate-700"
          >
            {deafened ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-teal-300" />}
          </button>
          <span className="text-[10px] text-slate-400 px-1">{peerCount} connected</span>
          <button
            onClick={leaveVoice}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/40"
          >
            <PhoneOff className="w-3 h-3" />
          </button>
        </>
      )}
      {errorMsg && <span className="text-[10px] text-rose-400">{errorMsg}</span>}
    </div>
  );
}
