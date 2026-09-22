import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { Socket } from 'socket.io-client';

export interface VoiceChatContextValue {
  inVoice: boolean;
  isMuted: boolean;
  activeVoiceUsers: string[];
  isConnecting: boolean;
  micError: string | null;
  speakingUsers: Set<string>;
  startVoice: () => Promise<void>;
  leaveVoice: () => void;
  toggleMute: () => void;
}

const VoiceChatContext = createContext<VoiceChatContextValue | null>(null);

export function useVoiceChat() {
  const ctx = useContext(VoiceChatContext);
  if (!ctx) {
    throw new Error('useVoiceChat must be used within a VoiceChatProvider');
  }
  return ctx;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ]
};

type WebRTCSignalPayload = {
  fromUserId: string;
  fromUsername: string;
  signal: any;
  type: 'offer' | 'answer' | 'candidate';
};

interface VoiceChatProviderProps {
  socket: Socket | null;
  currentUserId: string;
  roomCode: string;
  children: React.ReactNode;
}

function RemoteAudioElement({ stream }: { peerId: string; stream: MediaStream }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !stream) return;

    el.srcObject = stream;
    const playPromise = el.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        console.warn('[VoiceChat] Remote audio autoplay error:', err);
      });
    }

    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return <audio ref={audioRef} autoPlay playsInline style={{ display: 'none' }} />;
}

