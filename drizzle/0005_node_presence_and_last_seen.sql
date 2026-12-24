ALTER TABLE nodes ADD COLUMN presence TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN presence_channel TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN presence_recipient TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN presence_at INTEGER;
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN last_seen_at INTEGER;
