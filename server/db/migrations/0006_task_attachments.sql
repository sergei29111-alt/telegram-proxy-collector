CREATE TABLE `task_attachments` (
	`id` integer PRIMARY KEY NOT NULL,
	`task_id` integer NOT NULL,
	`chat_id` integer,
	`thread_id` integer,
	`message_id` integer,
	`author_id` integer,
	`author_name` text NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`media` text,
	`sent_at` text NOT NULL,
	`added_by` integer NOT NULL,
	`added_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`added_by`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_attachments_task` ON `task_attachments` (`task_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `task_attachments_message` ON `task_attachments` (`task_id`,`chat_id`,`message_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `attachment_count` integer DEFAULT 0 NOT NULL;