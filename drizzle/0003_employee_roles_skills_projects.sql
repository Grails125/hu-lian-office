ALTER TABLE nodes ADD COLUMN role TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  percent INTEGER NOT NULL DEFAULT 0,
  status_word TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT 'doushabao',
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
