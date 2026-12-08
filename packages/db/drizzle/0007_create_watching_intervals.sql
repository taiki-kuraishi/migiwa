CREATE TABLE `watching_intervals` (
	`user_id` text NOT NULL,
	`watching_key` text NOT NULL,
	`application_id` text,
	`name` text NOT NULL,
	`details` text,
	`state` text,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `watching_key`, `started_at`)
);
--> statement-breakpoint
CREATE INDEX `watching_intervals_ended_at_idx` ON `watching_intervals` (`ended_at`);