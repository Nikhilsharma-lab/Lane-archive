-- Migration intentionally NOT wrapped in BEGIN/COMMIT.
-- PostgreSQL forbids `ALTER TYPE ... ADD VALUE` from being combined with use
-- of the new value inside the same transaction. drizzle-kit applies each
-- `--> statement-breakpoint`-separated statement individually, providing
-- per-statement atomicity without a wrapping transaction.

ALTER TYPE "public"."notification_type" ADD VALUE 'request_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'go_live_approaching';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'impact_due_approaching';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'impact_overdue';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'override_requested';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'override_resolved';--> statement-breakpoint
CREATE TABLE "user_functional_tags" (
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_functional_tags_user_id_workspace_id_tag_pk" PRIMARY KEY("user_id","workspace_id","tag"),
	CONSTRAINT "user_functional_tags_tag_check" CHECK ("user_functional_tags"."tag" IN ('pm', 'design_head', 'lead_designer', 'designer', 'developer'))
);
--> statement-breakpoint
CREATE TABLE "gate_override_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"requester_user_id" uuid NOT NULL,
	"original_title" text NOT NULL,
	"original_description" text NOT NULL,
	"ai_extracted_problem" text,
	"ai_classification" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution" text,
	CONSTRAINT "gate_override_requests_resolution_check" CHECK ("gate_override_requests"."resolution" IS NULL OR "gate_override_requests"."resolution" IN ('approved', 'denied', 'withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "go_live_date" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "impact_due_date" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "launched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "gate_overridden_by" uuid;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "gate_override_reason" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "gate_override_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_functional_tags" ADD CONSTRAINT "user_functional_tags_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_functional_tags" ADD CONSTRAINT "user_functional_tags_workspace_id_organizations_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_override_requests" ADD CONSTRAINT "gate_override_requests_workspace_id_organizations_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_override_requests" ADD CONSTRAINT "gate_override_requests_requester_user_id_profiles_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_override_requests" ADD CONSTRAINT "gate_override_requests_resolved_by_profiles_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gate_override_requests_workspace_idx" ON "gate_override_requests" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_gate_overridden_by_profiles_id_fk" FOREIGN KEY ("gate_overridden_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;