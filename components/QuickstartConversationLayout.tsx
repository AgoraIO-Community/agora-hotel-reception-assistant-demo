'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const VoiceDockHost = createContext<HTMLDivElement | null>(null);

export function QuickstartConversationLayout({
  statusPanel,
  transcriptPanel,
  controls,
  audio,
  feedback,
}: {
  statusPanel: ReactNode;
  transcriptPanel: ReactNode;
  controls: ReactNode;
  audio: ReactNode;
  feedback?: ReactNode;
}) {
  const dockHost = useContext(VoiceDockHost);
  return (
    <section className="demo-session" aria-label="Voice conversation">
      <div className="demo-session-heading">
        <div>
          <h2>Conversation</h2>
        </div>
        {statusPanel}
      </div>
      <div className="demo-session-feedback">{feedback}</div>
      <div className="demo-transcript-host">{transcriptPanel}</div>
      {dockHost && createPortal(controls, dockHost)}
      {audio}
    </section>
  );
}
