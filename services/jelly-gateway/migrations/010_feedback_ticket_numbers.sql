CREATE SEQUENCE IF NOT EXISTS feedback_ticket_no_seq START 1;

ALTER TABLE feedback_tickets
  ADD COLUMN IF NOT EXISTS ticket_no INTEGER;

UPDATE feedback_tickets
SET ticket_no = numbered.row_no
FROM (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS row_no
  FROM feedback_tickets
  WHERE ticket_no IS NULL
) AS numbered
WHERE feedback_tickets.id = numbered.id;

SELECT setval(
  'feedback_ticket_no_seq',
  GREATEST(COALESCE((SELECT MAX(ticket_no) FROM feedback_tickets), 0), 1),
  COALESCE((SELECT MAX(ticket_no) FROM feedback_tickets), 0) > 0
);

ALTER TABLE feedback_tickets
  ALTER COLUMN ticket_no SET DEFAULT nextval('feedback_ticket_no_seq');

ALTER TABLE feedback_tickets
  ALTER COLUMN ticket_no SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS feedback_tickets_ticket_no_idx
  ON feedback_tickets(ticket_no);
