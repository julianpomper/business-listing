CREATE INDEX "idx_users_account_id" ON "users" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "idx_users_account_email" ON "users" USING btree ("account_id","email");--> statement-breakpoint
CREATE INDEX "idx_locations_account_id" ON "locations" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "idx_locations_status" ON "locations" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_locations_account_status" ON "locations" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "idx_locations_google_place_id" ON "locations" USING btree ("google_place_id");--> statement-breakpoint
CREATE INDEX "idx_sync_queue_location_id" ON "sync_queue" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "idx_sync_queue_status" ON "sync_queue" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_sync_queue_pending" ON "sync_queue" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_account_id" ON "audit_logs" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_entity" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_created_at" ON "audit_logs" USING btree ("created_at");