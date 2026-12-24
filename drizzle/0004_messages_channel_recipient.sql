ALTER TABLE messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'group';
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN recipient TEXT NOT NULL DEFAULT '';
