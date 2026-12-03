CREATE TABLE `access_requests` (
	`tg_user_id` integer PRIMARY KEY NOT NULL,
	`username` text,
	`first_name` text,
	`last_name` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_at` text NOT NULL,
	`decided_at` text,
	`decided_by` integer,
	FOREIGN KEY (`decided_by`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "access_requests_status" CHECK("access_requests"."status" IN ('pending','approved','rejected'))
);
--> statement-breakpoint
CREATE TABLE `directions` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`short_name` text NOT NULL,
	`color` text NOT NULL,
	`topic_id` integer,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`archived_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `directions_name_unique` ON `directions` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `directions_topic_id_unique` ON `directions` (`topic_id`);--> statement-breakpoint
CREATE TABLE `login_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`browser_secret_hash` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`tg_user_id` integer,
	`user_agent` text,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	CONSTRAINT "login_requests_status" CHECK("login_requests"."status" IN ('pending','approved','denied','used'))
);
--> statement-breakpoint
CREATE INDEX `login_requests_secret` ON `login_requests` (`browser_secret_hash`);--> statement-breakpoint
CREATE TABLE `members` (
	`id` integer PRIMARY KEY NOT NULL,
	`username` text,
	`first_name` text NOT NULL,
	`last_name` text,
	`display_name` text NOT NULL,
	`initials` text NOT NULL,
	`role` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`can_dm` integer DEFAULT false NOT NULL,
	`notify_assigned` integer DEFAULT true NOT NULL,
	`notify_review` integer DEFAULT true NOT NULL,
	`notify_returned` integer DEFAULT true NOT NULL,
	`notify_due` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text,
	CONSTRAINT "members_role" CHECK("members"."role" IN ('owner','member','viewer'))
);
--> statement-breakpoint
CREATE INDEX `members_username` ON `members` (lower("username"));--> statement-breakpoint
CREATE TABLE `sent_log` (
	`key` text PRIMARY KEY NOT NULL,
	`sent_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`member_id` integer NOT NULL,
	`kind` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`last_used_at` text NOT NULL,
	`user_agent` text,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sessions_kind" CHECK("sessions"."kind" IN ('web','miniapp'))
);
--> statement-breakpoint
CREATE INDEX `sessions_member` ON `sessions` (`member_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_events` (
	`id` integer PRIMARY KEY NOT NULL,
	`task_id` integer NOT NULL,
	`actor_id` integer,
	`at` text NOT NULL,
	`type` text NOT NULL,
	`from_value` text,
	`to_value` text,
	`note` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "task_events_type" CHECK("task_events"."type" IN ('created','status','assignee','due','priority','direction','title','description','blocked','unblocked','deleted','comment'))
);
--> statement-breakpoint
CREATE INDEX `task_events_task` ON `task_events` (`task_id`,`id`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`direction_id` integer NOT NULL,
	`assignee_id` integer,
	`creator_id` integer NOT NULL,
	`due_date` text,
	`priority` text DEFAULT 'normal' NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`is_blocked` integer DEFAULT false NOT NULL,
	`blocked_reason` text,
	`src_chat_id` integer,
	`src_thread_id` integer,
	`src_message_id` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`done_at` text,
	`deleted_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`direction_id`) REFERENCES `directions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`creator_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tasks_title" CHECK(length("tasks"."title") BETWEEN 1 AND 200),
	CONSTRAINT "tasks_description" CHECK(length("tasks"."description") <= 5000),
	CONSTRAINT "tasks_priority" CHECK("tasks"."priority" IN ('normal','urgent')),
	CONSTRAINT "tasks_status" CHECK("tasks"."status" IN ('new','in_progress','review','done')),
	CONSTRAINT "tasks_blocked" CHECK("tasks"."is_blocked" = 0 OR coalesce(length("tasks"."blocked_reason"), 0) > 0),
	CONSTRAINT "tasks_done_at" CHECK(("tasks"."status" = 'done') = ("tasks"."done_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `tasks_board` ON `tasks` (`deleted_at`,`status`,`done_at`);--> statement-breakpoint
CREATE INDEX `tasks_assignee` ON `tasks` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `tasks_due` ON `tasks` (`due_date`);