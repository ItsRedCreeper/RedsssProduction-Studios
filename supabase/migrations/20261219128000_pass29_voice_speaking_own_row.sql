-- Pass 29 follow-up: speaking rings come from the speaker's own voice_states row.
-- Broadcast payloads are not bound to the sender, so a seated member could
-- light or clear another occupant's ring.

ALTER TABLE public.voice_states
  ADD COLUMN IF NOT EXISTS speaking boolean NOT NULL DEFAULT false;

GRANT SELECT (speaking), INSERT (speaking), UPDATE (speaking)
  ON public.voice_states TO authenticated;
