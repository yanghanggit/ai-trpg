CREATE TABLE "death_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"actor_name" text NOT NULL,
	"stage_id" uuid NOT NULL,
	"trigger_actor_id" uuid,
	"trigger_actor_name" text,
	"trigger_order_id" uuid,
	"trigger_round" integer,
	"trigger_action_index" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"declared_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"job_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "death_tasks" ADD CONSTRAINT "death_tasks_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "death_tasks" ADD CONSTRAINT "death_tasks_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "death_tasks" ADD CONSTRAINT "death_tasks_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "death_tasks" ADD CONSTRAINT "death_tasks_trigger_actor_id_actors_id_fk" FOREIGN KEY ("trigger_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "death_tasks" ADD CONSTRAINT "death_tasks_trigger_order_id_action_orders_id_fk" FOREIGN KEY ("trigger_order_id") REFERENCES "public"."action_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "death_tasks_game_status_idx" ON "death_tasks" USING btree ("game_id","status");--> statement-breakpoint
CREATE INDEX "death_tasks_order_round_idx" ON "death_tasks" USING btree ("trigger_order_id","trigger_round");--> statement-breakpoint
CREATE UNIQUE INDEX "death_tasks_active_actor_unique" ON "death_tasks" USING btree ("game_id","actor_id") WHERE "death_tasks"."status" in ('pending', 'declared', 'running');