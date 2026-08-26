ALTER TABLE agent_run DROP CONSTRAINT agent_run_trigger_check;

-- A review run is started by the batch harness rather than by assigning a ticket, so it
-- needs its own trigger. The alternative was recording it as an assignment, which would
-- put a run that writes nothing into the same bucket as the runs that do.
ALTER TABLE agent_run ADD CONSTRAINT agent_run_trigger_check
  CHECK ("trigger" IN ('assignment', 'mention', 'review'));
