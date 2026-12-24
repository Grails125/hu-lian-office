CREATE TABLE notifications (
  message_id INTEGER NOT NULL,
  target TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 1,
  task_id TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, target)
);
