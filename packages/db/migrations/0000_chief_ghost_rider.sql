CREATE TABLE `ingest_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text NOT NULL,
	`counts_json` text,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `ingest_runs_source_started_at_idx` ON `ingest_runs` (`source`,`started_at`);--> statement-breakpoint
CREATE TABLE `recalls` (
	`id` text PRIMARY KEY NOT NULL,
	`dedupe_key` text NOT NULL,
	`title` text NOT NULL,
	`brand` text,
	`product_name` text NOT NULL,
	`model` text,
	`category` text NOT NULL,
	`severity` text NOT NULL,
	`hazard` text,
	`remedy` text,
	`recalled_at` text NOT NULL,
	`published_at` text,
	`identifiers_json` text NOT NULL,
	`lot_codes_json` text NOT NULL,
	`sources_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recalls_dedupe_key_unique` ON `recalls` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `recalls_recalled_at_idx` ON `recalls` (`recalled_at`);--> statement-breakpoint
CREATE INDEX `recalls_severity_idx` ON `recalls` (`severity`);--> statement-breakpoint
CREATE INDEX `recalls_category_idx` ON `recalls` (`category`);--> statement-breakpoint
CREATE TABLE `source_records` (
	`source` text NOT NULL,
	`source_id` text NOT NULL,
	`raw_json` text NOT NULL,
	`normalized_json` text NOT NULL,
	`content_hash` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`source`, `source_id`)
);
--> statement-breakpoint
CREATE INDEX `source_records_dedupe_key_idx` ON `source_records` (`dedupe_key`);