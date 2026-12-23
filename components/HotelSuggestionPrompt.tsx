'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { RefreshCw } from 'lucide-react';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import type { HotelSuggestionInput } from '@/lib/hotel/suggestions';
import { getHotelSuggestions } from '@/lib/hotel/suggestions';
import { Button } from './ui/button';

export type HotelSuggestionSnapshot = HotelSuggestionInput & {
  guestSpeaking?: boolean;
};

type HotelSuggestionContextValue = {
  snapshot: HotelSuggestionSnapshot;
  update: (patch: Partial<HotelSuggestionSnapshot>) => void;
};

const HotelSuggestionContext = createContext<HotelSuggestionContextValue>({
  snapshot: {},
  update: () => {},
});

export function HotelSuggestionProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<HotelSuggestionSnapshot>({});
  const update = useCallback((patch: Partial<HotelSuggestionSnapshot>) => {
    setSnapshot((previous) => {
      const next = { ...previous, ...patch };
      const changed = Object.keys(patch).some(
        (key) =>
          previous[key as keyof HotelSuggestionSnapshot] !==
          next[key as keyof HotelSuggestionSnapshot],
      );
      return changed ? next : previous;
    });
  }, []);
  const value = useMemo(() => ({ snapshot, update }), [snapshot, update]);
  return (
    <HotelSuggestionContext.Provider value={value}>
      {children}
    </HotelSuggestionContext.Provider>
  );
}

export function useHotelSuggestions() {
  return useContext(HotelSuggestionContext);
}

export function HotelSuggestionPrompt({
  activity,
  ending,
}: {
  activity: AgentSignalSnapshot;
  ending: boolean;
}) {
  const { snapshot } = useHotelSuggestions();
  const suggestions = useMemo(() => getHotelSuggestions(snapshot), [snapshot]);
  const suggestionsKey = suggestions.join('|');
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [suggestionsKey]);

  if (
    !['listening', 'idle'].includes(activity.state) ||
    !activity.micEnabled ||
    snapshot.guestSpeaking ||
    ending ||
    !suggestions.length
  ) {
    return null;
  }

  const suggestion = suggestions[index % suggestions.length];
  return (
    <div className="hotel-suggestion" role="status" aria-live="polite">
      <span className="hotel-suggestion-label">Try saying</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Show another suggestion"
        onClick={() => setIndex((current) => (current + 1) % suggestions.length)}
      >
        {suggestion}
      </Button>
      <RefreshCw className="hotel-suggestion-icon" size={14} aria-hidden="true" />
    </div>
  );
}
