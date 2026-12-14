ALTER TABLE `tasks` ADD `work_seconds` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `work_started_at` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_date` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_time` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_reason` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_by` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_at` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `due_req_message_id` integer;--> statement-breakpoint
-- Время в работе для уже существующих задач — по журналу статусов. Каждый уход из «В работе»
-- закрывает отрезок, который начался предыдущей сменой статуса этой задачи.
UPDATE `tasks` SET `work_seconds` = coalesce((
	SELECT sum(max(0, CAST(round((julianday(e.`at`) - julianday((
		SELECT p.`at` FROM `task_events` p
		WHERE p.`task_id` = e.`task_id` AND p.`type` = 'status' AND p.`id` < e.`id`
		ORDER BY p.`id` DESC LIMIT 1
	))) * 86400) AS integer)))
	FROM `task_events` e
	WHERE e.`task_id` = `tasks`.`id` AND e.`type` = 'status' AND e.`from_value` = 'in_progress'
), 0);--> statement-breakpoint
UPDATE `tasks` SET `work_started_at` = (
	SELECT e.`at` FROM `task_events` e
	WHERE e.`task_id` = `tasks`.`id` AND e.`type` = 'status' AND e.`to_value` = 'in_progress'
	ORDER BY e.`id` DESC LIMIT 1
) WHERE `status` = 'in_progress';
