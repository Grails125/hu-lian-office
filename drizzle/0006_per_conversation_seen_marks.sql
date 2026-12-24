CREATE TABLE seen_marks (
  node_id TEXT NOT NULL,
  conv_key TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (node_id, conv_key)
);
