CREATE TABLE `recurring_tasks` (
	`id` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`direction_id` integer NOT NULL,
	`assignee_id` integer,
	`priority` text DEFAULT 'normal' NOT NULL,
	`schedule_kind` text NOT NULL,
	`weekdays` text,
	`month_day` integer,
	`create_time` text DEFAULT '10:00' NOT NULL,
	`due_offset_days` integer,
	`due_time` text,
	`is_active` integer DEFAULT true NOT NULL,
	`creator_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`direction_id`) REFERENCES `directions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`creator_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "recurring_title" CHECK(length("recurring_tasks"."title") BETWEEN 1 AND 200),
	CONSTRAINT "recurring_kind" CHECK("recurring_tasks"."schedule_kind" IN ('daily','weekly','monthly')),
	CONSTRAINT "recurring_priority" CHECK("recurring_tasks"."priority" IN ('normal','urgent'))
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `recurring_id` integer;