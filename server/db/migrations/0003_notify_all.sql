ALTER TABLE `members` ADD `notify_status` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `members` ADD `notify_changes` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `members` ADD `notify_comments` integer DEFAULT true NOT NULL;