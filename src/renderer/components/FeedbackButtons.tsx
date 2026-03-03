// src/renderer/components/FeedbackButtons.tsx
// Thumbs up/down feedback buttons for LLM diagnosis quality tracking.
// Calls window.mcpmon.submitFeedback() on click.
// One vote per diagnosis — disabled after clicking.

import { useState, useCallback } from 'react';
import { ThumbsUp, ThumbsDown } from 'lucide-react';
import { cn } from '../lib/utils';

// Import types so the global Window augmentation is in scope
import '../types';

interface FeedbackButtonsProps {
  diagnosisId: number;
}

type Vote = 'up' | 'down' | null;

export default function FeedbackButtons({ diagnosisId }: FeedbackButtonsProps) {
  const [vote, setVote] = useState<Vote>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleVote = useCallback(
    async (helpful: boolean) => {
      if (vote !== null || submitting) return;

      setSubmitting(true);
      try {
        if (window.mcpmon) {
          await window.mcpmon.submitFeedback(diagnosisId, helpful);
        }
        setVote(helpful ? 'up' : 'down');
      } catch (err) {
        console.error('[FeedbackButtons] Failed to submit feedback:', err);
      } finally {
        setSubmitting(false);
      }
    },
    [diagnosisId, vote, submitting],
  );

  const voted = vote !== null;

  return (
    <div className="flex items-center gap-1">
      {/* Thumbs up */}
      <button
        onClick={() => handleVote(true)}
        disabled={voted || submitting}
        className={cn(
          'p-1 rounded transition-colors',
          vote === 'up'
            ? 'text-green-400 bg-green-500/20'
            : voted
              ? 'text-gray-700 cursor-not-allowed'
              : 'text-gray-500 hover:text-green-400 hover:bg-green-500/10',
        )}
        title="Helpful"
      >
        <ThumbsUp className="h-3.5 w-3.5" />
      </button>

      {/* Thumbs down */}
      <button
        onClick={() => handleVote(false)}
        disabled={voted || submitting}
        className={cn(
          'p-1 rounded transition-colors',
          vote === 'down'
            ? 'text-red-400 bg-red-500/20'
            : voted
              ? 'text-gray-700 cursor-not-allowed'
              : 'text-gray-500 hover:text-red-400 hover:bg-red-500/10',
        )}
        title="Not helpful"
      >
        <ThumbsDown className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
