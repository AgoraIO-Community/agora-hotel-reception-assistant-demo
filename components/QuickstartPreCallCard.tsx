'use client';

import { Loader2, AudioLines, MapPin } from 'lucide-react';
import { Button } from './ui/button';
import { Alert, AlertDescription } from './ui/alert';
import { UseCaseRequestLink } from './DemoFeedback';
import type { ScenarioPresentation } from '@/lib/presentation';

export function QuickstartPreCallCard({
  scenario,
  isLoading,
  disabled = false,
  error,
  onStart,
  onBuild,
  onRequestUseCase,
}: {
  scenario: ScenarioPresentation;
  isLoading: boolean;
  disabled?: boolean;
  error: string | null;
  onStart: () => void;
  onRequestUseCase: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <section className="demo-welcome">
      <div className="hotel-place"><MapPin size={16} /> Agora Riverside Hotel · Boston, MA</div>
      <h2>{scenario.name}</h2>
      <p className="demo-lead">{scenario.summary}</p>
      <div className="demo-welcome-actions">
        <Button
          size="lg"
          disabled={isLoading || disabled}
          aria-busy={isLoading}
          onClick={onStart}
        >
          {isLoading ? (
            <Loader2 className="animate-spin" data-icon="inline-start" />
          ) : (
            <AudioLines data-icon="inline-start" />
          )}
          {isLoading ? 'Connecting…' : scenario.startLabel}
        </Button>
        <Button size="lg" variant="outline" data-recipe-build="" onClick={onBuild}>Build Now</Button>
      </div>
      <UseCaseRequestLink onOpen={onRequestUseCase} />
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
