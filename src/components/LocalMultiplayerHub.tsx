import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import confetti from 'canvas-confetti';
import { ArrowLeft, Camera, Check, Copy, QrCode, Users, Wifi } from 'lucide-react';
import {
  AIDifficulty,
  ALL_SETS,
  buildShuffledDeck,
  cardLabel,
  chooseIntelligentAIMove,
  computeTeamScores,
  generateRoomCode,
  getSuitMeta,
  groupCardsByHierarchy,
  parseCardTokens,
  sortCards,
} from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { getUserPreferences } from './SettingsPage';

type LocalMode = 'menu' | 'p2p-host' | 'p2p-join' | 'ws-connect' | 'room';

interface LocalPlayer {
  id: string;
  name: string;
  team: 'A' | 'B' | null;
  isAi: boolean;
  isReady: boolean;
  seatIndex: number;
}

interface LocalCard {
  id: string;
  ownerId: string;
  suit: string;
  rank: string;
  setKey: string;
  isOnTable: boolean;
  claimedByTeam: 'A' | 'B' | null;
}

interface LocalPendingCall {
  callerId: string;
  targetId: string;
  setKey: string;
  suit: string;
  rank: string;
  isIntraTeam: boolean;
  targetHasCard: boolean;
  status: 'awaiting_target' | 'collected' | 'missed' | 'tick' | 'wrong_reveal';
  revealOwners?: Array<{ rank: string; suit: string; ownerName: string; ownerTeam?: 'A' | 'B' }>;
}

interface LocalMatchState {
  roomCode: string;
  hostId: string;
  teamSize: 3 | 4;
  aiDifficulty: AIDifficulty;
  phase: 'waiting' | 'playing';
  players: LocalPlayer[];
  cards: LocalCard[];
  claimedSets: Record<string, 'A' | 'B'>;
  currentTurnId: string | null;
  pendingCall: LocalPendingCall | null;
  moves: Array<{ id: string; message: string }>;
}

const AI_NAMES = ['Aria (AI)', 'Liam (AI)', 'Neha (AI)', 'Rohan (AI)', 'Maya (AI)', 'Dev (AI)', 'Zara (AI)', 'Noah (AI)'];

function ColoredCardText({ text }: { text: string }) {
  return (
    <>
      {parseCardTokens(text).map((tok, i) =>
        tok.colorClass ? (
          <span key={i} className={`inline-block px-1.5 py-0.5 mx-0.5 rounded bg-white font-bold ${tok.colorClass}`}>
            {tok.text}
          </span>
        ) : (
          <span key={i}>{tok.text}</span>
        )
      )}
    </>
  );
}

function QrScannerModal({
  title,
  onScanned,
  onClose,
}: {
  title: string;
  onScanned: (text: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [camErr, setCamErr] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let stopped = false;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = videoRef.current;
        if (!v) return;
        v.srcObject = stream;
        await v.play();

        const tick = () => {
          if (stopped) return;
          const canvas = canvasRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA && canvas) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                onScanned(code.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setCamErr('Camera unavailable or permission denied. Use Paste Code instead.');
      }
    };

    start();
    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onScanned]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-sm w-full bg-slate-900 border border-teal-500/50 rounded-3xl p-5 space-y-3 text-center">
        <div className="text-sm font-bold text-white">{title}</div>
        {camErr ? (
          <div className="text-xs text-rose-300 py-6">{camErr}</div>
        ) : (
          <div className="relative overflow-hidden rounded-2xl border border-slate-700 bg-black">
            <video ref={videoRef} playsInline muted className="w-full h-64 object-cover" />
            <canvas ref={canvasRef} className="hidden" />
          </div>
        )}
        <button onClick={onClose} className="w-full py-2 rounded-xl text-xs font-bold bg-slate-800 text-slate-200">
          Close Camera
        </button>
      </div>
    </div>
  );
}

