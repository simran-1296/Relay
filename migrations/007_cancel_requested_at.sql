ALTER TABLE agent_run ADD COLUMN cancel_requested_at timestamptz;

-- Cancelling is what a reader sees, not a status a row holds: Running with this set. A
-- sixth status would put a value in the CHECK constraint that no terminal run can carry.
