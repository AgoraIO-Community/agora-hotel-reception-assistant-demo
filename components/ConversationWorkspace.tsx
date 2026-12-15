'use client';

import dynamic from 'next/dynamic';
import { useState, type ReactNode } from 'react';
import { MessageSquare, Pause, Play, ReceiptText } from 'lucide-react';
import { AgentSignal } from './AgentSignal';
import { Button } from './ui/button';
import { SIGNAL_COPY, type AgentSignalSnapshot } from '@/lib/agent-signal';
import type { ScenarioPresentation } from '@/lib/presentation';

// Initialize stay dates in the Boston time zone when the browser opens the page.
const HotelBooking = dynamic(() => import('./HotelBooking').then((module) => module.HotelBooking), {
  ssr: false,
});

export function ConversationWorkspace({
  children,
  activity,
  scenario,
  active,
  ended,
}: {
  children: ReactNode;
  activity: AgentSignalSnapshot;
  scenario: ScenarioPresentation;
  active: boolean;
  ended: boolean;
}) {
  const [paused, setPaused] = useState(false);
  const [showStay, setShowStay] = useState(false);
  const [stayLabel, setStayLabel] = useState('Rooms');
  const split = active || ended;
  return (
    <main id="main-content" className="demo-content-area" tabIndex={-1}>
      <div
        className={split ? 'hotel-layout hotel-split' : 'hotel-layout'}
        data-show-stay={showStay}
      >
        {split && (
          <div className="hotel-tabs" role="group" aria-label="Hotel views">
            <Button variant="ghost" aria-pressed={!showStay} onClick={() => setShowStay(false)}>
              <MessageSquare />
              Conversation
            </Button>
            <Button variant="ghost" aria-pressed={showStay} onClick={() => setShowStay(true)}>
              <ReceiptText />
              {stayLabel}
            </Button>
          </div>
        )}
        <div className="hotel-conversation">
          {active && (
            <section className="hotel-signal" aria-label={scenario.name + ' activity'}>
              <span role="status">{SIGNAL_COPY[activity.state].title}</span>
              <AgentSignal activity={activity} paused={paused} />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={paused ? 'Resume Agent animation' : 'Pause Agent animation'}
                aria-pressed={paused}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <Play /> : <Pause />}
              </Button>
            </section>
          )}
          {children}
        </div>
        <HotelBooking voiceActive={active} onLabelChange={setStayLabel} />
      </div>
    </main>
  );
}