function waitIceComplete(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = window.setTimeout(resolve, 2500);
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(t);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function encodeSignal(obj: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
}

function decodeSignal<T>(raw: string): T {
  return JSON.parse(decodeURIComponent(escape(atob(raw.trim()))));
}

export function LocalMultiplayerHub({ initialName = '', onBack }: { initialName?: string; onBack: () => void }) {
  const prefs = getUserPreferences();
  const [myId] = useState(() => `loc_${Math.random().toString(36).slice(2, 10)}`);
  const [playerName, setPlayerName] = useState(() => initialName || `Player-${Math.floor(10 + Math.random() * 89)}`);
  const [mode, setMode] = useState<LocalMode>('menu');
  const [transportType, setTransportType] = useState<'p2p' | 'ws'>('p2p');
  const [isHost, setIsHost] = useState(false);

  // WebSocket (Option 2) state
  const defaultWsUrl =
    typeof window !== 'undefined' && window.location.protocol.startsWith('http')
      ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`
      : 'ws://192.168.1.10:3000/ws';
  const [wsUrl, setWsUrl] = useState(defaultWsUrl);
  const [wsRoomCode, setWsRoomCode] = useState('');
  const wsRef = useRef<WebSocket | null>(null);

  // WebRTC P2P (Option 1) state
  const peersRef = useRef>(new Map());
  const pendingPcRef = useRef<{ pc: RTCPeerConnection; dc: RTCDataChannel | null; peerId: string } | null>(null);
  const [offerQrUrl, setOfferQrUrl] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [joinOfferInput, setJoinOfferInput] = useState('');
  const [answerQrUrl, setAnswerQrUrl] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [scannerTarget, setScannerTarget] = useState<'host-answer' | 'join-offer' | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Shared match state (Host owns & broadcasts)
  const [match, setMatch] = useState<LocalMatchState | null>(null);
  const matchRef = useRef<LocalMatchState | null>(null);
  const [selectedSetKey, setSelectedSetKey] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState<string | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const lastCallSigRef = useRef('');

  useEffect(() => {
    matchRef.current = match;
  }, [match]);

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      peersRef.current.forEach((p) => {
        try { p.dc?.close(); p.pc.close(); } catch {}
      });
      peersRef.current.clear();
    };
  }, []);

  const broadcastState = (nextState: LocalMatchState) => {
    setMatch(nextState);
    matchRef.current = nextState;
    const msg = JSON.stringify({ type: 'state_sync', state: nextState });
    if (transportType === 'ws' && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'broadcast', roomCode: nextState.roomCode, payload: { type: 'state_sync', state: nextState } }));
    } else if (transportType === 'p2p') {
      peersRef.current.forEach((p) => {
        if (p.dc?.readyState === 'open') p.dc.send(msg);
      });
    }
  };

  const sendActionToHost = (action: Record<string, unknown>) => {
    if (isHost) {
      handleHostAction(action);
      return;
    }
    if (transportType === 'ws' && wsRef.current?.readyState === WebSocket.OPEN && matchRef.current) {
      wsRef.current.send(JSON.stringify({ type: 'to_host', roomCode: matchRef.current.roomCode, payload: action }));
    } else if (transportType === 'p2p') {
      const hostPeer = Array.from(peersRef.current.values())[0];
      if (hostPeer?.dc?.readyState === 'open') {
        hostPeer.dc.send(JSON.stringify(action));
      }
    }
  };

  const applySoundForState = (g: LocalMatchState) => {
    const sig = g.pendingCall ? `${g.pendingCall.callerId}_${g.pendingCall.rank}_${g.pendingCall.status}` : '';
    if (sig && sig !== lastCallSigRef.current) {
      lastCallSigRef.current = sig;
      const st = g.pendingCall!.status;
      if (st === 'awaiting_target') {
        if (g.pendingCall!.targetId === myId) sound.targetedCallAlert();
        else if (g.pendingCall!.isIntraTeam) sound.intraAsk();
        else sound.ask();
      } else if (st === 'collected') sound.collected();
      else if (st === 'missed') sound.missed();
      else if (st === 'tick') {
        sound.tick();
        sound.victory();
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
      } else if (st === 'wrong_reveal') sound.sadWrong();
    }
  };

  const handleHostAction = (action: Record<string, unknown>) => {
    const cur = matchRef.current;
    if (!cur) return;

    if (action.type === 'hello') {
      const pid = String(action.playerId);
      const pname = String(action.name || 'Player');
      if (cur.players.some((p) => p.id === pid)) {
        broadcastState(cur);
        return;
      }
      const next: LocalMatchState = {
        ...cur,
        players: [...cur.players, { id: pid, name: pname, team: null, isAi: false, isReady: false, seatIndex: 0 }],
      };
      broadcastState(next);
      return;
    }

    if (action.type === 'choose_team' && cur.phase === 'waiting') {
      const pid = String(action.playerId);
      const team = action.team as 'A' | 'B';
      if (cur.players.filter((p) => p.team === team).length >= cur.teamSize) return;
      const next: LocalMatchState = {
        ...cur,
        players: cur.players.map((p) => (p.id === pid ? { ...p, team, isReady: false } : p)),
      };
      broadcastState(next);
      return;
    }

    if (action.type === 'toggle_ready' && cur.phase === 'waiting') {
      const pid = String(action.playerId);
      const next: LocalMatchState = {
        ...cur,
        players: cur.players.map((p) => (p.id === pid && p.team ? { ...p, isReady: !p.isReady } : p)),
      };
      broadcastState(next);
      return;
    }

    if (action.type === 'call_card' && cur.phase === 'playing' && !cur.pendingCall) {
      const caller = cur.players.find((p) => p.id === action.callerId);
      const target = cur.players.find((p) => p.id === action.targetId);
      const setKey = String(action.setKey);
      const rank = String(action.rank);
      const setObj = ALL_SETS.find((s) => s.key === setKey);
      if (!caller || !target || !setObj || cur.claimedSets[setKey]) return;

      const isIntraTeam = caller.team === target.team;
      let nextCards = [...cur.cards];
      const tableEmpty = !nextCards.some((c) => c.isOnTable && !c.claimedByTeam);
      if (isIntraTeam && tableEmpty) {
        nextCards = nextCards.map((c) =>
          c.ownerId === caller.id && c.setKey === setKey ? { ...c, isOnTable: true } : c
        );
      }

      const holder = nextCards.find((c) => c.setKey === setKey && c.rank === rank && !c.isOnTable && !c.claimedByTeam);
      const targetHasCard = holder?.ownerId === target.id;

      const next: LocalMatchState = {
        ...cur,
        cards: nextCards,
        pendingCall: {
          callerId: caller.id,
          targetId: target.id,
          setKey,
          suit: setObj.suit,
          rank,
          isIntraTeam,
          targetHasCard,
          status: 'awaiting_target',
        },
        moves: [{ id: `${Date.now()}`, message: `${caller.name} asks ${target.name} for ${cardLabel(setObj.suit, rank)}.` }, ...cur.moves].slice(0, 50),
      };
      applySoundForState(next);
      broadcastState(next);
      return;
    }

    if (action.type === 'resolve_call' && cur.phase === 'playing' && cur.pendingCall?.status === 'awaiting_target') {
      const pc = cur.pendingCall;
      const caller = cur.players.find((p) => p.id === pc.callerId)!;
      const target = cur.players.find((p) => p.id === pc.targetId)!;
      const setObj = ALL_SETS.find((s) => s.key === pc.setKey)!;

      if (pc.targetHasCard) {
        let nextCards = cur.cards.map((c) => {
          if (c.setKey !== pc.setKey || c.rank !== pc.rank) return c;
          return pc.isIntraTeam ? { ...c, isOnTable: true } : { ...c, ownerId: caller.id };
        });

        const setCardsNow = nextCards.filter((c) => c.setKey === pc.setKey);
        const allOnTable = pc.isIntraTeam && setCardsNow.every((c) => c.isOnTable);
        const callerHasAll6 = !pc.isIntraTeam && setCardsNow.every((c) => c.ownerId === caller.id);

        if (allOnTable || callerHasAll6) {
          const team = caller.team || 'A';
          nextCards = nextCards.map((c) => (c.setKey === pc.setKey ? { ...c, claimedByTeam: team, isOnTable: false } : c));
          const nextClaimed = { ...cur.claimedSets, [pc.setKey]: team };
          const next: LocalMatchState = {
            ...cur,
            cards: nextCards,
            claimedSets: nextClaimed,
            pendingCall: { ...pc, status: 'tick' },
            moves: [{ id: `${Date.now()}`, message: `🎉 ${caller.name}'s team collected ${setObj.label} (+${setObj.points} pts)!` }, ...cur.moves].slice(0, 50),
          };
          applySoundForState(next);
          broadcastState(next);
          window.setTimeout(() => {
            if (matchRef.current) broadcastState({ ...matchRef.current, pendingCall: null });
          }, 2600);
        } else {
          const next: LocalMatchState = {
            ...cur,
            cards: nextCards,
            pendingCall: { ...pc, status: 'collected' },
            moves: [{ id: `${Date.now()}`, message: `✅ ${target.name} handed over ${cardLabel(pc.suit, pc.rank)} to ${caller.name}.` }, ...cur.moves].slice(0, 50),
          };
          applySoundForState(next);
          broadcastState(next);
          window.setTimeout(() => {
            if (matchRef.current) broadcastState({ ...matchRef.current, pendingCall: null });
          }, 2400);
        }
      } else if (pc.isIntraTeam) {
        const revealOwners = cur.cards
          .filter((c) => c.setKey === pc.setKey && !c.isOnTable && !c.claimedByTeam)
          .map((c) => {
            const owner = cur.players.find((p) => p.id === c.ownerId);
            return { rank: c.rank, suit: c.suit, ownerName: owner?.name || 'Unknown', ownerTeam: owner?.team || undefined };
          });
        const next: LocalMatchState = {
          ...cur,
          pendingCall: { ...pc, status: 'wrong_reveal', revealOwners },
          moves: [{ id: `${Date.now()}`, message: `❌ Wrong team call! ${target.name} did NOT have ${cardLabel(pc.suit, pc.rank)}. Set forfeited!` }, ...cur.moves].slice(0, 50),
        };
        applySoundForState(next);
        broadcastState(next);
      } else {
        const next: LocalMatchState = {
          ...cur,
          pendingCall: { ...pc, status: 'missed' },
          moves: [{ id: `${Date.now()}`, message: `❌ ${target.name} does not have ${cardLabel(pc.suit, pc.rank)}. Turn passes to ${target.name}.` }, ...cur.moves].slice(0, 50),
        };
        applySoundForState(next);
        broadcastState(next);
        window.setTimeout(() => {
          if (matchRef.current) broadcastState({ ...matchRef.current, pendingCall: null, currentTurnId: target.id });
        }, 2400);
      }
      return;
    }

    if (action.type === 'close_wrong' && cur.pendingCall?.status === 'wrong_reveal') {
      const pc = cur.pendingCall;
      const caller = cur.players.find((p) => p.id === pc.callerId)!;
      const oppTeam: 'A' | 'B' = caller.team === 'A' ? 'B' : 'A';
      const nextOpp = cur.players.find((p) => p.team === oppTeam);
      const next: LocalMatchState = {
        ...cur,
        cards: cur.cards.map((c) => (c.setKey === pc.setKey ? { ...c, claimedByTeam: oppTeam, isOnTable: false } : c)),
        claimedSets: { ...cur.claimedSets, [pc.setKey]: oppTeam },
        pendingCall: null,
        currentTurnId: nextOpp?.id || cur.currentTurnId,
      };
      sound.joyfulTrumpet();
      broadcastState(next);
    }
  };

  // Host runs AI turns automatically
  useEffect(() => {
    if (!isHost || !match || match.phase !== 'playing') return;
    const activePlayer = match.players.find((p) => p.id === match.currentTurnId);

    if (!match.pendingCall && activePlayer?.isAi && activePlayer.team) {
      const timer = window.setTimeout(() => {
        const aiHand = match.cards.filter((c) => c.ownerId === activePlayer.id && !c.isOnTable && !c.claimedByTeam);
        const tableCards = match.cards.filter((c) => c.isOnTable && !c.claimedByTeam);
        const countFor = (pid: string) => match.cards.filter((c) => c.ownerId === pid && !c.isOnTable && !c.claimedByTeam).length;

        const move = chooseIntelligentAIMove({
          aiPlayer: { id: activePlayer.id, name: activePlayer.name, team: activePlayer.team!, cardCount: aiHand.length },
          allPlayers: match.players.filter((p) => p.team).map((p) => ({ id: p.id, name: p.name, team: p.team!, cardCount: countFor(p.id) })),
          aiHand: aiHand.map((c) => ({ setKey: c.setKey, rank: c.rank })),
          tableCards: tableCards.map((c) => ({ setKey: c.setKey, rank: c.rank })),
          claimedSets: match.claimedSets,
          lockedSetKey: tableCards[0]?.setKey || null,
          moveMessagesNewestFirst: match.moves.map((m) => m.message),
          difficulty: match.aiDifficulty,
        });
        if (move) {
          handleHostAction({ type: 'call_card', callerId: activePlayer.id, targetId: String(move.targetId), setKey: move.setKey, rank: move.rank });
        }
      }, 1200);
      return () => window.clearTimeout(timer);
    }

    if (match.pendingCall?.status === 'awaiting_target') {
      const target = match.players.find((p) => p.id === match.pendingCall!.targetId);
      if (target?.isAi) {
        const timer = window.setTimeout(() => handleHostAction({ type: 'resolve_call' }), 1000);
        return () => window.clearTimeout(timer);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, match?.phase, match?.currentTurnId, match?.pendingCall]);

  // --- Option 1: P2P Host & Join ---
  const initP2PHost = async () => {
    setErrorMsg('');
    setTransportType('p2p');
    setIsHost(true);
    const initial: LocalMatchState = {
      roomCode: generateRoomCode(),
      hostId: myId,
      teamSize: 3,
      aiDifficulty: prefs.defaultAiDifficulty,
      phase: 'waiting',
      players: [{ id: myId, name: playerName.trim() || 'Host', team: null, isAi: false, isReady: false, seatIndex: 0 }],
      cards: [],
      claimedSets: {},
      currentTurnId: null,
      pendingCall: null,
      moves: [],
    };
    setMatch(initial);
    matchRef.current = initial;
    setMode('p2p-host');
  };

  const generateHostOffer = async () => {
    setErrorMsg('');
    const peerId = `peer_${Math.random().toString(36).slice(2, 8)}`;
    const pc = new RTCPeerConnection({ iceServers: [] });
    const dc = pc.createDataChannel('literature');
    pendingPcRef.current = { pc, dc, peerId };

    dc.onopen = () => {
      peersRef.current.set(peerId, { pc, dc });
      pendingPcRef.current = null;
      setOfferQrUrl('');
      setOfferCode('');
      setAnswerInput('');
      setStatusMsg('Friend connected!');
      if (matchRef.current) dc.send(JSON.stringify({ type: 'state_sync', state: matchRef.current }));
    };
    dc.onmessage = (ev) => {
      try {
        handleHostAction(JSON.parse(ev.data));
      } catch {}
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitIceComplete(pc);
    const code = encodeSignal({ sdp: pc.localDescription });
    setOfferCode(code);
    setOfferQrUrl(await QRCode.toDataURL(code, { width: 220, margin: 1 }));
  };

  const acceptFriendAnswer = async (rawCode: string) => {
    setErrorMsg('');
    try {
      const pending = pendingPcRef.current;
      if (!pending) throw new Error('Generate an invite QR/code first.');
      const parsed = decodeSignal<{ sdp: RTCSessionDescriptionInit }>(rawCode);
      await pending.pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid answer code.');
    }
  };

  const joinAcceptOffer = async (rawCode: string) => {
    setErrorMsg('');
    try {
      setTransportType('p2p');
      setIsHost(false);
      const parsed = decodeSignal<{ sdp: RTCSessionDescriptionInit }>(rawCode);
      const pc = new RTCPeerConnection({ iceServers: [] });
      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        peersRef.current.set('host', { pc, dc });
        dc.onopen = () => {
          dc.send(JSON.stringify({ type: 'hello', playerId: myId, name: playerName.trim() || 'Player' }));
          setMode('room');
        };
        dc.onmessage = (m) => {
          try {
            const payload = JSON.parse(m.data);
            if (payload.type === 'state_sync') {
              setMatch(payload.state);
              applySoundForState(payload.state);
            }
          } catch {}
        };
      };
      await pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitIceComplete(pc);
      const ansCode = encodeSignal({ sdp: pc.localDescription });
      setAnswerCode(ansCode);
      setAnswerQrUrl(await QRCode.toDataURL(ansCode, { width: 220, margin: 1 }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid host QR/code.');
    }
  };

  // --- Option 2: Laptop Local Wi-Fi WebSocket ---
  const connectWsRoom = (create: boolean) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      const ws = new WebSocket(wsUrl.trim());
      wsRef.current = ws;
      setTransportType('ws');

      const code = create ? generateRoomCode() : wsRoomCode.trim().toUpperCase();
      if (!create && !code) {
        setErrorMsg('Enter the 6-digit room code.');
        return;
      }

      ws.onopen = () => {
        if (create) {
          setIsHost(true);
          const initial: LocalMatchState = {
            roomCode: code,
            hostId: myId,
            teamSize: 3,
            aiDifficulty: prefs.defaultAiDifficulty,
            phase: 'waiting',
            players: [{ id: myId, name: playerName.trim() || 'Host', team: null, isAi: false, isReady: false, seatIndex: 0 }],
            cards: [],
            claimedSets: {},
            currentTurnId: null,
            pendingCall: null,
            moves: [],
          };
          setMatch(initial);
          matchRef.current = initial;
          ws.send(JSON.stringify({ type: 'create_room', roomCode: code, clientId: myId }));
          setMode('room');
        } else {
          setIsHost(false);
          ws.send(JSON.stringify({ type: 'join_room', roomCode: code, clientId: myId, name: playerName.trim() || 'Player' }));
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'room_error') {
            setErrorMsg(msg.message);
          } else if (msg.type === 'room_joined') {
            ws.send(JSON.stringify({ type: 'to_host', roomCode: code, payload: { type: 'hello', playerId: myId, name: playerName.trim() || 'Player' } }));
            setMode('room');
          } else if (msg.type === 'peer_joined' && matchRef.current) {
            handleHostAction({ type: 'hello', playerId: msg.clientId, name: msg.name });
          } else if (msg.type === 'state_sync') {
            setMatch(msg.state);
            applySoundForState(msg.state);
          } else if (msg.type === 'host_closed') {
            setErrorMsg('The local host closed the room.');
            setMode('menu');
          } else if (isHost) {
            handleHostAction(msg);
          }
        } catch {}
      };

      ws.onerror = () => setErrorMsg('Could not connect to Local Wi-Fi Server. Check the WS URL and make sure npm run local-host is running.');
    } catch {
      setErrorMsg('Invalid WebSocket URL.');
    }
  };

  // --- Host Waiting Room Helpers ---
  const hostFillAI = () => {
    if (!isHost || !match) return;
    const teamA = match.players.filter((p) => p.team === 'A');
    const teamB = match.players.filter((p) => p.team === 'B');
    const used = new Set(match.players.map((p) => p.name));
    const pool = AI_NAMES.filter((n) => !used.has(n));
    const nextPlayers = [...match.players];

    for (let i = teamA.length; i < match.teamSize; i++) {
      nextPlayers.push({ id: `ai_a_${i}_${Date.now()}`, name: pool.shift() || `Bot A${i}`, team: 'A', isAi: true, isReady: true, seatIndex: 0 });
    }
    for (let i = teamB.length; i < match.teamSize; i++) {
      nextPlayers.push({ id: `ai_b_${i}_${Date.now()}`, name: pool.shift() || `Bot B${i}`, team: 'B', isAi: true, isReady: true, seatIndex: 0 });
    }
    broadcastState({ ...match, players: nextPlayers });
  };

  const hostStartMatch = () => {
    if (!isHost || !match) return;
    const teamA = match.players.filter((p) => p.team === 'A');
    const teamB = match.players.filter((p) => p.team === 'B');
    if (teamA.length !== match.teamSize || teamB.length !== match.teamSize) return;
    const ordered: LocalPlayer[] = [];
    for (let i = 0; i < match.teamSize; i++) {
      ordered.push({ ...teamA[i], seatIndex: ordered.length }, { ...teamB[i], seatIndex: ordered.length + 1 });
    }
    const deck = buildShuffledDeck();
    const dealt: LocalCard[] = deck.map((c, idx) => ({
      id: `c_${idx}`,
      ownerId: ordered[idx % ordered.length].id,
      suit: c.suit,
      rank: c.rank,
      setKey: c.setKey,
      isOnTable: false,
      claimedByTeam: null,
    }));
    broadcastState({
      ...match,
      phase: 'playing',
      players: ordered,
      cards: dealt,
      claimedSets: {},
      currentTurnId: ordered[0].id,
      pendingCall: null,
      moves: [{ id: `${Date.now()}`, message: `Cards dealt to ${ordered.length} players. ${ordered[0].name} goes first.` }],
    });
  };

  const copyText = (txt: string) => {
    navigator.clipboard?.writeText(txt);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  if (mode === 'menu') {
    return (
      <div className="min-h-screen p-4 sm:p-6 flex items-center justify-center">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-5 shadow-2xl">
          <button onClick={onBack} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
          </button>
          <div className="space-y-1">
            <h2 className="text-2xl font-extrabold text-white flex items-center gap-2">
              <Wifi className="w-6 h-6 text-teal-400" />
              Local Wi-Fi Play (Offline)
            </h2>
            <p className="text-xs text-slate-400">Play teamed 3v3 or 4v4 matches over the same Wi-Fi or Hotspot with zero internet.</p>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Your Display Name</label>
            <input
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              maxLength={16}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
            />
          </div>

          <div className="space-y-3 pt-2">
            <div className="rounded-2xl border border-teal-500/40 bg-teal-500/10 p-4 space-y-2.5">
              <div className="text-sm font-bold text-teal-200 flex items-center gap-2">
                <QrCode className="w-4 h-4" />
                Option 1: Phones-Only QR / Code P2P (Zero Server)
              </div>
              <p className="text-[11px] text-slate-300">Works on phones over a Hotspot with Mobile Data OFF. Pair by scanning QR codes.</p>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={initP2PHost} className="py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white">
                  Host QR Room
                </button>
                <button onClick={() => setMode('p2p-join')} className="py-2.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-teal-200 border border-teal-500/40">
                  Join via QR / Code
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2.5">
              <div className="text-sm font-bold text-amber-200 flex items-center gap-2">
                <Users className="w-4 h-4" />
                Option 2: Laptop Local Wi-Fi Server (6-Digit Code)
              </div>
              <p className="text-[11px] text-slate-300">One PC runs <code>npm run local-host</code>; everyone joins with a 6-digit code.</p>
              <button onClick={() => setMode('ws-connect')} className="w-full py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950">
                Open Wi-Fi Room Lobby
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'p2p-join') {
    return (
      <div className="min-h-screen p-4 sm:p-6 flex items-center justify-center">
        {scannerTarget === 'join-offer' && (
          <QrScannerModal
            title="Scan Host's Invite QR Code"
            onScanned={(txt) => {
              setScannerTarget(null);
              joinAcceptOffer(txt);
            }}
            onClose={() => setScannerTarget(null)}
          />
        )}
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4">
          <button onClick={() => setMode('menu')} className="text-xs text-slate-400 hover:text-white">← Back</button>
          <h3 className="text-lg font-extrabold text-white">Join Phones-Only Room</h3>
          {errorMsg && <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/40 rounded-xl p-2.5">{errorMsg}</div>}

          {!answerCode ? (
            <div className="space-y-3">
              <button
                onClick={() => setScannerTarget('join-offer')}
                className="w-full py-3 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" /> Scan Host QR Code
              </button>
              <div className="text-center text-[11px] text-slate-500">— or paste Host Invite Code —</div>
              <textarea
                value={joinOfferInput}
                onChange={(e) => setJoinOfferInput(e.target.value)}
                rows={3}
                placeholder="Paste invite code from host..."
                className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
              />
              <button
                disabled={!joinOfferInput.trim()}
                onClick={() => joinAcceptOffer(joinOfferInput)}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-amber-500 text-slate-950 disabled:opacity-40"
              >
                Generate Reply QR
              </button>
            </div>
          ) : (
            <div className="space-y-3 text-center">
              <div className="text-xs font-bold text-teal-300">Show this Answer QR to the Host to scan:</div>
              {answerQrUrl && <img src={answerQrUrl} alt="Answer QR" className="mx-auto rounded-xl border border-slate-700 bg-white p-2" />}
              <button onClick={() => copyText(answerCode)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 text-slate-200">
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Copied Answer!' : 'Copy Answer Code'}
              </button>
              <div className="text-[11px] text-slate-400">Waiting for Host to scan and connect you...</div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'ws-connect') {
    return (
      <div className="min-h-screen p-4 sm:p-6 flex items-center justify-center">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4">
          <button onClick={() => setMode('menu')} className="text-xs text-slate-400 hover:text-white">← Back</button>
          <h3 className="text-lg font-extrabold text-white">Local Wi-Fi Server Lobby</h3>
          {errorMsg && <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/40 rounded-xl p-2.5">{errorMsg}</div>}
          <div>
            <label className="block text-xs text-slate-400 mb-1">Local Server WebSocket URL</label>
            <input
              value={wsUrl}
              onChange={(e) => setWsUrl(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <button onClick={() => connectWsRoom(true)} className="w-full py-3 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white">
            Create 6-Digit Room
          </button>
          <div className="flex gap-2 pt-2 border-t border-slate-800">
            <input
              value={wsRoomCode}
              onChange={(e) => setWsRoomCode(e.target.value.toUpperCase())}
              maxLength={6}
              placeholder="6-DIGIT CODE"
              className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm uppercase tracking-widest text-white"
            />
            <button onClick={() => connectWsRoom(false)} className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 text-slate-950">
              Join
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!match) return null;

  // Waiting Room (works for both P2P Host/Clients & WS Host/Clients)
  if (match.phase === 'waiting') {
    const teamA = match.players.filter((p) => p.team === 'A');
    const teamB = match.players.filter((p) => p.team === 'B');
    const me = match.players.find((p) => p.id === myId);
    const seated = [...teamA, ...teamB];
    const canStart = isHost && teamA.length === match.teamSize && teamB.length === match.teamSize && seated.every((p) => p.isReady);

    return (
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
        {scannerTarget === 'host-answer' && (
          <QrScannerModal
            title="Scan Friend's Answer QR Code"
            onScanned={(txt) => {
              setScannerTarget(null);
              acceptFriendAnswer(txt);
            }}
            onClose={() => setScannerTarget(null)}
          />
        )}

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-400">Local Wi-Fi Room ({transportType === 'p2p' ? 'Phones P2P' : 'Local Server'})</div>
            <div className="text-2xl font-extrabold tracking-widest text-teal-300">{match.roomCode}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {isHost && seated.length < match.teamSize * 2 && (
              <button onClick={hostFillAI} className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white">
                Fill Empty Seats with AI
              </button>
            )}
            <button onClick={() => setMode('menu')} className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300">
              Leave
            </button>
          </div>
        </div>

        {/* P2P QR Pairing Card for Host */}
        {isHost && mode === 'p2p-host' && (
          <div className="bg-slate-900 border border-teal-500/40 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-teal-300">Pair Friends on Same Wi-Fi / Hotspot</div>
              <button onClick={generateHostOffer} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white">
                + Add Friend (QR)
              </button>
            </div>
            {statusMsg && <div className="text-xs text-emerald-300">{statusMsg}</div>}
            {errorMsg && <div className="text-xs text-rose-300">{errorMsg}</div>}
            {offerCode && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800 items-center">
                <div className="text-center space-y-2">
                  {offerQrUrl && <img src={offerQrUrl} alt="Offer QR" className="mx-auto rounded-xl bg-white p-2" />}
                  <button onClick={() => copyText(offerCode)} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-bold bg-slate-800 text-slate-200">
                    {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copiedCode ? 'Copied!' : 'Copy Invite Code'}
                  </button>
                </div>
                <div className="space-y-2">
                  <button
                    onClick={() => setScannerTarget('host-answer')}
                    className="w-full py-2.5 rounded-xl text-xs font-bold bg-amber-500 text-slate-950 flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" /> Scan Friend&apos;s Answer QR
                  </button>
                  <textarea
                    value={answerInput}
                    onChange={(e) => setAnswerInput(e.target.value)}
                    rows={2}
                    placeholder="Or paste friend's Answer Code..."
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl p-2 text-xs text-white"
                  />
                  <button
                    disabled={!answerInput.trim()}
                    onClick={() => acceptFriendAnswer(answerInput)}
                    className="w-full py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white disabled:opacity-40"
                  >
                    Connect Friend
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {isHost && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-semibold">Table Size:</span>
              {([3, 4] as const).map((sz) => (
                <button
                  key={sz}
                  onClick={() => broadcastState({ ...match, teamSize: sz })}
                  className={`px-2.5 py-1 rounded-lg font-bold border ${match.teamSize === sz ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}
                >
                  {sz === 3 ? '3v3 (6)' : '4v4 (8)'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-semibold">AI Level:</span>
              {(['casual', 'smart', 'ruthless'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => broadcastState({ ...match, aiDifficulty: lvl })}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize border ${match.aiDifficulty === lvl ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-slate-800 border-slate-700 text-slate-300'}`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-amber-400 uppercase">Team Gold ({teamA.length}/{match.teamSize})</h3>
              <button
                disabled={teamA.length >= match.teamSize || me?.team === 'A'}
                onClick={() => sendActionToHost({ type: 'choose_team', playerId: myId, team: 'A' })}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 text-slate-950 disabled:opacity-40"
              >
                Join Gold
              </button>
            </div>
            {teamA.map((p) => (
              <div key={p.id} className="flex justify-between items-center bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-xs">
                <span className="font-bold text-amber-200">{p.name}</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.isReady ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                  {p.isReady ? 'Ready' : 'Not Ready'}
                </span>
              </div>
            ))}
          </div>

          <div className="bg-slate-900 border border-sky-500/40 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-sky-400 uppercase">Team Cobalt ({teamB.length}/{match.teamSize})</h3>
              <button
                disabled={teamB.length >= match.teamSize || me?.team === 'B'}
                onClick={() => sendActionToHost({ type: 'choose_team', playerId: myId, team: 'B' })}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-sky-500 text-slate-950 disabled:opacity-40"
              >
                Join Cobalt
              </button>
            </div>
            {teamB.map((p) => (
              <div key={p.id} className="flex justify-between items-center bg-sky-500/15 border border-sky-500/35 rounded-xl px-3 py-2 text-xs">
                <span className="font-bold text-sky-200">{p.name}</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.isReady ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                  {p.isReady ? 'Ready' : 'Not Ready'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <button
            disabled={!me?.team}
            onClick={() => sendActionToHost({ type: 'toggle_ready', playerId: myId })}
            className={`px-5 py-2.5 rounded-xl font-bold text-sm ${me?.isReady ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-200 border border-slate-700 disabled:opacity-40'}`}
          >
            {me?.isReady ? '✓ Ready' : 'Click Ready'}
          </button>
          {isHost && (
            <button
              disabled={!canStart}
              onClick={hostStartMatch}
              className="px-6 py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500"
            >
              Start Local Match
            </button>
          )}
        </div>
      </div>
    );
  }

  // Active Local Wi-Fi Match Table
  const me = match.players.find((p) => p.id === myId);
  const myHand = match.cards.filter((c) => c.ownerId === myId && !c.isOnTable && !c.claimedByTeam);
  const tableCards = sortCards(match.cards.filter((c) => c.isOnTable && !c.claimedByTeam));
  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(match.claimedSets);
  const matchOver = totalClaimed === 8 && !match.pendingCall;
  const isMyTurn = Boolean(me && match.currentTurnId === me.id && !match.pendingCall);
  const activeTableSetKey = tableCards[0]?.setKey || null;
  const activeSetKey = activeTableSetKey || selectedSetKey;
  const activeSetObj = activeSetKey && !match.claimedSets[activeSetKey] ? ALL_SETS.find((s) => s.key === activeSetKey) : null;
  const heldInSet = activeSetObj ? myHand.filter((c) => c.setKey === activeSetObj.key).map((c) => c.rank) : [];
  const tableInSet = activeSetObj ? tableCards.filter((c) => c.setKey === activeSetObj.key).map((c) => c.rank) : [];
  const allHeldOrTable = [...heldInSet, ...tableInSet];
  const myHandRows = groupCardsByHierarchy(myHand.map((c) => ({ ...c, set_key: c.setKey })));
  const isTargetMe = Boolean(match.pendingCall && match.pendingCall.targetId === myId && match.pendingCall.status === 'awaiting_target');
  const caller = match.pendingCall ? match.players.find((p) => p.id === match.pendingCall!.callerId) : me;
  const target = match.pendingCall ? match.players.find((p) => p.id === match.pendingCall!.targetId) : null;

  return (
    <div className="min-h-screen p-3 sm:p-5 max-w-6xl mx-auto space-y-3">
      {isTargetMe && match.pendingCall && caller && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border-2 border-amber-400 rounded-3xl p-6 text-center space-y-4">
            <div className="text-xs font-bold uppercase tracking-widest text-amber-300">You Are Being Called!</div>
            <div className="text-base font-extrabold text-white">{caller.name} asks you for</div>
            <div className={`mx-auto w-24 h-32 rounded-xl bg-white border-2 border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(match.pendingCall.suit).color}`}>
              <span className="text-3xl font-extrabold">{match.pendingCall.rank}</span>
              <span className="text-4xl">{getSuitMeta(match.pendingCall.suit).symbol}</span>
            </div>
            <button
              onClick={() => sendActionToHost({ type: 'resolve_call' })}
              className="w-full py-3 rounded-xl font-extrabold text-sm bg-amber-500 text-slate-950"
            >
              {match.pendingCall.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-2xl px-4 py-2.5">
        <span className="font-bold text-white text-sm">Local Wi-Fi Match · {match.roomCode}</span>
        <button onClick={() => setMode('menu')} className="px-3 py-1 rounded-lg text-xs font-bold bg-slate-800 text-slate-300">
          Exit
        </button>
      </div>

      {matchOver && (
        <div className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-5 text-center space-y-2">
          <div className="text-xl font-extrabold text-amber-300">
            {pointsA === pointsB ? 'Match Drawn (30 – 30)!' : pointsA > pointsB ? '🏆 Team Gold Wins!' : '🏆 Team Cobalt Wins!'}
          </div>
          <div className="text-xs text-slate-300">
            Gold: {pointsA} pts ({setsA} suites) · Cobalt: {pointsB} pts ({setsB} suites)
          </div>
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
        <div className="text-xs font-bold text-amber-300 uppercase mb-2">{me?.name}&apos;s Hand ({myHand.length})</div>
        <div className="space-y-2">
          {myHandRows.map((row) => (
            <div key={row.type} className="flex flex-wrap gap-1.5">
              {row.groups.map((g) =>
                g.cards.map((c) => (
                  <div key={c.id} className={`w-12 h-16 rounded-xl bg-white border border-slate-300 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
                    <span className="text-base font-extrabold leading-none">{c.rank}</span>
                    <span className="text-xl leading-none mt-0.5">{getSuitMeta(c.suit).symbol}</span>
                  </div>
                ))
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-3 py-2 flex justify-between items-center">
          <span className="text-sm font-bold text-amber-300">Team Gold ({setsA})</span>
          <span className="text-2xl font-extrabold text-amber-300">{pointsA}</span>
        </div>
        <div className="bg-sky-500/15 border border-sky-500/40 rounded-xl px-3 py-2 flex justify-between items-center">
          <span className="text-sm font-bold text-sky-300">Team Cobalt ({setsB})</span>
          <span className="text-2xl font-extrabold text-sky-300">{pointsB}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-8 space-y-3">
          <div className="felt-table rounded-2xl border border-teal-800/70 p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {match.players.map((p) => (
                <div
                  key={p.id}
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    p.team === 'A' ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                  } ${p.id === match.currentTurnId ? 'ring-2 ring-white' : ''}`}
                >
                  <div className="font-bold">{p.name}</div>
                  <div className="text-[10px] opacity-75">
                    {match.cards.filter((c) => c.ownerId === p.id && !c.isOnTable && !c.claimedByTeam).length} cards
                  </div>
                </div>
              ))}
            </div>

            {match.pendingCall && caller && target && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-2">
                <div className="text-sm font-bold text-white">
                  {caller.name} asks {target.name} for {cardLabel(match.pendingCall.suit, match.pendingCall.rank)}
                </div>
                <div className="text-xs text-amber-300 uppercase">{match.pendingCall.status.replace('_', ' ')}</div>
                {match.pendingCall.status === 'wrong_reveal' && (
                  <button onClick={() => sendActionToHost({ type: 'close_wrong' })} className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 text-white">
                    Close &amp; Pass Turn
                  </button>
                )}
              </div>
            )}
          </div>

          <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 ${!isMyTurn || matchOver ? 'opacity-50 pointer-events-none' : ''}`}>
            <div className="text-sm font-bold text-white">{isMyTurn ? 'Your Turn — Pick Set & Card' : 'Waiting for turn...'}</div>
            <div className="grid grid-cols-4 gap-1.5">
              {ALL_SETS.map((s) => {
                const legal = activeTableSetKey ? activeTableSetKey === s.key : !match.claimedSets[s.key] && myHand.some((c) => c.setKey === s.key);
                return (
                  <button
                    key={s.key}
                    disabled={!legal}
                    onClick={() => { setSelectedSetKey(s.key); setSelectedRank(null); }}
                    className={`p-2 rounded-xl border text-xs font-semibold ${activeSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-200 disabled:opacity-40'}`}
                  >
                    {s.shortSymbol}
                  </button>
                );
              })}
            </div>
            {activeSetObj && (
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap gap-1.5">
                  {activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r)).map((r) => (
                    <button
                      key={r}
                      onClick={() => setSelectedRank(r)}
                      className={`px-3 py-2 rounded-lg font-extrabold border ${selectedRank === r ? 'bg-teal-500 text-white' : `bg-white ${getSuitMeta(activeSetObj.suit).color}`}`}
                    >
                      {r}{getSuitMeta(activeSetObj.suit).symbol}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {match.players
                    .filter((p) => p.id !== myId && match.cards.some((c) => c.ownerId === p.id && !c.isOnTable && !c.claimedByTeam))
                    .filter((p) => !activeTableSetKey || p.team === me?.team)
                    .map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setSelectedTargetId(p.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${selectedTargetId === p.id ? 'bg-teal-600 text-white border-teal-300' : 'bg-slate-800 text-slate-200 border-slate-700'}`}
                      >
                        {p.name}
                      </button>
                    ))}
                </div>
                <button
                  disabled={!selectedRank || !selectedTargetId}
                  onClick={() => {
                    sendActionToHost({ type: 'call_card', callerId: myId, targetId: selectedTargetId, setKey: activeSetObj.key, rank: selectedRank });
                    setSelectedSetKey(null);
                    setSelectedRank(null);
                    setSelectedTargetId(null);
                  }}
                  className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 text-white disabled:opacity-40"
                >
                  Call Card
                </button>
              </div>
            )}
          </div>
        </div>

        <aside className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[480px] overflow-y-auto">
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">Local Move Feed</div>
          {match.moves.map((m) => (
            <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-2 text-slate-200">
              <ColoredCardText text={m.message} />
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
