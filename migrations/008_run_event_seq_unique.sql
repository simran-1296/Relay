DROP INDEX run_event_run_id_seq;

-- The row lock in appendRunEvent was the only thing keeping seq monotonic. Coding cites a
-- run id and a seq as the evidence for a claim, so two events sharing one is uncitable.
CREATE UNIQUE INDEX run_event_run_id_seq ON run_event (run_id, seq);