export function VoiceChatProvider({
  socket,
  currentUserId,
  roomCode,
  children
}: VoiceChatProviderProps) {
  const [inVoice, setInVoice] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [activeVoiceUsers, setActiveVoiceUsers] = useState<string[]>([]);
  const [micError, setMicError] = useState<string | null>(null);
  const [speakingUsers, setSpeakingUsers] = useState<Set<string>>(new Set());
  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map());

  const inVoiceRef = useRef(false);
  inVoiceRef.current = inVoice;

  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnections = useRef<Map<string, RTCPeerConnection>>(new Map());
  const candidateQueues = useRef<Map<string, any[]>>(new Map());

  // Audio analyser for speaking detection
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);

  // Helper to drain queued candidates once remote description is set
  const drainCandidateQueue = async (peerId: string, pc: RTCPeerConnection) => {
    const queue = candidateQueues.current.get(peerId) || [];
    candidateQueues.current.delete(peerId);
    for (const cand of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (err) {
        console.warn('[VoiceChat] Error adding queued ICE candidate for', peerId, err);
      }
    }
  };

  const createPeerConnection = useCallback((targetUserId: string): RTCPeerConnection => {
    // If an existing connection exists, close it cleanly first
    const existing = peerConnections.current.get(targetUserId);
    if (existing) {
      try { existing.close(); } catch { /* ignore */ }
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        pc.addTrack(track, localStreamRef.current);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('webrtc:signal', {
          toUserId: targetUserId,
          signal: event.candidate,
          type: 'candidate'
        });
      }
    };

    pc.ontrack = (event) => {
      const stream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
      setRemoteStreams((prev) => {
        const next = new Map(prev);
        next.set(targetUserId, stream);
        return next;
      });
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        peerConnections.current.delete(targetUserId);
        candidateQueues.current.delete(targetUserId);
        setRemoteStreams((prev) => {
          if (!prev.has(targetUserId)) return prev;
          const next = new Map(prev);
          next.delete(targetUserId);
          return next;
        });
      }
    };

    peerConnections.current.set(targetUserId, pc);
    return pc;
  }, [socket]);

  // Connect with a specific remote user in voice
  const initiateOffer = useCallback(async (targetUserId: string) => {
    if (!socket || !localStreamRef.current) return;
    try {
      const pc = createPeerConnection(targetUserId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit('webrtc:signal', {
        toUserId: targetUserId,
        signal: offer,
        type: 'offer'
      });
    } catch (err) {
      console.warn('[VoiceChat] Failed to create or send offer to', targetUserId, err);
    }
  }, [socket, createPeerConnection]);

  // Listen for voice roster events from server
  useEffect(() => {
    if (!socket) return;

    const handleVoiceRoster = ({ activeVoiceUsers: roster }: { activeVoiceUsers: string[] }) => {
      const list = roster || [];
      setActiveVoiceUsers(list);

      // Clean up peer connections for users who left
      const currentActive = new Set(list);
      for (const [peerId, pc] of peerConnections.current.entries()) {
        if (!currentActive.has(peerId)) {
          try { pc.close(); } catch { /* ignore */ }
          peerConnections.current.delete(peerId);
          candidateQueues.current.delete(peerId);
        }
      }
      setRemoteStreams((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const peerId of prev.keys()) {
          if (!currentActive.has(peerId)) {
            next.delete(peerId);
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      // If we are currently in voice, negotiate with newly discovered peers
      if (inVoiceRef.current && localStreamRef.current) {
        for (const peerId of list) {
          if (peerId === currentUserId) continue;

          // Deterministic initiator rule: the peer with alphabetically greater user ID initiates
          const isInitiator = currentUserId.localeCompare(peerId) > 0;
          const existingPc = peerConnections.current.get(peerId);

          if (!existingPc && isInitiator) {
            void initiateOffer(peerId);
          }
        }
      }
    };

    socket.on('webrtc:voice-roster', handleVoiceRoster);

    return () => {
      socket.off('webrtc:voice-roster', handleVoiceRoster);
    };
  }, [socket, currentUserId, initiateOffer]);

  // Listen for WebRTC signals (offer, answer, candidate)
  useEffect(() => {
    if (!socket) return;

    const handleSignal = async ({ fromUserId, signal, type }: WebRTCSignalPayload) => {
      if (fromUserId === currentUserId) return;
      if (!inVoiceRef.current) return;

      try {
        let pc = peerConnections.current.get(fromUserId);

        if (!pc) {
          // If we receive an offer from a peer we haven't connected to yet, create connection
          pc = createPeerConnection(fromUserId);
        }

        if (type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal));
          await drainCandidateQueue(fromUserId, pc);

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          socket.emit('webrtc:signal', {
            toUserId: fromUserId,
            signal: answer,
            type: 'answer'
          });
        } else if (type === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal));
          await drainCandidateQueue(fromUserId, pc);
        } else if (type === 'candidate' && signal) {
          if (!pc.remoteDescription || !pc.remoteDescription.type) {
            // Queue until remote description is set
            const queue = candidateQueues.current.get(fromUserId) || [];
            queue.push(signal);
            candidateQueues.current.set(fromUserId, queue);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(signal)).catch((err) => {
              console.warn('[VoiceChat] Add ICE candidate warning:', err);
            });
          }
        }
      } catch (err) {
        console.warn('[VoiceChat] WebRTC signal error for peer', fromUserId, err);
      }
    };

    socket.on('webrtc:signal', handleSignal);

    return () => {
      socket.off('webrtc:signal', handleSignal);
    };
  }, [socket, currentUserId, createPeerConnection]);

  // Speaking level detector using Web Audio API
  useEffect(() => {
    if (!inVoice || !localStreamRef.current) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
      analyserRef.current = null;
      setSpeakingUsers(new Set());
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      const audioCtx = new AudioCtx();
      audioContextRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(localStreamRef.current);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const checkVolume = () => {
        if (!analyserRef.current || !inVoiceRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);

        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const average = sum / dataArray.length;
        const isSpeaking = average > 18 && !isMutedRef.current;

        setSpeakingUsers((prev) => {
          const hasSelf = prev.has(currentUserId);
          if (isSpeaking && !hasSelf) {
            const next = new Set(prev);
            next.add(currentUserId);
            return next;
          } else if (!isSpeaking && hasSelf) {
            const next = new Set(prev);
            next.delete(currentUserId);
            return next;
          }
          return prev;
        });

        animFrameRef.current = requestAnimationFrame(checkVolume);
      };

      checkVolume();
    } catch (err) {
      console.warn('[VoiceChat] Web Audio speech detection not supported or failed:', err);
    }

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, [inVoice, currentUserId]);

  const startVoice = useCallback(async () => {
    setMicError(null);
    setIsConnecting(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });

      localStreamRef.current = stream;
      setInVoice(true);
      setIsMuted(false);
      setIsConnecting(false);

      if (socket) {
        socket.emit('webrtc:join-voice');
      }

      // Initiate connection to all other peers already in voice where we are the initiator
      activeVoiceUsers.forEach((peerId) => {
        if (peerId === currentUserId) return;
        const isInitiator = currentUserId.localeCompare(peerId) > 0;
        if (isInitiator) {
          void initiateOffer(peerId);
        }
      });
    } catch (err: any) {
      console.warn('[VoiceChat] Microphone access denied or failed:', err);
      setIsConnecting(false);
      setMicError(
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'Microphone permission denied. Enable mic in browser settings.'
          : 'Could not start microphone. Check your audio device.'
      );
    }
  }, [socket, currentUserId, activeVoiceUsers, initiateOffer]);

  const leaveVoice = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    peerConnections.current.forEach((pc) => {
      try { pc.close(); } catch { /* ignore */ }
    });
    peerConnections.current.clear();
    candidateQueues.current.clear();
    setRemoteStreams(new Map());

    setInVoice(false);
    setIsMuted(false);
    setSpeakingUsers(new Set());

    if (socket) {
      socket.emit('webrtc:leave-voice');
    }
  }, [socket]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const audioTracks = localStreamRef.current.getAudioTracks();
    if (audioTracks.length > 0) {
      const nextMuted = !isMuted;
      audioTracks[0].enabled = !nextMuted;
      setIsMuted(nextMuted);
    }
  }, [isMuted]);

  // Clean up on room unmount or when roomCode changes
  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      peerConnections.current.forEach((pc) => {
        try { pc.close(); } catch { /* ignore */ }
      });
      peerConnections.current.clear();
      candidateQueues.current.clear();
      setRemoteStreams(new Map());

      if (socket && inVoiceRef.current) {
        socket.emit('webrtc:leave-voice');
      }
    };
  }, [roomCode, socket]);

  return (
    <VoiceChatContext.Provider
      value={{
        inVoice,
        isMuted,
        activeVoiceUsers,
        isConnecting,
        micError,
        speakingUsers,
        startVoice,
        leaveVoice,
        toggleMute
      }}
    >
      {children}
      {/* Hidden audio elements attached to DOM for 100% reliable audio rendering */}
      {Array.from(remoteStreams.entries()).map(([peerId, stream]) => (
        <RemoteAudioElement key={peerId} peerId={peerId} stream={stream} />
      ))}
    </VoiceChatContext.Provider>
  );
}
