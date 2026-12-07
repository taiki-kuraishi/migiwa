CREATE TABLE `competing_intervals` (
	`user_id` text NOT NULL,
	`competing_key` text NOT NULL,
	`application_id` text,
	`name` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `competing_key`, `started_at`)
);
--> statement-breakpoint
CREATE INDEX `competing_intervals_ended_at_idx` ON `competing_intervals` (`ended_at`);