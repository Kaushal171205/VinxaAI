'use client';

import React, { useState, useEffect } from 'react';
import { SpeakerId, SpeakerRecord } from '@wrapup/shared';
import {
  PendingNamePrompt,
  ResolvedTranscriptLine,
  SpeakerSuggestion
} from '@/lib/store/useMeetingStore';
import { ConnectionState } from '@/lib/stream/StreamClient';
import { CompactMiniContent } from '@/components/recording/CompactMiniContent';

export default function MiniWindowFallbackPage() {
  const [recordingTimeMs, setRecordingTimeMs] = useState(0);
  const [connectionState, setConnectionState] = useState<ConnectionState>('live');
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [lines, setLines] = useState<ResolvedTranscriptLine[]>([]);
  const [speakers, setSpeakers] = useState<Record<string, SpeakerRecord>>({});
  const [roster, setRoster] = useState<string[]>([]);
  const [pendingPrompts, setPendingPrompts] = useState<PendingNamePrompt[]>([]);
  const [suggestions, setSuggestions] = useState<SpeakerSuggestion[]>([]);
  const [channel, setChannel] = useState<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel('wrapup_mini_channel');
    setChannel(bc);

    bc.onmessage = (event) => {
      if (event.data?.type === 'sync') {
        setRecordingTimeMs(event.data.recordingTimeMs || 0);
        setConnectionState(event.data.connectionState || 'live');
        setIsMicMuted(Boolean(event.data.isMicMuted));
        setLines(event.data.lines || []);
        setSpeakers(event.data.speakers || {});
        setRoster(event.data.roster || []);
        setPendingPrompts(event.data.pendingPrompts || []);
        setSuggestions(event.data.suggestions || []);
      } else if (event.data?.type === 'close') {
        window.close();
      }
    };

    return () => {
      bc.close();
    };
  }, []);

  return (
    <main className="h-screen bg-stage text-ink overflow-hidden">
      <CompactMiniContent
        recordingTimeMs={recordingTimeMs}
        connectionState={connectionState}
        isMicMuted={isMicMuted}
        onToggleMicMute={() => channel?.postMessage({ type: 'toggle_mic_mute' })}
        lines={lines}
        speakers={speakers}
        roster={roster}
        pendingPrompts={pendingPrompts}
        suggestions={suggestions}
        onRenameSpeaker={(speakerId: SpeakerId, name: string) =>
          channel?.postMessage({ type: 'rename_speaker', speakerId, name })
        }
        onMergeSpeaker={(from: SpeakerId, into: SpeakerId) =>
          channel?.postMessage({ type: 'merge_speaker', from, into })
        }
        onSkipPrompt={(speakerId: SpeakerId) =>
          channel?.postMessage({ type: 'skip_prompt', speakerId })
        }
        onDismissSuggestion={(key: string) =>
          channel?.postMessage({ type: 'dismiss_suggestion', key })
        }
        onHighlight={() => channel?.postMessage({ type: 'highlight' })}
        onStop={() => {
          channel?.postMessage({ type: 'stop' });
          window.close();
        }}
      />
    </main>
  );
}
