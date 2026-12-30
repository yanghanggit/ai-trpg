CREATE TABLE "action_order_turns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"seq" bigserial NOT NULL,
	"kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"subject_name" text NOT NULL,
	"stage_id" uuid,
	"clock" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "action_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"strategy" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "actor_conditions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"text" text NOT NULL,
	"source" text NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "actor_controls" (
	"actor_id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "actor_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actor_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE TABLE "actor_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"actor_id" uuid NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"look" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"stats" jsonb NOT NULL,
	"max_targets" integer DEFAULT 1 NOT NULL,
	"affixes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"participates_in_appearance" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "actor_signature_names" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"observer_actor_id" uuid NOT NULL,
	"signature_id" uuid NOT NULL,
	"name" text NOT NULL,
	"source" text DEFAULT 'self' NOT NULL,
	"learned_stage_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "actor_signatures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"actor_id" uuid NOT NULL,
	"form" text NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actor_signatures_form_format" CHECK ("actor_signatures"."form" ~ '^[^:[\]\r\n]+:\S[^\r\n]*$')
);
--> statement-breakpoint
CREATE TABLE "actors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"stage_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"profile" text NOT NULL,
	"stats" jsonb NOT NULL,
	"hp" integer NOT NULL,
	"death_declared_at" timestamp with time zone,
	"is_default_player_actor" boolean DEFAULT false NOT NULL,
	"concealed" boolean DEFAULT false NOT NULL,
	"equipment" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status_effects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"knowledge_access" text[] DEFAULT '{}'::text[] NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "affix_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "affix_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE TABLE "agent_memories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_type" text DEFAULT 'actor' NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"context_usage_ratio" real DEFAULT 0 NOT NULL,
	"opening_kinds" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memory_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"memory_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"type" text NOT NULL,
	"content" text NOT NULL,
	"tool_calls" jsonb,
	"tool_call_id" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "appearances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"signature_id" uuid NOT NULL,
	"text" text NOT NULL,
	"source" text NOT NULL,
	"key" text,
	"input" jsonb NOT NULL,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corpse_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"actor_name" text NOT NULL,
	"stage_id" uuid NOT NULL,
	"trigger_actor_id" uuid,
	"trigger_actor_name" text,
	"trigger_order_id" uuid,
	"trigger_action_index" integer,
	"cause" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"dropped_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dialogue_blocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"action_kind" text NOT NULL,
	"target_actor_id" uuid,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text NOT NULL,
	"failure_kind" text,
	"model" text,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drop_bag_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"actor_id" uuid NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"look" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"stats" jsonb NOT NULL,
	"max_targets" integer DEFAULT 1 NOT NULL,
	"affixes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"participates_in_appearance" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"clock" integer NOT NULL,
	"kind" text NOT NULL,
	"stage_id" uuid,
	"source_actor_id" uuid,
	"target_actor_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_players" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	"abandoned_at" timestamp with time zone,
	"content_version" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"clock" integer DEFAULT 0 NOT NULL,
	"entity_seq" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gate_identities" (
	"game_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gate_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE TABLE "item_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"queue" text DEFAULT 'default' NOT NULL,
	"game_id" uuid,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"serialization_key" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 1 NOT NULL,
	"error" text,
	"error_code" text,
	"progress" jsonb,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"result" jsonb,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_by" text,
	"locked_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stage_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stage_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE TABLE "stage_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"stage_id" uuid NOT NULL,
	"key" text,
	"zone_key" text,
	"gate_key" text,
	"name" text NOT NULL,
	"look" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"stats" jsonb NOT NULL,
	"max_targets" integer DEFAULT 1 NOT NULL,
	"affixes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"participates_in_appearance" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stage_items_scope_check" CHECK (("stage_items"."zone_key" is not null and "stage_items"."gate_key" is null) or ("stage_items"."zone_key" is null and "stage_items"."gate_key" is not null))
);
--> statement-breakpoint
CREATE TABLE "stage_passages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"world_id" uuid NOT NULL,
	"from_stage_id" uuid NOT NULL,
	"to_stage_id" uuid NOT NULL,
	"from_gate_key" text NOT NULL,
	"to_gate_key" text NOT NULL,
	"forward" text DEFAULT 'open' NOT NULL,
	"backward" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stage_passages_forward_check" CHECK ("stage_passages"."forward" in ('open', 'sealed', 'none')),
	CONSTRAINT "stage_passages_backward_check" CHECK ("stage_passages"."backward" in ('open', 'sealed', 'none')),
	CONSTRAINT "stage_passages_direction_check" CHECK ("stage_passages"."forward" <> 'none' or "stage_passages"."backward" <> 'none')
);
--> statement-breakpoint
CREATE TABLE "stage_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"first_visited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_visited_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"world_id" uuid NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"profile" text NOT NULL,
	"environment" text NOT NULL,
	"zones" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opening_briefing" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"teleport_blocked" boolean DEFAULT false NOT NULL,
	"ordinal" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status_effect_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_effect_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE UNLOGGED TABLE "temp_kv_entries" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "turn_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"subject_name" text NOT NULL,
	"status" text NOT NULL,
	"plan" jsonb,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "vector_document_terms" (
	"document_id" uuid NOT NULL,
	"collection" text NOT NULL,
	"term" text NOT NULL,
	"term_frequency" integer NOT NULL,
	CONSTRAINT "vector_document_terms_document_id_term_pk" PRIMARY KEY("document_id","term")
);
--> statement-breakpoint
CREATE TABLE "vector_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"collection" text NOT NULL,
	"source" text,
	"doc_type" text,
	"title" text,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"access" text[] DEFAULT '{}'::text[] NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"embedding_model" text NOT NULL,
	"lexical_length" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "world_identities" (
	"game_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "world_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
CREATE TABLE "worlds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"game_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"profile" text NOT NULL,
	"campaign_setting" text NOT NULL,
	"global_rules" text NOT NULL,
	"function_prompts" jsonb NOT NULL,
	"gameplay_rules" jsonb,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zone_identities" (
	"game_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zone_identities_game_id_key_pk" PRIMARY KEY("game_id","key")
);
--> statement-breakpoint
ALTER TABLE "action_order_turns" ADD CONSTRAINT "action_order_turns_order_id_action_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."action_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_orders" ADD CONSTRAINT "action_orders_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_conditions" ADD CONSTRAINT "actor_conditions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_conditions" ADD CONSTRAINT "actor_conditions_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_controls" ADD CONSTRAINT "actor_controls_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_controls" ADD CONSTRAINT "actor_controls_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_controls" ADD CONSTRAINT "actor_controls_player_id_game_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."game_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_identities" ADD CONSTRAINT "actor_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_items" ADD CONSTRAINT "actor_items_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_signature_names" ADD CONSTRAINT "actor_signature_names_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_signature_names" ADD CONSTRAINT "actor_signature_names_observer_actor_id_actors_id_fk" FOREIGN KEY ("observer_actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_signature_names" ADD CONSTRAINT "actor_signature_names_signature_id_actor_signatures_id_fk" FOREIGN KEY ("signature_id") REFERENCES "public"."actor_signatures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_signature_names" ADD CONSTRAINT "actor_signature_names_learned_stage_id_stages_id_fk" FOREIGN KEY ("learned_stage_id") REFERENCES "public"."stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_signatures" ADD CONSTRAINT "actor_signatures_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affix_identities" ADD CONSTRAINT "affix_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_messages" ADD CONSTRAINT "agent_memory_messages_memory_id_agent_memories_id_fk" FOREIGN KEY ("memory_id") REFERENCES "public"."agent_memories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appearances" ADD CONSTRAINT "appearances_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appearances" ADD CONSTRAINT "appearances_signature_id_actor_signatures_id_fk" FOREIGN KEY ("signature_id") REFERENCES "public"."actor_signatures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corpse_tasks" ADD CONSTRAINT "corpse_tasks_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corpse_tasks" ADD CONSTRAINT "corpse_tasks_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corpse_tasks" ADD CONSTRAINT "corpse_tasks_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corpse_tasks" ADD CONSTRAINT "corpse_tasks_trigger_actor_id_actors_id_fk" FOREIGN KEY ("trigger_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corpse_tasks" ADD CONSTRAINT "corpse_tasks_trigger_order_id_action_orders_id_fk" FOREIGN KEY ("trigger_order_id") REFERENCES "public"."action_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dialogue_blocks" ADD CONSTRAINT "dialogue_blocks_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dialogue_blocks" ADD CONSTRAINT "dialogue_blocks_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dialogue_blocks" ADD CONSTRAINT "dialogue_blocks_player_id_game_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."game_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dialogue_blocks" ADD CONSTRAINT "dialogue_blocks_target_actor_id_actors_id_fk" FOREIGN KEY ("target_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drop_bag_items" ADD CONSTRAINT "drop_bag_items_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_messages" ADD CONSTRAINT "game_messages_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_messages" ADD CONSTRAINT "game_messages_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_messages" ADD CONSTRAINT "game_messages_source_actor_id_actors_id_fk" FOREIGN KEY ("source_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_messages" ADD CONSTRAINT "game_messages_target_actor_id_actors_id_fk" FOREIGN KEY ("target_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_identities" ADD CONSTRAINT "gate_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_identities" ADD CONSTRAINT "item_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_identities" ADD CONSTRAINT "stage_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_items" ADD CONSTRAINT "stage_items_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_passages" ADD CONSTRAINT "stage_passages_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_passages" ADD CONSTRAINT "stage_passages_from_stage_id_stages_id_fk" FOREIGN KEY ("from_stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_passages" ADD CONSTRAINT "stage_passages_to_stage_id_stages_id_fk" FOREIGN KEY ("to_stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_visits" ADD CONSTRAINT "stage_visits_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_visits" ADD CONSTRAINT "stage_visits_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_visits" ADD CONSTRAINT "stage_visits_stage_id_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stages" ADD CONSTRAINT "stages_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_effect_identities" ADD CONSTRAINT "status_effect_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turn_plans" ADD CONSTRAINT "turn_plans_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vector_document_terms" ADD CONSTRAINT "vector_document_terms_document_id_vector_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."vector_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_identities" ADD CONSTRAINT "world_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zone_identities" ADD CONSTRAINT "zone_identities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "action_order_turns_order_seq_idx" ON "action_order_turns" USING btree ("order_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "action_orders_game_active_unique" ON "action_orders" USING btree ("game_id") WHERE "action_orders"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "actor_conditions_current_unique" ON "actor_conditions" USING btree ("actor_id") WHERE "actor_conditions"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "actor_conditions_game_created_idx" ON "actor_conditions" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "actor_controls_player_unique" ON "actor_controls" USING btree ("game_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "actor_identities_name_unique" ON "actor_identities" USING btree ("game_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "actor_signature_names_observer_signature_unique" ON "actor_signature_names" USING btree ("observer_actor_id","signature_id");--> statement-breakpoint
CREATE INDEX "actor_signature_names_game_observer_idx" ON "actor_signature_names" USING btree ("game_id","observer_actor_id");--> statement-breakpoint
CREATE INDEX "actor_signatures_actor_idx" ON "actor_signatures" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "actor_signatures_current_unique" ON "actor_signatures" USING btree ("actor_id") WHERE "actor_signatures"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "affix_identities_name_unique" ON "affix_identities" USING btree ("game_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_memories_game_owner_unique" ON "agent_memories" USING btree ("game_id","owner_type","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_memory_messages_memory_sequence_unique" ON "agent_memory_messages" USING btree ("memory_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "appearances_current_unique" ON "appearances" USING btree ("signature_id") WHERE "appearances"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "appearances_game_created_idx" ON "appearances" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "appearances_signature_created_idx" ON "appearances" USING btree ("signature_id","created_at");--> statement-breakpoint
CREATE INDEX "appearances_signature_key_idx" ON "appearances" USING btree ("signature_id","key");--> statement-breakpoint
CREATE INDEX "corpse_tasks_game_status_idx" ON "corpse_tasks" USING btree ("game_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "corpse_tasks_pending_actor_unique" ON "corpse_tasks" USING btree ("game_id","actor_id") WHERE "corpse_tasks"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "dialogue_blocks_game_created_idx" ON "dialogue_blocks" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "dialogue_blocks_game_hash_idx" ON "dialogue_blocks" USING btree ("game_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "game_messages_game_sequence_unique" ON "game_messages" USING btree ("game_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "game_players_game_unique" ON "game_players" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "games_owner_slug_unique" ON "games" USING btree ("owner_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "gate_identities_name_unique" ON "gate_identities" USING btree ("game_id","scope","normalized_name");--> statement-breakpoint
CREATE INDEX "jobs_claim_idx" ON "jobs" USING btree ("queue","status","run_at","created_at");--> statement-breakpoint
CREATE INDEX "jobs_status_created_idx" ON "jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "jobs_status_finished_idx" ON "jobs" USING btree ("status","finished_at");--> statement-breakpoint
CREATE INDEX "jobs_kind_idx" ON "jobs" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "jobs_game_updated_idx" ON "jobs" USING btree ("game_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_serialization_unique" ON "jobs" USING btree ("queue","serialization_key") WHERE "jobs"."serialization_key" is not null and "jobs"."status" in ('pending', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "stage_identities_name_unique" ON "stage_identities" USING btree ("game_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "stage_passages_world_pair_unique" ON "stage_passages" USING btree ("world_id","from_stage_id","to_stage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stage_visits_actor_stage_unique" ON "stage_visits" USING btree ("actor_id","stage_id");--> statement-breakpoint
CREATE INDEX "stage_visits_game_actor_idx" ON "stage_visits" USING btree ("game_id","actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stages_world_name_unique" ON "stages" USING btree ("world_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "stages_world_seq_unique" ON "stages" USING btree ("world_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "status_effect_identities_name_unique" ON "status_effect_identities" USING btree ("game_id","normalized_name");--> statement-breakpoint
CREATE INDEX "temp_kv_entries_expires_at_idx" ON "temp_kv_entries" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "turn_plans_game_idx" ON "turn_plans" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "vector_document_terms_collection_term_idx" ON "vector_document_terms" USING btree ("collection","term");--> statement-breakpoint
CREATE UNIQUE INDEX "vector_documents_collection_hash_unique" ON "vector_documents" USING btree ("collection","content_hash");--> statement-breakpoint
CREATE INDEX "vector_documents_collection_idx" ON "vector_documents" USING btree ("collection");--> statement-breakpoint
CREATE INDEX "vector_documents_collection_model_idx" ON "vector_documents" USING btree ("collection","embedding_model");--> statement-breakpoint
CREATE INDEX "vector_documents_embedding_hnsw" ON "vector_documents" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "world_identities_name_unique" ON "world_identities" USING btree ("game_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "worlds_game_unique" ON "worlds" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "zone_identities_name_unique" ON "zone_identities" USING btree ("game_id","scope","normalized_name");