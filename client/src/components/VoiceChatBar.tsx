import { useVoiceChat } from '../context/VoiceChatContext';
import type { Socket } from 'socket.io-client';

type VoiceChatBarProps = {
  socket?: Socket | null;
  currentUserId?: string;
  roomCode?: string;
  players?: { id: string; username?: string; name?: string }[];
};

export function VoiceChatBar({ players = [] }: VoiceChatBarProps) {
  const {
    inVoice,
    isMuted,
    activeVoiceUsers,
    isConnecting,
    micError,
    speakingUsers,
    startVoice,
    leaveVoice,
    toggleMute
  } = useVoiceChat();

  const isSelfSpeaking = speakingUsers.size > 0;

  return (
    <div
      className="voice-chat-bar"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.45rem',
        height: '34px',
        boxSizing: 'border-box',
        background: 'linear-gradient(135deg, rgba(15,23,42,0.95), rgba(30,41,59,0.9))',
        border: inVoice
          ? isSelfSpeaking
            ? '1.5px solid #4ade80'
            : '1.5px solid var(--text-success, #22c55e)'
          : '1px solid var(--ludo-line, rgba(255,255,255,0.14))',
        borderRadius: 'var(--radius-md, 10px)',
        padding: '0 10px',
        boxShadow: inVoice
          ? isSelfSpeaking
            ? '0 0 16px rgba(74, 222, 128, 0.45)'
            : '0 0 12px rgba(34,197,94,0.3)'
          : '0 2px 8px rgba(0,0,0,0.25)',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        transition: 'all 0.25s ease'
      }}
    >
      {!inVoice ? (
        <button
          type="button"
          onClick={() => void startVoice()}
          disabled={isConnecting}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--text-primary, #f8fafc)',
            fontSize: '0.8rem',
            fontWeight: 600,
            cursor: isConnecting ? 'wait' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: 0,
            height: '100%',
            whiteSpace: 'nowrap',
            opacity: isConnecting ? 0.7 : 1
          }}
          title="Join in-lobby WebRTC Voice Call"
          aria-label="Join in-lobby WebRTC Voice Call"
        >
          <span style={{ fontSize: '0.95rem' }}>{isConnecting ? '⏳' : '🎙️'}</span>
          <span>
            {isConnecting
              ? 'Connecting…'
              : `Voice Call${activeVoiceUsers.length > 0 ? ` (${activeVoiceUsers.length})` : ''}`}
          </span>
        </button>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', whiteSpace: 'nowrap' }}>
          <span
            style={{
              display: 'inline-block',
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: isSelfSpeaking ? '#4ade80' : 'var(--text-success, #22c55e)',
              boxShadow: isSelfSpeaking ? '0 0 8px #4ade80' : undefined,
              transform: isSelfSpeaking ? 'scale(1.25)' : 'scale(1)',
              transition: 'all 0.15s ease',
              animation: isSelfSpeaking ? 'pulse 0.8s infinite' : 'pulse 1.5s infinite'
            }}
          />
          <span
            style={{
              color: 'var(--text-success, #86efac)',
              fontWeight: 700,
              fontSize: '0.78rem',
              letterSpacing: '0.2px'
            }}
          >
            Voice ({activeVoiceUsers.length})
          </span>

          {/* Mute / Unmute Button */}
          <button
            type="button"
            onClick={toggleMute}
            style={{
              background: isMuted ? 'var(--text-danger, #ef4444)' : 'var(--ludo-blue, #3b82f6)',
              border: 'none',
              borderRadius: 'var(--radius-full, 9999px)',
              color: '#fff',
              padding: '0.22rem 0.6rem',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              boxShadow: isMuted ? '0 0 8px rgba(239, 68, 68, 0.4)' : '0 0 8px rgba(59, 130, 246, 0.3)',
              transition: 'background 0.2s ease, transform 0.1s ease'
            }}
            title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {isMuted ? '🔇 Muted' : '🎤 Live'}
          </button>

          {/* Leave Voice Button */}
          <button
            type="button"
            onClick={leaveVoice}
            style={{
              background: 'rgba(239,68,68,0.18)',
              border: '1px solid var(--text-danger, #ef4444)',
              borderRadius: 'var(--radius-full, 9999px)',
              color: 'var(--text-danger, #f87171)',
              padding: '0.2rem 0.55rem',
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
              transition: 'all 0.2s ease'
            }}
            title="Leave Voice Call"
          >
            Leave
          </button>
        </div>
      )}

      {micError && (
        <span
          style={{
            color: 'var(--text-danger, #f87171)',
            fontSize: '0.74rem',
            fontWeight: 600,
            maxWidth: '180px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
          title={micError}
        >
          ⚠️ {micError}
        </span>
      )}
    </div>
  );
}
