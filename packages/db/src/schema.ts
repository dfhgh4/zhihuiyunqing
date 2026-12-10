import { pgTable, uniqueIndex, pgPolicy, check, uuid, text, timestamp, foreignKey, unique, smallint, jsonb, boolean, inet, index, integer, date, bigserial, numeric, bigint, type AnyPgColumn, primaryKey, pgView } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const users = pgTable("users", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	phone: text(),
	email: text(),
	wechatOpenId: text("wechat_open_id"),
	name: text(),
	avatarUrl: text("avatar_url"),
	passwordHash: text("password_hash"),
	status: text().default('active').notNull(),
	ageBand: text("age_band"),
	gradeLevel: smallint("grade_level"),
	notificationPreferences: jsonb("notification_preferences").default(sql`'{}'::jsonb`).notNull(),
	lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	uniqueIndex("users_email_uq").using("btree", sql`lower(email)`).where(sql`((email IS NOT NULL) AND (deleted_at IS NULL))`),
	uniqueIndex("users_phone_uq").using("btree", table.phone.asc().nullsLast().op("text_ops")).where(sql`((phone IS NOT NULL) AND (deleted_at IS NULL))`),
	uniqueIndex("users_wechat_uq").using("btree", table.wechatOpenId.asc().nullsLast().op("text_ops")).where(sql`((wechat_open_id IS NOT NULL) AND (deleted_at IS NULL))`),
	pgPolicy("rls_users_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((id = app_current_user_id()) OR (app_is_org_admin() AND app_is_org_member_of(id)) OR app_is_teacher_of(id) OR app_is_guardian_of(id) OR app_is_guardian_for(id))` }),
	pgPolicy("rls_users_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("users_status_check", sql`status = ANY (ARRAY['active'::text, 'disabled'::text, 'deleted'::text])`),
	check("users_age_band_check", sql`age_band = ANY (ARRAY['under14'::text, 'age_14_17'::text, 'adult'::text])`),
	check("users_grade_level_check", sql`grade_level IS NULL OR (grade_level >= 1 AND grade_level <= 12)`),
]);

export const studentCredentials = pgTable("student_credentials", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	orgId: uuid("org_id").notNull(),
	studentCode: text("student_code").notNull(),
	passwordHash: text("password_hash"),
	status: text().default('invited').notNull(),
	failedAttempts: smallint("failed_attempts").default(0).notNull(),
	lockedUntil: timestamp("locked_until", { withTimezone: true, mode: 'string' }),
	activationTokenHash: text("activation_token_hash"),
	activationExpiresAt: timestamp("activation_expires_at", { withTimezone: true, mode: 'string' }),
	resetTokenHash: text("reset_token_hash"),
	resetExpiresAt: timestamp("reset_expires_at", { withTimezone: true, mode: 'string' }),
	activatedAt: timestamp("activated_at", { withTimezone: true, mode: 'string' }),
	lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("student_credentials_activation_uq").using("btree", table.activationTokenHash.asc().nullsLast().op("text_ops")).where(sql`(activation_token_hash IS NOT NULL)`),
	uniqueIndex("student_credentials_reset_uq").using("btree", table.resetTokenHash.asc().nullsLast().op("text_ops")).where(sql`(reset_token_hash IS NOT NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "student_credentials_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "student_credentials_org_id_fkey"
		}).onDelete("cascade"),
	unique("student_credentials_user_id_org_id_key").on(table.userId, table.orgId),
	unique("student_credentials_org_id_student_code_key").on(table.orgId, table.studentCode),
	pgPolicy("rls_student_credentials_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR app_is_org_admin())` }),
	pgPolicy("rls_student_credentials_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("student_credentials_status_check", sql`status = ANY (ARRAY['invited'::text, 'active'::text, 'disabled'::text])`),
	check("student_credentials_check", sql`(status <> 'active'::text) OR (password_hash IS NOT NULL)`),
]);

export const orgs = pgTable("orgs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	type: text().notNull(),
	name: text().notNull(),
	slug: text(),
	status: text().default('active').notNull(),
	planId: text("plan_id"),
	deploymentMode: text("deployment_mode").default('cloud').notNull(),
	settings: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	unique("orgs_slug_key").on(table.slug),
	pgPolicy("rls_orgs_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((id = app_current_org_id()) OR app_is_member_of_org(id))` }),
	pgPolicy("rls_orgs_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("orgs_type_check", sql`type = ANY (ARRAY['personal'::text, 'school'::text, 'training'::text, 'internal'::text])`),
	check("orgs_status_check", sql`status = ANY (ARRAY['active'::text, 'suspended'::text, 'deleted'::text])`),
	check("orgs_deployment_mode_check", sql`deployment_mode = ANY (ARRAY['cloud'::text, 'private'::text])`),
]);

export const invitations = pgTable("invitations", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	phone: text(),
	email: text(),
	role: text().notNull(),
	tokenHash: text("token_hash").notNull(),
	invitedBy: uuid("invited_by").notNull(),
	studentUserId: uuid("student_user_id"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "invitations_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.invitedBy],
			foreignColumns: [users.id],
			name: "invitations_invited_by_fkey"
		}),
	foreignKey({
			columns: [table.studentUserId],
			foreignColumns: [users.id],
			name: "invitations_student_user_id_fkey"
		}).onDelete("cascade"),
	unique("invitations_token_hash_key").on(table.tokenHash),
	index("invitations_org_student_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.studentUserId.asc().nullsLast().op("uuid_ops")),
	pgPolicy("rls_invitations_all", { as: "permissive", for: "all", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_is_org_admin())`, withCheck: sql`((org_id = app_current_org_id()) AND app_is_org_admin())`  }),
	pgPolicy("rls_invitations_inviter_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (invited_by = app_current_user_id()))` }),
	pgPolicy("rls_invitations_inviter_insert", { as: "permissive", for: "insert", to: ["app_runtime"], withCheck: sql`((org_id = app_current_org_id()) AND (invited_by = app_current_user_id()) AND (role = 'parent'::text))` }),
	check("invitations_check", sql`(phone IS NOT NULL) OR (email IS NOT NULL)`),
]);

export const guardianLinks = pgTable("guardian_links", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	guardianUserId: uuid("guardian_user_id").notNull(),
	studentUserId: uuid("student_user_id").notNull(),
	orgId: uuid("org_id"),
	relation: text().default('parent').notNull(),
	status: text().default('pending').notNull(),
	consentId: uuid("consent_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("guardian_links_unique_idx").using("btree", sql`guardian_user_id`, sql`student_user_id`, sql`COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)`),
	foreignKey({
			columns: [table.guardianUserId],
			foreignColumns: [users.id],
			name: "guardian_links_guardian_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.studentUserId],
			foreignColumns: [users.id],
			name: "guardian_links_student_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "guardian_links_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.consentId],
			foreignColumns: [consents.id],
			name: "guardian_links_consent_fk"
		}).onDelete("set null"),
	pgPolicy("rls_guardian_links_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((guardian_user_id = app_current_user_id()) OR (student_user_id = app_current_user_id()) OR app_is_org_admin())` }),
	pgPolicy("rls_guardian_links_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("guardian_links_relation_check", sql`relation = ANY (ARRAY['parent'::text, 'guardian'::text, 'other'::text])`),
	check("guardian_links_status_check", sql`status = ANY (ARRAY['pending'::text, 'active'::text, 'revoked'::text])`),
]);

export const consents = pgTable("consents", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	subjectUserId: uuid("subject_user_id").notNull(),
	orgId: uuid("org_id"),
	type: text().notNull(),
	version: text().notNull(),
	granted: boolean().notNull(),
	grantedAt: timestamp("granted_at", { withTimezone: true, mode: 'string' }),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	ip: inet(),
	userAgent: text("user_agent"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "consents_user_id_fkey"
		}),
	foreignKey({
			columns: [table.subjectUserId],
			foreignColumns: [users.id],
			name: "consents_subject_user_id_fkey"
		}),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "consents_org_id_fkey"
		}).onDelete("set null"),
	pgPolicy("rls_consents_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR (subject_user_id = app_current_user_id()) OR app_is_org_admin())` }),
	pgPolicy("rls_consents_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("consents_type_check", sql`type = ANY (ARRAY['privacy'::text, 'data_processing'::text, 'school_share'::text, 'recording'::text, 'marketing'::text, 'parental_consent'::text])`),
]);

export const questions = pgTable("questions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	ownerOrgId: uuid("owner_org_id"),
	creatorUserId: uuid("creator_user_id"),
	visibility: text().default('private').notNull(),
	subjectId: text("subject_id").notNull(),
	stem: text().notNull(),
	type: text().notNull(),
	options: jsonb(),
	answer: jsonb().notNull(),
	solution: text(),
	hints: jsonb().default([]).notNull(),
	difficulty: smallint().default(3).notNull(),
	source: text().default('imported').notNull(),
	sourceRef: text("source_ref"),
	sourceVersion: text("source_version"),
	license: text(),
	licenseStatus: text("license_status").default('unknown').notNull(),
	verified: boolean().default(false).notNull(),
	verifiedBy: uuid("verified_by"),
	verifiedAt: timestamp("verified_at", { withTimezone: true, mode: 'string' }),
	status: text().default('draft').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	figureSvg: text("figure_svg"),
}, (table) => [
	index("questions_owner_visibility_idx").using("btree", table.ownerOrgId.asc().nullsLast().op("text_ops"), table.visibility.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("questions_source_ref_uq").using("btree", sql`source`, sql`source_ref`, sql`COALESCE(owner_org_id, '00000000-0000-0000-0000-000000000000'::`).where(sql`(source_ref IS NOT NULL)`),
	index("questions_status_idx").using("btree", table.status.asc().nullsLast().op("text_ops")),
	index("questions_stem_trgm_idx").using("gin", table.stem.asc().nullsLast().op("gin_trgm_ops")),
	index("questions_subject_difficulty_idx").using("btree", table.subjectId.asc().nullsLast().op("text_ops"), table.difficulty.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.ownerOrgId],
			foreignColumns: [orgs.id],
			name: "questions_owner_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.creatorUserId],
			foreignColumns: [users.id],
			name: "questions_creator_user_id_fkey"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "questions_subject_id_fkey"
		}),
	foreignKey({
			columns: [table.verifiedBy],
			foreignColumns: [users.id],
			name: "questions_verified_by_fkey"
		}),
	pgPolicy("rls_questions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_question(id)` }),
	pgPolicy("rls_questions_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_questions_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	pgPolicy("rls_questions_delete", { as: "permissive", for: "delete", to: ["app_runtime"] }),
	check("questions_visibility_check", sql`visibility = ANY (ARRAY['platform'::text, 'org'::text, 'private'::text])`),
	check("questions_type_check", sql`type = ANY (ARRAY['single_choice'::text, 'multi_choice'::text, 'fill_blank'::text, 'short_answer'::text, 'proof'::text, 'calculation'::text])`),
	check("questions_difficulty_check", sql`(difficulty >= 1) AND (difficulty <= 5)`),
	check("questions_source_check", sql`source = ANY (ARRAY['taxonomy'::text, 'generated'::text, 'teacher'::text, 'imported'::text, 'manual'::text])`),
	check("questions_status_check", sql`status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text])`),
	check("questions_check", sql`((visibility = 'platform'::text) AND (owner_org_id IS NULL)) OR ((visibility = ANY (ARRAY['org'::text, 'private'::text])) AND (owner_org_id IS NOT NULL))`),
	check("questions_check1", sql`(visibility <> 'private'::text) OR (creator_user_id IS NOT NULL)`),
]);

export const learningPaths = pgTable("learning_paths", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	subjectId: text("subject_id").notNull(),
	targetKpId: text("target_kp_id").notNull(),
	graphVersion: text("graph_version"),
	algorithmVersion: text("algorithm_version"),
	status: text().default('active').notNull(),
	createdBy: text("created_by").default('system').notNull(),
	createdByUserId: uuid("created_by_user_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("paths_user_status_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "learning_paths_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "learning_paths_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "learning_paths_subject_id_fkey"
		}),
	foreignKey({
			columns: [table.targetKpId],
			foreignColumns: [knowledgePoints.id],
			name: "learning_paths_target_kp_id_fkey"
		}),
	foreignKey({
			columns: [table.createdByUserId],
			foreignColumns: [users.id],
			name: "learning_paths_created_by_user_id_fkey"
		}).onDelete("set null"),
	pgPolicy("rls_learning_paths_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_learning_paths_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("learning_paths_created_by_check", sql`created_by = ANY (ARRAY['system'::text, 'teacher'::text])`),
	check("learning_paths_status_check", sql`status = ANY (ARRAY['active'::text, 'completed'::text, 'archived'::text])`),
]);

export const learningPathItems = pgTable("learning_path_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	pathId: uuid("path_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	lessonVersionId: uuid("lesson_version_id"),
	questionSnapshot: jsonb("question_snapshot").default([]).notNull(),
	orderIndex: smallint("order_index").notNull(),
	reason: text(),
	status: text().default('pending').notNull(),
	versionPinned: boolean("version_pinned").default(false).notNull(),
	completedAt: timestamp("completed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("path_items_path_idx").using("btree", table.pathId.asc().nullsLast().op("int2_ops"), table.orderIndex.asc().nullsLast().op("int2_ops")),
	foreignKey({
			columns: [table.pathId],
			foreignColumns: [learningPaths.id],
			name: "learning_path_items_path_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "learning_path_items_knowledge_point_id_fkey"
		}),
	foreignKey({
			columns: [table.lessonVersionId],
			foreignColumns: [contentVersions.id],
			name: "path_items_lesson_version_fk"
		}).onDelete("set null"),
	unique("learning_path_items_path_id_knowledge_point_id_key").on(table.pathId, table.knowledgePointId),
	unique("learning_path_items_path_id_order_index_key").on(table.pathId, table.orderIndex),
	pgPolicy("rls_learning_path_items_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(EXISTS ( SELECT 1
   FROM learning_paths lp
  WHERE ((lp.id = learning_path_items.path_id) AND (lp.org_id = app_current_org_id()) AND app_can_access_student(lp.user_id))))` }),
	pgPolicy("rls_learning_path_items_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("learning_path_items_status_check", sql`status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'skipped'::text])`),
]);

export const lessons = pgTable("lessons", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	contentItemId: uuid("content_item_id").notNull(),
	format: text().notNull(),
	script: jsonb().default({}).notNull(),
	durationSec: integer("duration_sec"),
	language: text().default('zh-CN').notNull(),
	renderUrl: text("render_url"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "lessons_content_item_id_fkey"
		}).onDelete("cascade"),
	unique("lessons_content_item_id_key").on(table.contentItemId),
	pgPolicy("rls_lessons_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_lesson(id)` }),
	pgPolicy("rls_lessons_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	pgPolicy("rls_lessons_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("lessons_format_check", sql`format = ANY (ARRAY['micro'::text, 'interactive'::text, 'video'::text])`),
]);

export const lessonBlocks = pgTable("lesson_blocks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	lessonId: uuid("lesson_id").notNull(),
	orderIndex: smallint("order_index").notNull(),
	type: text().notNull(),
	content: jsonb().default({}).notNull(),
	assetId: uuid("asset_id"),
}, (table) => [
	index("lesson_blocks_lesson_idx").using("btree", table.lessonId.asc().nullsLast().op("uuid_ops"), table.orderIndex.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.lessonId],
			foreignColumns: [lessons.id],
			name: "lesson_blocks_lesson_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.assetId],
			foreignColumns: [assets.id],
			name: "lesson_blocks_asset_id_fkey"
		}).onDelete("set null"),
	unique("lesson_blocks_lesson_id_order_index_key").on(table.lessonId, table.orderIndex),
	pgPolicy("rls_lesson_blocks_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_lesson(lesson_id)` }),
	pgPolicy("rls_lesson_blocks_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("lesson_blocks_type_check", sql`type = ANY (ARRAY['text'::text, 'image'::text, 'formula'::text, 'audio'::text, 'video'::text, 'quiz'::text, 'interactive'::text, 'whiteboard'::text])`),
]);

export const contentReviews = pgTable("content_reviews", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	contentItemId: uuid("content_item_id").notNull(),
	contentVersionId: uuid("content_version_id").notNull(),
	reviewerId: uuid("reviewer_id").notNull(),
	status: text().notNull(),
	comment: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("content_reviews_item_idx").using("btree", table.contentItemId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "content_reviews_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "content_reviews_content_item_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentVersionId],
			foreignColumns: [contentVersions.id],
			name: "content_reviews_content_version_id_fkey"
		}),
	foreignKey({
			columns: [table.reviewerId],
			foreignColumns: [users.id],
			name: "content_reviews_reviewer_id_fkey"
		}),
	foreignKey({
			columns: [table.contentItemId, table.contentVersionId],
			foreignColumns: [contentVersions.id, contentVersions.contentItemId],
			name: "content_reviews_version_fk"
		}),
	foreignKey({
			columns: [table.orgId, table.contentItemId],
			foreignColumns: [contentItems.id, contentItems.ownerOrgId],
			name: "content_reviews_item_org_fk"
		}),
	pgPolicy("rls_content_reviews_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_is_content_editor())` }),
	pgPolicy("rls_content_reviews_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("content_reviews_status_check", sql`status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'changes_requested'::text])`),
]);

export const reports = pgTable("reports", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id"),
	classId: uuid("class_id"),
	type: text().notNull(),
	periodStart: date("period_start").notNull(),
	periodEnd: date("period_end").notNull(),
	payload: jsonb().notNull(),
	payloadVersion: text("payload_version").default('1.0').notNull(),
	generatedBy: text("generated_by").default('system').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("reports_class_period_uq").using("btree", table.orgId.asc().nullsLast().op("date_ops"), table.classId.asc().nullsLast().op("uuid_ops"), table.periodStart.asc().nullsLast().op("uuid_ops"), table.periodEnd.asc().nullsLast().op("date_ops")).where(sql`(class_id IS NOT NULL)`),
	uniqueIndex("reports_student_period_uq").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.userId.asc().nullsLast().op("date_ops"), table.type.asc().nullsLast().op("date_ops"), table.periodStart.asc().nullsLast().op("uuid_ops"), table.periodEnd.asc().nullsLast().op("text_ops")).where(sql`(user_id IS NOT NULL)`),
	index("reports_user_type_time_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.type.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "reports_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "reports_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.classId],
			foreignColumns: [classes.id],
			name: "reports_class_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId, table.classId],
			foreignColumns: [classes.orgId, classes.id],
			name: "reports_class_org_fk"
		}).onDelete("cascade"),
	pgPolicy("rls_reports_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND ((user_id = app_current_user_id()) OR app_can_access_student(user_id) OR ((class_id IS NOT NULL) AND app_can_access_class(class_id))))` }),
	pgPolicy("rls_reports_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("reports_type_check", sql`type = ANY (ARRAY['weekly'::text, 'diagnostic'::text, 'class'::text, 'term'::text])`),
	check("reports_generated_by_check", sql`generated_by = ANY (ARRAY['system'::text, 'teacher'::text])`),
	check("reports_check", sql`((type = 'class'::text) AND (class_id IS NOT NULL) AND (user_id IS NULL)) OR ((type <> 'class'::text) AND (user_id IS NOT NULL) AND (class_id IS NULL))`),
]);

export const promptVersions = pgTable("prompt_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	task: text().notNull(),
	version: text().notNull(),
	template: text().notNull(),
	contentHash: text("content_hash").notNull(),
	schema: jsonb(),
	active: boolean().default(false).notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("prompt_versions_one_active_uq").using("btree", table.task.asc().nullsLast().op("text_ops")).where(sql`active`),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "prompt_versions_created_by_fkey"
		}),
	unique("prompt_versions_task_version_key").on(table.task, table.version),
]);

export const subjects = pgTable("subjects", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	pgPolicy("rls_subjects_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
]);

export const knowledgePoints = pgTable("knowledge_points", {
	id: text().primaryKey().notNull(),
	subjectId: text("subject_id").notNull(),
	name: text().notNull(),
	domain: text(),
	grade: smallint().notNull(),
	semester: text(),
	chapter: text(),
	type: text(),
	description: text(),
	masteryCriteria: jsonb("mastery_criteria").default([]).notNull(),
	diagnosticQuestion: jsonb("diagnostic_question"),
	source: text(),
	sourceVersion: text("source_version"),
	license: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("kp_subject_grade_idx").using("btree", table.subjectId.asc().nullsLast().op("int2_ops"), table.grade.asc().nullsLast().op("text_ops"), table.semester.asc().nullsLast().op("int2_ops")),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "knowledge_points_subject_id_fkey"
		}),
	pgPolicy("rls_knowledge_points_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("knowledge_points_grade_check", sql`(grade >= 1) AND (grade <= 14)`),
	check("knowledge_points_semester_check", sql`semester = ANY (ARRAY['上'::text, '下'::text, '全'::text])`),
	check("knowledge_points_type_check", sql`type = ANY (ARRAY['conceptual'::text, 'procedural'::text, 'reasoning'::text, 'application'::text, 'modeling'::text])`),
]);

export const prerequisiteEdges = pgTable("prerequisite_edges", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	topicId: text("topic_id").notNull(),
	prerequisiteId: text("prerequisite_id").notNull(),
	strength: text().default('hard').notNull(),
	reason: text(),
	source: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("prereq_prereq_idx").using("btree", table.prerequisiteId.asc().nullsLast().op("text_ops")),
	index("prereq_topic_idx").using("btree", table.topicId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.topicId],
			foreignColumns: [knowledgePoints.id],
			name: "prerequisite_edges_topic_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.prerequisiteId],
			foreignColumns: [knowledgePoints.id],
			name: "prerequisite_edges_prerequisite_id_fkey"
		}).onDelete("cascade"),
	unique("prerequisite_edges_topic_id_prerequisite_id_key").on(table.topicId, table.prerequisiteId),
	pgPolicy("rls_prerequisite_edges_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("prerequisite_edges_strength_check", sql`strength = ANY (ARRAY['hard'::text, 'soft'::text])`),
	check("prerequisite_edges_check", sql`topic_id <> prerequisite_id`),
]);

export const sessions = pgTable("sessions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	activeOrgId: uuid("active_org_id").notNull(),
	tokenHash: text("token_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("sessions_expires_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	index("sessions_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "sessions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.activeOrgId],
			foreignColumns: [orgs.id],
			name: "sessions_active_org_id_fkey"
		}).onDelete("cascade"),
	unique("sessions_token_hash_key").on(table.tokenHash),
	pgPolicy("rls_sessions_all", { as: "permissive", for: "all", to: ["app_runtime"], using: sql`(user_id = app_current_user_id())`, withCheck: sql`(user_id = app_current_user_id())`  }),
]);

export const misconceptions = pgTable("misconceptions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id"),
	visibility: text().default('platform').notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	label: text().notNull(),
	description: text().notNull(),
	evidenceRules: jsonb("evidence_rules").default([]).notNull(),
	remediation: text(),
	source: text(),
	sourceVersion: text("source_version"),
	verified: boolean().default(false).notNull(),
	verifiedBy: uuid("verified_by"),
	verifiedAt: timestamp("verified_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("misconceptions_kp_idx").using("btree", table.knowledgePointId.asc().nullsLast().op("text_ops"), table.verified.asc().nullsLast().op("text_ops")),
	uniqueIndex("misconceptions_scope_uq").using("btree", sql`knowledge_point_id`, sql`label`, sql`COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)`),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "misconceptions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "misconceptions_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.verifiedBy],
			foreignColumns: [users.id],
			name: "misconceptions_verified_by_fkey"
		}),
	pgPolicy("rls_misconceptions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(((visibility = 'platform'::text) AND verified) OR ((org_id = app_current_org_id()) AND app_is_staff()))` }),
	pgPolicy("rls_misconceptions_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("misconceptions_visibility_check", sql`visibility = ANY (ARRAY['platform'::text, 'org'::text])`),
	check("misconceptions_check", sql`((visibility = 'platform'::text) AND (org_id IS NULL)) OR ((visibility = 'org'::text) AND (org_id IS NOT NULL))`),
]);

export const attempts = pgTable("attempts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	questionId: uuid("question_id").notNull(),
	context: text().default('practice').notNull(),
	assignmentId: uuid("assignment_id"),
	clientAttemptId: text("client_attempt_id"),
	answer: jsonb(),
	isCorrect: boolean("is_correct"),
	score: numeric({ precision: 5, scale:  4 }),
	gradingMethod: text("grading_method"),
	gradedAt: timestamp("graded_at", { withTimezone: true, mode: 'string' }),
	durationMs: integer("duration_ms"),
	hintsUsed: smallint("hints_used").default(0).notNull(),
	clientMeta: jsonb("client_meta").default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("attempts_client_idem_uq").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.userId.asc().nullsLast().op("text_ops"), table.clientAttemptId.asc().nullsLast().op("text_ops")).where(sql`(client_attempt_id IS NOT NULL)`),
	index("attempts_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("attempts_question_idx").using("btree", table.questionId.asc().nullsLast().op("uuid_ops")),
	index("attempts_user_time_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "attempts_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "attempts_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "attempts_question_id_fkey"
		}),
	foreignKey({
			columns: [table.assignmentId],
			foreignColumns: [assignments.id],
			name: "attempts_assignment_fk"
		}).onDelete("set null"),
	// 数据库另有复合外键 attempts_assignment_org_fk (org_id, assignment_id)，
	// ON DELETE SET NULL (assignment_id)；Drizzle 无法表达列级 SET NULL，故此处省略。
	pgPolicy("rls_attempts_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_attempts_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("attempts_context_check", sql`context = ANY (ARRAY['personal'::text, 'diagnostic'::text, 'practice'::text, 'assignment'::text, 'review'::text])`),
	check("attempts_score_check", sql`(score >= (0)::numeric) AND (score <= (1)::numeric)`),
	check("attempts_grading_method_check", sql`grading_method = ANY (ARRAY['deterministic'::text, 'ai'::text, 'human'::text])`),
]);

export const diagnoses = pgTable("diagnoses", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	targetKpId: text("target_kp_id"),
	rootKpId: text("root_kp_id"),
	rankingScore: numeric("ranking_score", { precision: 5, scale:  4 }),
	confidence: numeric({ precision: 3, scale:  2 }),
	evidenceLevel: text("evidence_level").default('none').notNull(),
	calibrationVersion: text("calibration_version"),
	graphVersion: text("graph_version"),
	recommendedProbeKpIds: jsonb("recommended_probe_kp_ids").default([]).notNull(),
	summary: text(),
	evidence: jsonb().default({}).notNull(),
	status: text().default('pending').notNull(),
	modelRunId: uuid("model_run_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("diagnoses_root_kp_idx").using("btree", table.rootKpId.asc().nullsLast().op("text_ops")),
	index("diagnoses_user_time_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "diagnoses_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "diagnoses_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.targetKpId],
			foreignColumns: [knowledgePoints.id],
			name: "diagnoses_target_kp_id_fkey"
		}),
	foreignKey({
			columns: [table.rootKpId],
			foreignColumns: [knowledgePoints.id],
			name: "diagnoses_root_kp_id_fkey"
		}),
	foreignKey({
			columns: [table.modelRunId],
			foreignColumns: [aiRuns.id],
			name: "diagnoses_model_run_fk"
		}).onDelete("set null"),
	pgPolicy("rls_diagnoses_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_diagnoses_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_diagnoses_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("diagnoses_confidence_check", sql`(confidence >= (0)::numeric) AND (confidence <= (1)::numeric)`),
	check("diagnoses_evidence_level_check", sql`evidence_level = ANY (ARRAY['none'::text, 'low'::text, 'medium'::text, 'high'::text])`),
	check("diagnoses_status_check", sql`status = ANY (ARRAY['pending'::text, 'ready'::text, 'review'::text, 'insufficient_evidence'::text, 'no_issue'::text, 'failed'::text])`),
	check("diagnoses_check", sql`(status <> 'ready'::text) OR ((target_kp_id IS NOT NULL) AND (root_kp_id IS NOT NULL))`),
	check("diagnoses_check1", sql`(status <> 'insufficient_evidence'::text) OR (root_kp_id IS NULL)`),
]);

export const diagnosticSessions = pgTable("diagnostic_sessions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	subjectId: text("subject_id").notNull(),
	targetKpIds: jsonb("target_kp_ids").default([]).notNull(),
	graphVersion: text("graph_version"),
	algorithmVersion: text("algorithm_version").default('session-v1').notNull(),
	state: text().default('in_progress').notNull(),
	maxItems: smallint("max_items").default(12).notNull(),
	answeredCount: smallint("answered_count").default(0).notNull(),
	prerequisiteItems: smallint("prerequisite_items").default(0).notNull(),
	prerequisiteDepthReached: smallint("prerequisite_depth_reached").default(0).notNull(),
	terminationReason: text("termination_reason"),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	endedAt: timestamp("ended_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("diagnostic_sessions_user_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops"), table.state.asc().nullsLast().op("text_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("diagnostic_sessions_open_uq").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops"), table.subjectId.asc().nullsLast().op("text_ops")).where(sql`(state = 'in_progress'::text)`),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "diagnostic_sessions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "diagnostic_sessions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "diagnostic_sessions_subject_id_fkey"
		}),
	pgPolicy("rls_diagnostic_sessions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_diagnostic_sessions_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_diagnostic_sessions_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("diagnostic_sessions_state_check", sql`state = ANY (ARRAY['in_progress'::text, 'completed'::text, 'abandoned'::text])`),
	check("diagnostic_sessions_max_items_check", sql`(max_items >= 1) AND (max_items <= 12)`),
	check("diagnostic_sessions_depth_check", sql`(prerequisite_depth_reached >= 0) AND (prerequisite_depth_reached <= 2)`),
	check("diagnostic_sessions_termination_check", sql`(termination_reason IS NULL) OR (termination_reason = ANY (ARRAY['max_items'::text, 'evidence_sufficient'::text, 'no_more_questions'::text, 'student_finished'::text, 'content_unavailable'::text]))`),
	check("diagnostic_sessions_targets_check", sql`(jsonb_typeof(target_kp_ids) = 'array'::text) AND (jsonb_array_length(target_kp_ids) >= 1) AND (jsonb_array_length(target_kp_ids) <= 2)`),
]);

export const diagnosticSessionItems = pgTable("diagnostic_session_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	sessionId: uuid("session_id").notNull(),
	questionId: uuid("question_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	sequence: smallint().notNull(),
	prerequisiteDepth: smallint("prerequisite_depth").default(0).notNull(),
	selectionReason: text("selection_reason").default('target_evidence').notNull(),
	state: text().default('pending').notNull(),
	attemptId: uuid("attempt_id"),
	result: text(),
	answeredAt: timestamp("answered_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("diagnostic_session_items_session_idx").using("btree", table.sessionId.asc().nullsLast().op("uuid_ops"), table.sequence.asc().nullsLast().op("int2_ops")),
	foreignKey({
			columns: [table.sessionId],
			foreignColumns: [diagnosticSessions.id],
			name: "diagnostic_session_items_session_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "diagnostic_session_items_question_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "diagnostic_session_items_knowledge_point_id_fkey"
		}),
	foreignKey({
			columns: [table.attemptId],
			foreignColumns: [attempts.id],
			name: "diagnostic_session_items_attempt_id_fkey"
		}).onDelete("set null"),
	unique("diagnostic_session_items_sequence_uq").on(table.sessionId, table.sequence),
	unique("diagnostic_session_items_question_uq").on(table.sessionId, table.questionId),
	pgPolicy("rls_diagnostic_session_items_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(EXISTS ( SELECT 1
   FROM diagnostic_sessions ds
  WHERE ((ds.id = diagnostic_session_items.session_id) AND (ds.org_id = app_current_org_id()) AND app_can_access_student(ds.user_id))))` }),
	pgPolicy("rls_diagnostic_session_items_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("diagnostic_session_items_state_check", sql`state = ANY (ARRAY['pending'::text, 'answered'::text, 'skipped'::text])`),
	check("diagnostic_session_items_result_check", sql`(result IS NULL) OR (result = ANY (ARRAY['correct'::text, 'incorrect'::text, 'skipped'::text]))`),
	check("diagnostic_session_items_depth_check", sql`(prerequisite_depth >= 0) AND (prerequisite_depth <= 2)`),
	check("diagnostic_session_items_reason_check", sql`selection_reason = ANY (ARRAY['target_evidence'::text, 'hard_prerequisite'::text, 'target_followup'::text])`),
]);

export const assets = pgTable("assets", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	type: text().notNull(),
	storageKey: text("storage_key").notNull(),
	url: text(),
	mimeType: text("mime_type"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	sizeBytes: bigint("size_bytes", { mode: "number" }),
	checksum: text(),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("assets_org_type_idx").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.type.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "assets_org_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("rls_assets_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_asset(id)` }),
	pgPolicy("rls_assets_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("assets_type_check", sql`type = ANY (ARRAY['image'::text, 'audio'::text, 'video'::text, 'pdf'::text, 'html'::text, 'pptx'::text, 'docx'::text, 'zip'::text])`),
]);

export const paperImports = pgTable("paper_imports", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	subjectId: text("subject_id").notNull(),
	grade: smallint().notNull(),
	title: text().notNull(),
	sourceType: text("source_type").default('pdf').notNull(),
	originalAssetId: uuid("original_asset_id"),
	pageCount: integer("page_count").default(0).notNull(),
	targetVisibility: text("target_visibility").default('org').notNull(),
	status: text().default('uploaded').notNull(),
	metadata: jsonb().default({}).notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("paper_imports_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("paper_imports_status_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "paper_imports_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "paper_imports_subject_id_fkey"
		}),
	foreignKey({
			columns: [table.originalAssetId],
			foreignColumns: [assets.id],
			name: "paper_imports_original_asset_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "paper_imports_created_by_fkey"
		}).onDelete("set null"),
	check("paper_imports_grade_check", sql`(grade >= 1) AND (grade <= 14)`),
	check("paper_imports_source_type_check", sql`source_type = ANY (ARRAY['pdf'::text, 'image'::text, 'docx'::text])`),
	check("paper_imports_target_visibility_check", sql`target_visibility = ANY (ARRAY['platform'::text, 'org'::text])`),
	check("paper_imports_status_check", sql`status = ANY (ARRAY['uploaded'::text, 'cropping'::text, 'recognizing'::text, 'reviewing'::text, 'completed'::text, 'archived'::text])`),
]);

export const questionRegions = pgTable("question_regions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	importId: uuid("import_id").notNull(),
	pageStart: integer("page_start").notNull(),
	pageEnd: integer("page_end").notNull(),
	rects: jsonb().default([]).notNull(),
	cropAssetId: uuid("crop_asset_id"),
	answerCropAssetId: uuid("answer_crop_asset_id"),
	sortOrder: integer("sort_order").default(0).notNull(),
	status: text().default('cropped').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("question_regions_import_idx").using("btree", table.importId.asc().nullsLast().op("uuid_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.importId],
			foreignColumns: [paperImports.id],
			name: "question_regions_import_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.cropAssetId],
			foreignColumns: [assets.id],
			name: "question_regions_crop_asset_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.answerCropAssetId],
			foreignColumns: [assets.id],
			name: "question_regions_answer_crop_asset_id_fkey"
		}).onDelete("set null"),
	check("question_regions_page_check", sql`(page_start >= 1) AND (page_end >= page_start)`),
	check("question_regions_status_check", sql`status = ANY (ARRAY['cropped'::text, 'queued'::text, 'recognizing'::text, 'recognized'::text, 'failed'::text])`),
]);

export const questionDrafts = pgTable("question_drafts", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	regionId: uuid("region_id").notNull(),
	orgId: uuid("org_id").notNull(),
	questionId: uuid("question_id"),
	payload: jsonb().default({}).notNull(),
	rawOutput: text("raw_output"),
	model: text(),
	promptVersionId: uuid("prompt_version_id"),
	confidence: numeric({ precision: 3, scale: 2 }),
	status: text().default('pending').notNull(),
	reviewNote: text("review_note"),
	createdBy: uuid("created_by"),
	reviewedBy: uuid("reviewed_by"),
	reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	unique("question_drafts_region_id_key").on(table.regionId),
	index("question_drafts_org_status_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.regionId],
			foreignColumns: [questionRegions.id],
			name: "question_drafts_region_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "question_drafts_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "question_drafts_question_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.promptVersionId],
			foreignColumns: [promptVersions.id],
			name: "question_drafts_prompt_version_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "question_drafts_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "question_drafts_reviewed_by_fkey"
		}).onDelete("set null"),
	check("question_drafts_confidence_check", sql`(confidence IS NULL) OR ((confidence >= 0) AND (confidence <= 1))`),
	check("question_drafts_status_check", sql`status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text, 'published'::text, 'rejected'::text])`),
]);

export const questionAssets = pgTable("question_assets", {
	questionId: uuid("question_id").notNull(),
	assetId: uuid("asset_id").notNull(),
	role: text().notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
}, (table) => [
	index("question_assets_question_idx").using("btree", table.questionId.asc().nullsLast().op("uuid_ops"), table.role.asc().nullsLast().op("text_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "question_assets_question_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.assetId],
			foreignColumns: [assets.id],
			name: "question_assets_asset_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.questionId, table.assetId, table.role], name: "question_assets_pkey" }),
	check("question_assets_role_check", sql`role = ANY (ARRAY['stem_figure'::text, 'option_figure'::text, 'answer_figure'::text, 'solution_figure'::text])`),
]);

export const paperExports = pgTable("paper_exports", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	title: text().notNull(),
	format: text().notNull(),
	options: jsonb().default({}).notNull(),
	status: text().default('queued').notNull(),
	resultAssetId: uuid("result_asset_id"),
	error: text(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("paper_exports_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "paper_exports_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.resultAssetId],
			foreignColumns: [assets.id],
			name: "paper_exports_result_asset_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "paper_exports_created_by_fkey"
		}).onDelete("set null"),
	check("paper_exports_format_check", sql`format = ANY (ARRAY['pdf'::text, 'docx'::text, 'pptx'::text, 'zip'::text])`),
	check("paper_exports_status_check", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text])`),
]);

export const curriculumStandards = pgTable("curriculum_standards", {
	id: text().primaryKey().notNull(),
	subjectId: text("subject_id").notNull(),
	code: text().notNull(),
	title: text(),
	text: text().notNull(),
	stage: text(),
	source: text(),
	sourcePage: text("source_page"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "curriculum_standards_subject_id_fkey"
		}),
	pgPolicy("rls_curriculum_standards_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
]);

export const otpChallenges = pgTable("otp_challenges", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	subjectType: text("subject_type").notNull(),
	subjectHash: text("subject_hash").notNull(),
	purpose: text().notNull(),
	codeHash: text("code_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	attempts: smallint().default(0).notNull(),
	maxAttempts: smallint("max_attempts").default(5).notNull(),
	consumedAt: timestamp("consumed_at", { withTimezone: true, mode: 'string' }),
	requestIpHash: text("request_ip_hash"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("otp_expiry_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(consumed_at IS NULL)`),
	index("otp_subject_purpose_idx").using("btree", table.subjectHash.asc().nullsLast().op("timestamptz_ops"), table.purpose.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	check("otp_challenges_subject_type_check", sql`subject_type = ANY (ARRAY['phone'::text, 'email'::text])`),
	check("otp_challenges_purpose_check", sql`purpose = ANY (ARRAY['login'::text, 'reset'::text, 'guardian_verify'::text, 'email_change'::text, 'account_delete'::text])`),
]);

export const memberships = pgTable("memberships", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	role: text().notNull(),
	status: text().default('active').notNull(),
	externalId: text("external_id"),
	title: text(),
	joinedAt: timestamp("joined_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("memberships_org_role_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.role.asc().nullsLast().op("uuid_ops")),
	index("memberships_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "memberships_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "memberships_user_id_fkey"
		}).onDelete("cascade"),
	unique("memberships_org_id_user_id_role_key").on(table.orgId, table.userId, table.role),
	pgPolicy("rls_memberships_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR app_is_org_admin())` }),
	pgPolicy("rls_memberships_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("memberships_role_check", sql`role = ANY (ARRAY['owner'::text, 'admin'::text, 'teacher'::text, 'student'::text, 'parent'::text, 'content_editor'::text, 'support'::text])`),
	check("memberships_status_check", sql`status = ANY (ARRAY['invited'::text, 'active'::text, 'disabled'::text])`),
]);

export const contentItems = pgTable("content_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	ownerOrgId: uuid("owner_org_id").notNull(),
	type: text().notNull(),
	title: text().notNull(),
	description: text(),
	subjectId: text("subject_id"),
	visibility: text().default('private').notNull(),
	status: text().default('draft').notNull(),
	source: text().default('generated').notNull(),
	license: text(),
	licenseStatus: text("license_status").default('unknown').notNull(),
	version: integer().default(1).notNull(),
	publishedVersionId: uuid("published_version_id"),
	coverUrl: text("cover_url"),
	payload: jsonb().default({}).notNull(),
	createdBy: uuid("created_by").notNull(),
	reviewedBy: uuid("reviewed_by"),
	publishedAt: timestamp("published_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("content_owner_visibility_idx").using("btree", table.ownerOrgId.asc().nullsLast().op("text_ops"), table.visibility.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	index("content_published_version_idx").using("btree", table.publishedVersionId.asc().nullsLast().op("uuid_ops")),
	index("content_type_idx").using("btree", table.type.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.ownerOrgId],
			foreignColumns: [orgs.id],
			name: "content_items_owner_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "content_items_subject_id_fkey"
		}),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "content_items_created_by_fkey"
		}),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "content_items_reviewed_by_fkey"
		}),
	// 数据库仍有 content_items_published_version_fk；此处省略以避免
	// content_items <-> content_versions 的循环类型推导，查询不受影响。
	unique("content_items_id_owner_uq").on(table.id, table.ownerOrgId),
	pgPolicy("rls_content_items_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_content(id)` }),
	pgPolicy("rls_content_items_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_content_items_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	pgPolicy("rls_content_items_delete", { as: "permissive", for: "delete", to: ["app_runtime"] }),
	check("content_items_type_check", sql`type = ANY (ARRAY['micro_lesson'::text, 'interactive_lesson'::text, 'question_set'::text, 'audio'::text, 'worksheet'::text, 'report_template'::text])`),
	check("content_items_visibility_check", sql`visibility = ANY (ARRAY['private'::text, 'org'::text, 'public'::text])`),
	check("content_items_status_check", sql`status = ANY (ARRAY['draft'::text, 'review'::text, 'published'::text, 'archived'::text])`),
	check("content_items_source_check", sql`source = ANY (ARRAY['generated'::text, 'curated'::text, 'imported'::text, 'teacher'::text, 'ai'::text, 'upstream'::text, 'openmaic'::text])`),
]);

export const contentVersions = pgTable("content_versions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	contentItemId: uuid("content_item_id").notNull(),
	version: integer().notNull(),
	snapshot: jsonb().notNull(),
	contentHash: text("content_hash").notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("content_versions_item_idx").using("btree", table.contentItemId.asc().nullsLast().op("int4_ops"), table.version.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "content_versions_content_item_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "content_versions_created_by_fkey"
		}),
	unique("content_versions_item_id_uq").on(table.id, table.contentItemId),
	unique("content_versions_content_item_id_version_key").on(table.contentItemId, table.version),
	pgPolicy("rls_content_versions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_content(content_item_id)` }),
	pgPolicy("rls_content_versions_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
]);

export const contentVersionTransitions = pgTable("content_version_transitions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	contentItemId: uuid("content_item_id").notNull(),
	fromVersionId: uuid("from_version_id"),
	toVersionId: uuid("to_version_id").notNull(),
	taskId: uuid("task_id"),
	studentUserId: uuid("student_user_id"),
	mode: text().notNull(),
	reason: text(),
	actorId: uuid("actor_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("content_version_transitions_item_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.contentItemId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "content_version_transitions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "content_version_transitions_content_item_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.fromVersionId],
			foreignColumns: [contentVersions.id],
			name: "content_version_transitions_from_version_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.toVersionId],
			foreignColumns: [contentVersions.id],
			name: "content_version_transitions_to_version_id_fkey"
		}),
	foreignKey({
			columns: [table.taskId],
			foreignColumns: [learningPathItems.id],
			name: "content_version_transitions_task_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.studentUserId],
			foreignColumns: [users.id],
			name: "content_version_transitions_student_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.actorId],
			foreignColumns: [users.id],
			name: "content_version_transitions_actor_id_fkey"
		}),
	pgPolicy("rls_content_version_transitions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (app_is_staff() OR (student_user_id = app_current_user_id()) OR app_can_access_student(student_user_id)))` }),
	pgPolicy("rls_content_version_transitions_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("content_version_transitions_mode_check", sql`mode = ANY (ARRAY['publish'::text, 'continue'::text, 'force'::text])`),
]);

export const classes = pgTable("classes", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	name: text().notNull(),
	grade: smallint().notNull(),
	subjectId: text("subject_id"),
	academicYear: text("academic_year"),
	joinCode: text("join_code"),
	status: text().default('active').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("classes_org_status_idx").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "classes_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "classes_subject_id_fkey"
		}),
	unique("classes_join_code_key").on(table.joinCode),
	unique("classes_org_id_id_uq").on(table.orgId, table.id),
	pgPolicy("rls_classes_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (app_is_org_admin() OR app_is_class_member(id)))` }),
	pgPolicy("rls_classes_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("classes_grade_check", sql`(grade >= 1) AND (grade <= 12)`),
	check("classes_status_check", sql`status = ANY (ARRAY['active'::text, 'archived'::text])`),
]);

export const assignments = pgTable("assignments", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	classId: uuid("class_id").notNull(),
	title: text().notNull(),
	description: text(),
	type: text().default('practice').notNull(),
	contentItemId: uuid("content_item_id"),
	contentVersionId: uuid("content_version_id"),
	dueAt: timestamp("due_at", { withTimezone: true, mode: 'string' }),
	status: text().default('draft').notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("assignments_class_status_idx").using("btree", table.classId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	index("assignments_due_idx").using("btree", table.dueAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "assignments_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.classId],
			foreignColumns: [classes.id],
			name: "assignments_class_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId, table.classId],
			foreignColumns: [classes.orgId, classes.id],
			name: "assignments_class_org_fk"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "assignments_content_item_id_fkey"
		}),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "assignments_created_by_fkey"
		}),
	foreignKey({
			columns: [table.contentItemId, table.contentVersionId],
			foreignColumns: [contentVersions.id, contentVersions.contentItemId],
			name: "assignments_content_version_fk"
		}),
	pgPolicy("rls_assignments_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_access_assignment(id)` }),
	pgPolicy("rls_assignments_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("assignments_type_check", sql`type = ANY (ARRAY['practice'::text, 'diagnostic'::text, 'lesson'::text, 'exam'::text])`),
	check("assignments_status_check", sql`status = ANY (ARRAY['draft'::text, 'published'::text, 'closed'::text])`),
	check("assignments_content_version_chk", sql`(content_version_id IS NULL) OR (content_item_id IS NOT NULL)`),
	unique("assignments_org_id_id_uq").on(table.orgId, table.id),
]);

export const submissions = pgTable("submissions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	assignmentId: uuid("assignment_id").notNull(),
	studentId: uuid("student_id").notNull(),
	status: text().default('not_started').notNull(),
	score: numeric({ precision: 5, scale:  2 }),
	scoreMax: numeric("score_max", { precision: 5, scale:  2 }).default('100').notNull(),
	submittedAt: timestamp("submitted_at", { withTimezone: true, mode: 'string' }),
	gradedBy: uuid("graded_by"),
	gradedAt: timestamp("graded_at", { withTimezone: true, mode: 'string' }),
	feedback: text(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("submissions_student_status_idx").using("btree", table.studentId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "submissions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.assignmentId],
			foreignColumns: [assignments.id],
			name: "submissions_assignment_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.orgId, table.assignmentId],
			foreignColumns: [assignments.orgId, assignments.id],
			name: "submissions_assignment_org_fk"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.studentId],
			foreignColumns: [users.id],
			name: "submissions_student_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.gradedBy],
			foreignColumns: [users.id],
			name: "submissions_graded_by_fkey"
		}),
	unique("submissions_assignment_id_student_id_key").on(table.assignmentId, table.studentId),
	pgPolicy("rls_submissions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_access_submission(id)` }),
	pgPolicy("rls_submissions_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_submissions_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("submissions_score_max_check", sql`score_max > (0)::numeric`),
	check("submissions_status_check", sql`status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'submitted'::text, 'graded'::text, 'returned'::text])`),
	check("submissions_check", sql`(score IS NULL) OR ((score >= (0)::numeric) AND (score <= score_max))`),
]);

export const plans = pgTable("plans", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	scope: text().notNull(),
	priceCents: integer("price_cents").default(0).notNull(),
	currency: text().default('CNY').notNull(),
	billingPeriod: text("billing_period").notNull(),
	features: jsonb().default({}).notNull(),
	active: boolean().default(true).notNull(),
}, (table) => [
	pgPolicy("rls_plans_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("plans_scope_check", sql`scope = ANY (ARRAY['user'::text, 'org'::text])`),
	check("plans_billing_period_check", sql`billing_period = ANY (ARRAY['month'::text, 'year'::text, 'once'::text])`),
]);

export const orders = pgTable("orders", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id"),
	userId: uuid("user_id"),
	planId: text("plan_id").notNull(),
	amountCents: integer("amount_cents").notNull(),
	currency: text().default('CNY').notNull(),
	status: text().default('pending').notNull(),
	provider: text().default('wechat').notNull(),
	providerRef: text("provider_ref"),
	paidAt: timestamp("paid_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("orders_org_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	uniqueIndex("orders_provider_ref_uq").using("btree", table.provider.asc().nullsLast().op("text_ops"), table.providerRef.asc().nullsLast().op("text_ops")).where(sql`(provider_ref IS NOT NULL)`),
	index("orders_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "orders_org_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "orders_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.planId],
			foreignColumns: [plans.id],
			name: "orders_plan_id_fkey"
		}),
	pgPolicy("rls_orders_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_orders_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_orders_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("orders_status_check", sql`status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text, 'refunded'::text, 'canceled'::text])`),
	check("orders_provider_check", sql`provider = ANY (ARRAY['wechat'::text, 'alipay'::text, 'stripe'::text, 'manual'::text])`),
	check("orders_check", sql`(org_id IS NOT NULL) <> (user_id IS NOT NULL)`),
]);

export const subscriptions = pgTable("subscriptions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id"),
	userId: uuid("user_id"),
	planId: text("plan_id").notNull(),
	status: text().notNull(),
	currentPeriodStart: timestamp("current_period_start", { withTimezone: true, mode: 'string' }).notNull(),
	currentPeriodEnd: timestamp("current_period_end", { withTimezone: true, mode: 'string' }).notNull(),
	provider: text().default('manual').notNull(),
	providerRef: text("provider_ref"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("subscriptions_active_org_uq").using("btree", table.orgId.asc().nullsLast().op("uuid_ops")).where(sql`((org_id IS NOT NULL) AND (status = ANY (ARRAY['trialing'::text, 'active'::text])))`),
	uniqueIndex("subscriptions_active_user_uq").using("btree", table.userId.asc().nullsLast().op("uuid_ops")).where(sql`((user_id IS NOT NULL) AND (status = ANY (ARRAY['trialing'::text, 'active'::text])))`),
	index("subscriptions_org_idx").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	index("subscriptions_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "subscriptions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "subscriptions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.planId],
			foreignColumns: [plans.id],
			name: "subscriptions_plan_id_fkey"
		}),
	pgPolicy("rls_subscriptions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_subscriptions_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("subscriptions_check", sql`(org_id IS NOT NULL) <> (user_id IS NOT NULL)`),
	check("subscriptions_status_check", sql`status = ANY (ARRAY['trialing'::text, 'active'::text, 'past_due'::text, 'canceled'::text])`),
	check("subscriptions_provider_check", sql`provider = ANY (ARRAY['wechat'::text, 'alipay'::text, 'stripe'::text, 'manual'::text])`),
]);

export const entitlements = pgTable("entitlements", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id"),
	userId: uuid("user_id"),
	beneficiaryId: uuid("beneficiary_id").generatedAlwaysAs(sql`COALESCE(org_id, user_id)`),
	feature: text().notNull(),
	quota: integer(),
	used: integer().default(0).notNull(),
	quotaPeriod: text("quota_period").default('month').notNull(),
	periodStart: timestamp("period_start", { withTimezone: true, mode: 'string' }).notNull(),
	periodEnd: timestamp("period_end", { withTimezone: true, mode: 'string' }).notNull(),
	source: text().default('plan').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("entitlements_beneficiary_period_uq").using("btree", table.beneficiaryId.asc().nullsLast().op("timestamptz_ops"), table.feature.asc().nullsLast().op("text_ops"), table.periodStart.asc().nullsLast().op("text_ops"), table.periodEnd.asc().nullsLast().op("timestamptz_ops"), table.source.asc().nullsLast().op("uuid_ops")),
	index("entitlements_org_feature_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.feature.asc().nullsLast().op("text_ops")),
	index("entitlements_user_feature_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.feature.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "entitlements_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "entitlements_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("rls_entitlements_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_entitlements_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("entitlements_quota_period_check", sql`quota_period = ANY (ARRAY['day'::text, 'week'::text, 'month'::text])`),
	check("entitlements_source_check", sql`source = ANY (ARRAY['plan'::text, 'addon'::text, 'trial'::text, 'manual'::text])`),
	check("entitlements_check", sql`(org_id IS NOT NULL) <> (user_id IS NOT NULL)`),
]);

export const usageLedger = pgTable("usage_ledger", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id"),
	feature: text().notNull(),
	model: text(),
	promptTokens: integer("prompt_tokens").default(0).notNull(),
	completionTokens: integer("completion_tokens").default(0).notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	costMicros: bigint("cost_micros", { mode: "number" }).default(0).notNull(),
	status: text().notNull(),
	idempotencyKey: text("idempotency_key"),
	refType: text("ref_type"),
	refId: text("ref_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	settledAt: timestamp("settled_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	uniqueIndex("usage_idempotency_uq").using("btree", sql`org_id`, sql`COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid)`, sql`feature`, sql`idempotency_key`).where(sql`(idempotency_key IS NOT NULL)`),
	index("usage_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "usage_ledger_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "usage_ledger_user_id_fkey"
		}),
	pgPolicy("rls_usage_ledger_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_usage_ledger_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("usage_ledger_status_check", sql`status = ANY (ARRAY['reserved'::text, 'settled'::text, 'released'::text])`),
]);

export const aiRuns = pgTable("ai_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id"),
	task: text().notNull(),
	model: text().notNull(),
	modelRevision: text("model_revision"),
	provider: text().notNull(),
	promptVersionId: uuid("prompt_version_id"),
	promptHash: text("prompt_hash"),
	parameters: jsonb().default({}).notNull(),
	providerResponseId: text("provider_response_id"),
	retryCount: integer("retry_count").default(0).notNull(),
	fallbackChain: jsonb("fallback_chain").default([]).notNull(),
	cacheHit: boolean("cache_hit").default(false).notNull(),
	input: jsonb(),
	output: jsonb(),
	status: text().notNull(),
	latencyMs: integer("latency_ms"),
	promptTokens: integer("prompt_tokens").default(0).notNull(),
	completionTokens: integer("completion_tokens").default(0).notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	costMicros: bigint("cost_micros", { mode: "number" }).default(0).notNull(),
	error: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_runs_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("ai_runs_task_time_idx").using("btree", table.task.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "ai_runs_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "ai_runs_user_id_fkey"
		}),
	foreignKey({
			columns: [table.promptVersionId],
			foreignColumns: [promptVersions.id],
			name: "ai_runs_prompt_version_fk"
		}).onDelete("set null"),
	pgPolicy("rls_ai_runs_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_ai_runs_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("ai_runs_status_check", sql`status = ANY (ARRAY['success'::text, 'error'::text, 'timeout'::text, 'blocked'::text])`),
]);

export const notifications = pgTable("notifications", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	type: text().notNull(),
	title: text().notNull(),
	body: text(),
	link: text(),
	dedupeKey: text("dedupe_key"),
	readAt: timestamp("read_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("notifications_user_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.userId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("notifications_unread_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops")).where(sql`(read_at IS NULL)`),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "notifications_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "notifications_user_id_fkey"
		}).onDelete("cascade"),
	unique("notifications_dedupe_uq").on(table.orgId, table.userId, table.dedupeKey),
	pgPolicy("rls_notifications_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))` }),
	pgPolicy("rls_notifications_insert", { as: "permissive", for: "insert", to: ["app_runtime"], withCheck: sql`((org_id = app_current_org_id()) AND ((user_id = app_current_user_id()) OR app_is_staff()))` }),
	pgPolicy("rls_notifications_update", { as: "permissive", for: "update", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))`, withCheck: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))` }),
]);

export const eventLog = pgTable("event_log", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	orgId: uuid("org_id"),
	userId: uuid("user_id"),
	event: text().notNull(),
	properties: jsonb().default({}).notNull(),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("event_log_event_idx").using("btree", table.event.asc().nullsLast().op("text_ops"), table.occurredAt.desc().nullsFirst().op("timestamptz_ops")),
	index("event_log_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.occurredAt.desc().nullsFirst().op("uuid_ops")),
	index("event_log_user_time_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.occurredAt.desc().nullsFirst().op("timestamptz_ops")),
	pgPolicy("rls_event_log_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR ((org_id = app_current_org_id()) AND app_is_org_admin()))` }),
	pgPolicy("rls_event_log_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
]);

export const auditLog = pgTable("audit_log", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	orgId: uuid("org_id"),
	actorId: uuid("actor_id"),
	action: text().notNull(),
	targetType: text("target_type"),
	targetId: text("target_id"),
	before: jsonb(),
	after: jsonb(),
	ip: inet(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("audit_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	pgPolicy("rls_audit_log_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_is_org_admin())` }),
]);

export const jobs = pgTable("jobs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	type: text().notNull(),
	idempotencyKey: text("idempotency_key"),
	status: text().default('queued').notNull(),
	payload: jsonb().default({}).notNull(),
	result: jsonb(),
	error: text(),
	attempts: smallint().default(0).notNull(),
	maxAttempts: smallint("max_attempts").default(3).notNull(),
	runAt: timestamp("run_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("jobs_idempotency_uq").using("btree", table.orgId.asc().nullsLast().op("text_ops"), table.type.asc().nullsLast().op("uuid_ops"), table.idempotencyKey.asc().nullsLast().op("uuid_ops")).where(sql`(idempotency_key IS NOT NULL)`),
	index("jobs_status_run_idx").using("btree", table.status.asc().nullsLast().op("timestamptz_ops"), table.runAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "jobs_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "jobs_created_by_fkey"
		}),
	pgPolicy("rls_jobs_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_is_staff())` }),
	pgPolicy("rls_jobs_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("jobs_status_check", sql`status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'canceled'::text])`),
]);

export const lessonProgress = pgTable("lesson_progress", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	lessonId: uuid("lesson_id").notNull(),
	contentVersionId: uuid("content_version_id").notNull(),
	progress: numeric({ precision: 5, scale:  2 }).default('0').notNull(),
	lastPosition: integer("last_position"),
	completedAt: timestamp("completed_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("lesson_progress_user_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.updatedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "lesson_progress_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "lesson_progress_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.lessonId],
			foreignColumns: [lessons.id],
			name: "lesson_progress_lesson_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentVersionId],
			foreignColumns: [contentVersions.id],
			name: "lesson_progress_content_version_id_fkey"
		}),
	unique("lesson_progress_org_id_user_id_lesson_id_content_version_id_key").on(table.orgId, table.userId, table.lessonId, table.contentVersionId),
	pgPolicy("rls_lesson_progress_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND ((user_id = app_current_user_id()) OR app_can_access_student(user_id)))` }),
	pgPolicy("rls_lesson_progress_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("lesson_progress_progress_check", sql`(progress >= (0)::numeric) AND (progress <= (100)::numeric)`),
]);

export const externalRefs = pgTable("external_refs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	contentItemId: uuid("content_item_id").notNull(),
	provider: text().notNull(),
	providerInstance: text("provider_instance").default('default').notNull(),
	externalId: text("external_id").notNull(),
	url: text(),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("external_refs_content_idx").using("btree", table.contentItemId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.contentItemId],
			foreignColumns: [contentItems.id],
			name: "external_refs_content_item_id_fkey"
		}).onDelete("cascade"),
	unique("external_refs_provider_provider_instance_external_id_key").on(table.provider, table.providerInstance, table.externalId),
	pgPolicy("rls_external_refs_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_content(content_item_id)` }),
	pgPolicy("rls_external_refs_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
]);

export const openmaicOwnerBindings = pgTable("openmaic_owner_bindings", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	upstreamBaseUrl: text("upstream_base_url").notNull(),
	upstreamVersion: text("upstream_version").notNull(),
	ownerKey: text("owner_key").notNull(),
	authMode: text("auth_mode").notNull(),
	secretRef: text("secret_ref"),
	status: text().default('active').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "openmaic_owner_bindings_org_id_fkey"
		}).onDelete("cascade"),
	unique("openmaic_owner_bindings_org_id_upstream_base_url_key").on(table.orgId, table.upstreamBaseUrl),
	pgPolicy("rls_openmaic_bindings_all", { as: "permissive", for: "all", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_is_org_admin())`, withCheck: sql`((org_id = app_current_org_id()) AND app_is_org_admin())`  }),
	check("openmaic_owner_bindings_auth_mode_check", sql`auth_mode = ANY (ARRAY['host_credential'::text, 'fixed_owner'::text, 'cookie_isolated'::text])`),
	check("openmaic_owner_bindings_status_check", sql`status = ANY (ARRAY['active'::text, 'disabled'::text])`),
]);

export const idempotencyKeys = pgTable("idempotency_keys", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	scope: text().notNull(),
	key: text().notNull(),
	requestHash: text("request_hash").notNull(),
	response: jsonb(),
	status: text().default('in_progress').notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "idempotency_keys_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "idempotency_keys_user_id_fkey"
		}).onDelete("cascade"),
	unique("idempotency_keys_org_id_user_id_scope_key_key").on(table.orgId, table.userId, table.scope, table.key),
	pgPolicy("rls_idempotency_keys_all", { as: "permissive", for: "all", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))`, withCheck: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))`  }),
	check("idempotency_keys_status_check", sql`status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'failed'::text])`),
]);

export const aiFeedback = pgTable("ai_feedback", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	aiRunId: uuid("ai_run_id").notNull(),
	userId: uuid("user_id"),
	rating: smallint().notNull(),
	comment: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_feedback_run_idx").using("btree", table.aiRunId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.aiRunId],
			foreignColumns: [aiRuns.id],
			name: "ai_feedback_ai_run_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "ai_feedback_user_id_fkey"
		}).onDelete("set null"),
	pgPolicy("rls_ai_feedback_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((user_id = app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM ai_runs r
  WHERE ((r.id = ai_feedback.ai_run_id) AND (r.org_id = app_current_org_id()) AND app_is_org_admin()))))` }),
	pgPolicy("rls_ai_feedback_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("ai_feedback_rating_check", sql`(rating >= '-1'::integer) AND (rating <= 1)`),
]);

export const featureFlags = pgTable("feature_flags", {
	key: text().primaryKey().notNull(),
	description: text(),
	enabled: boolean().default(false).notNull(),
	rules: jsonb().default({}).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	pgPolicy("rls_feature_flags_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
]);

export const evalDatasets = pgTable("eval_datasets", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	name: text().notNull(),
	version: text().notNull(),
	kind: text().notNull(),
	sourceManifest: jsonb("source_manifest").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	unique("eval_datasets_name_version_key").on(table.name, table.version),
	check("eval_datasets_kind_check", sql`kind = ANY (ARRAY['student_case'::text, 'kp_mapping'::text, 'content'::text])`),
]);

export const evalItems = pgTable("eval_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	datasetId: uuid("dataset_id").notNull(),
	casePayload: jsonb("case_payload").notNull(),
	groundTruth: jsonb("ground_truth").notNull(),
	rubricVersion: text("rubric_version").notNull(),
	reviewerIds: jsonb("reviewer_ids").default([]).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.datasetId],
			foreignColumns: [evalDatasets.id],
			name: "eval_items_dataset_id_fkey"
		}).onDelete("cascade"),
]);

export const evalRuns = pgTable("eval_runs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	datasetId: uuid("dataset_id").notNull(),
	algorithmVersion: text("algorithm_version"),
	graphVersion: text("graph_version"),
	promptVersionId: uuid("prompt_version_id"),
	modelRevision: text("model_revision"),
	metrics: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.datasetId],
			foreignColumns: [evalDatasets.id],
			name: "eval_runs_dataset_id_fkey"
		}),
	foreignKey({
			columns: [table.promptVersionId],
			foreignColumns: [promptVersions.id],
			name: "eval_runs_prompt_version_id_fkey"
		}),
]);

export const evalResults = pgTable("eval_results", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	runId: uuid("run_id").notNull(),
	itemId: uuid("item_id").notNull(),
	predicted: jsonb().notNull(),
	passed: boolean(),
	errorAnalysis: jsonb("error_analysis").default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.runId],
			foreignColumns: [evalRuns.id],
			name: "eval_results_run_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.itemId],
			foreignColumns: [evalItems.id],
			name: "eval_results_item_id_fkey"
		}),
	unique("eval_results_run_id_item_id_key").on(table.runId, table.itemId),
]);

export const paymentEvents = pgTable("payment_events", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id"),
	userId: uuid("user_id"),
	orderId: uuid("order_id"),
	provider: text().notNull(),
	providerEventId: text("provider_event_id").notNull(),
	eventType: text("event_type").notNull(),
	payload: jsonb().notNull(),
	processedAt: timestamp("processed_at", { withTimezone: true, mode: 'string' }),
	status: text().default('received').notNull(),
	error: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "payment_events_org_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "payment_events_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.orderId],
			foreignColumns: [orders.id],
			name: "payment_events_order_id_fkey"
		}).onDelete("set null"),
	unique("payment_events_provider_provider_event_id_key").on(table.provider, table.providerEventId),
	check("payment_events_status_check", sql`status = ANY (ARRAY['received'::text, 'processed'::text, 'failed'::text, 'ignored'::text])`),
]);

export const attemptAnnotations = pgTable("attempt_annotations", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	attemptId: uuid("attempt_id").notNull(),
	clientAnnotationId: text("client_annotation_id"),
	body: text().notNull(),
	visibility: text().default('private').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("attempt_annotations_attempt_idx").using("btree", table.attemptId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("attempt_annotations_client_idem_uq").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("text_ops"), table.clientAnnotationId.asc().nullsLast().op("text_ops")).where(sql`(client_annotation_id IS NOT NULL)`),
	index("attempt_annotations_user_time_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "attempt_annotations_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "attempt_annotations_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.attemptId],
			foreignColumns: [attempts.id],
			name: "attempt_annotations_attempt_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("rls_attempt_annotations_insert", { as: "permissive", for: "insert", to: ["app_runtime"], withCheck: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()) AND app_can_annotate_attempt(attempt_id))`  }),
	pgPolicy("rls_attempt_annotations_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	pgPolicy("rls_attempt_annotations_select", { as: "permissive", for: "select", to: ["app_runtime"] }),
	check("attempt_annotations_body_check", sql`(char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 2000)`),
	check("attempt_annotations_visibility_check", sql`visibility = ANY (ARRAY['private'::text, 'guardian'::text, 'teacher'::text])`),
]);

export const interactiveEvents = pgTable("interactive_events", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	sessionId: uuid("session_id").notNull(),
	lessonId: uuid("lesson_id").notNull(),
	contentVersionId: uuid("content_version_id").notNull(),
	interactionId: text("interaction_id").notNull(),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("interactive_events_org_time_idx").using("btree", table.orgId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("interactive_events_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "interactive_events_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "interactive_events_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sessionId],
			foreignColumns: [learningSessions.id],
			name: "interactive_events_session_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.lessonId],
			foreignColumns: [lessons.id],
			name: "interactive_events_lesson_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentVersionId],
			foreignColumns: [contentVersions.id],
			name: "interactive_events_content_version_id_fkey"
		}).onDelete("cascade"),
	unique("interactive_events_session_id_interaction_id_key").on(table.sessionId, table.interactionId),
	pgPolicy("rls_interactive_events_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))` }),
	pgPolicy("rls_interactive_events_insert", { as: "permissive", for: "insert", to: ["app_runtime"], withCheck: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))` }),
	check("interactive_events_interaction_id_check", sql`length(interaction_id) >= 1 AND length(interaction_id) <= 100`),
]);

export const learningSessions = pgTable("learning_sessions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	lessonId: uuid("lesson_id").notNull(),
	contentVersionId: uuid("content_version_id").notNull(),
	clientTokenHash: text("client_token_hash").notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).notNull(),
	endedAt: timestamp("ended_at", { withTimezone: true, mode: 'string' }),
	activeSeconds: integer("active_seconds").default(0).notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	lastSeq: bigint("last_seq", { mode: "number" }).default(0).notNull(),
	status: text().default('active').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	pausedAt: timestamp("paused_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("learning_sessions_user_time_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "learning_sessions_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "learning_sessions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.lessonId],
			foreignColumns: [lessons.id],
			name: "learning_sessions_lesson_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contentVersionId],
			foreignColumns: [contentVersions.id],
			name: "learning_sessions_content_version_id_fkey"
		}),
	pgPolicy("rls_learning_sessions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND (user_id = app_current_user_id()))` }),
	pgPolicy("rls_learning_sessions_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("learning_sessions_active_seconds_check", sql`active_seconds >= 0`),
	check("learning_sessions_status_check", sql`status = ANY (ARRAY['active'::text, 'completed'::text, 'expired'::text])`),
]);

export const contentKnowledgePoints = pgTable("content_knowledge_points", {
	contentId: uuid("content_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	isPrimary: boolean("is_primary").default(false).notNull(),
}, (table) => [
	index("content_kp_kp_idx").using("btree", table.knowledgePointId.asc().nullsLast().op("text_ops")),
	uniqueIndex("content_kp_primary_uq").using("btree", table.contentId.asc().nullsLast().op("uuid_ops")).where(sql`is_primary`),
	foreignKey({
			columns: [table.contentId],
			foreignColumns: [contentItems.id],
			name: "content_knowledge_points_content_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "content_knowledge_points_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.contentId, table.knowledgePointId], name: "content_knowledge_points_pkey"}),
	pgPolicy("rls_content_kp_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_content(content_id)` }),
	pgPolicy("rls_content_kp_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
]);

export const kpStandards = pgTable("kp_standards", {
	knowledgePointId: text("knowledge_point_id").notNull(),
	standardId: text("standard_id").notNull(),
	confidence: numeric({ precision: 3, scale:  2 }).default('1.0').notNull(),
	note: text(),
}, (table) => [
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "kp_standards_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.standardId],
			foreignColumns: [curriculumStandards.id],
			name: "kp_standards_standard_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.knowledgePointId, table.standardId], name: "kp_standards_pkey"}),
	pgPolicy("rls_kp_standards_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("kp_standards_confidence_check", sql`(confidence >= (0)::numeric) AND (confidence <= (1)::numeric)`),
]);

export const questionKnowledgePoints = pgTable("question_knowledge_points", {
	questionId: uuid("question_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	weight: numeric({ precision: 3, scale:  2 }).default('1.0').notNull(),
	isPrimary: boolean("is_primary").default(false).notNull(),
}, (table) => [
	index("qkp_kp_idx").using("btree", table.knowledgePointId.asc().nullsLast().op("text_ops")),
	uniqueIndex("question_kp_primary_uq").using("btree", table.questionId.asc().nullsLast().op("uuid_ops")).where(sql`is_primary`),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "question_knowledge_points_question_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "question_knowledge_points_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.questionId, table.knowledgePointId], name: "question_knowledge_points_pkey"}),
	pgPolicy("rls_question_kp_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_read_question(question_id)` }),
	pgPolicy("rls_question_kp_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("question_knowledge_points_weight_check", sql`(weight > (0)::numeric) AND (weight <= (1)::numeric)`),
]);

export const diagnosisAttempts = pgTable("diagnosis_attempts", {
	diagnosisId: uuid("diagnosis_id").notNull(),
	attemptId: uuid("attempt_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	evidenceRole: text("evidence_role").default('historical').notNull(),
}, (table) => [
	foreignKey({
			columns: [table.diagnosisId],
			foreignColumns: [diagnoses.id],
			name: "diagnosis_attempts_diagnosis_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.attemptId],
			foreignColumns: [attempts.id],
			name: "diagnosis_attempts_attempt_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "diagnosis_attempts_knowledge_point_id_fkey"
		}),
	primaryKey({ columns: [table.diagnosisId, table.attemptId, table.knowledgePointId], name: "diagnosis_attempts_pkey"}),
	pgPolicy("rls_diagnosis_attempts_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(EXISTS ( SELECT 1
   FROM diagnoses d
  WHERE ((d.id = diagnosis_attempts.diagnosis_id) AND (d.org_id = app_current_org_id()) AND app_can_access_student(d.user_id))))` }),
	pgPolicy("rls_diagnosis_attempts_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	check("diagnosis_attempts_evidence_role_check", sql`evidence_role = ANY (ARRAY['current'::text, 'historical'::text, 'probe'::text, 'contradiction'::text])`),
]);

export const classMembers = pgTable("class_members", {
	classId: uuid("class_id").notNull(),
	userId: uuid("user_id").notNull(),
	role: text().default('student').notNull(),
	joinedAt: timestamp("joined_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("class_members_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.classId],
			foreignColumns: [classes.id],
			name: "class_members_class_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "class_members_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.classId, table.userId], name: "class_members_pkey"}),
	pgPolicy("rls_class_members_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(EXISTS ( SELECT 1
   FROM classes c
  WHERE ((c.id = class_members.class_id) AND (c.org_id = app_current_org_id()) AND (app_is_org_admin() OR app_is_class_teacher(class_members.class_id) OR (class_members.user_id = app_current_user_id())))))` }),
	pgPolicy("rls_class_members_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("class_members_role_check", sql`role = ANY (ARRAY['student'::text, 'teacher'::text, 'assistant'::text])`),
]);

export const assignmentQuestions = pgTable("assignment_questions", {
	assignmentId: uuid("assignment_id").notNull(),
	questionId: uuid("question_id").notNull(),
	orderIndex: smallint("order_index").notNull(),
	points: numeric({ precision: 5, scale:  2 }).default('1').notNull(),
}, (table) => [
	foreignKey({
			columns: [table.assignmentId],
			foreignColumns: [assignments.id],
			name: "assignment_questions_assignment_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [questions.id],
			name: "assignment_questions_question_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.assignmentId, table.questionId], name: "assignment_questions_pkey"}),
	unique("assignment_questions_assignment_id_order_index_key").on(table.assignmentId, table.orderIndex),
	pgPolicy("rls_assignment_questions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`app_can_access_assignment(assignment_id)` }),
	pgPolicy("rls_assignment_questions_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
]);

export const masterySnapshots = pgTable("mastery_snapshots", {
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	snapshotDate: date("snapshot_date").notNull(),
	score: numeric({ precision: 5, scale:  4 }),
	evidenceState: text("evidence_state").notNull(),
	attempts: integer().notNull(),
	correct: integer().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.orgId, table.userId, table.knowledgePointId],
			foreignColumns: [mastery.orgId, mastery.userId, mastery.knowledgePointId],
			name: "mastery_snapshots_org_id_user_id_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.orgId, table.userId, table.knowledgePointId, table.snapshotDate], name: "mastery_snapshots_pkey"}),
	pgPolicy("rls_mastery_snapshots_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`(EXISTS ( SELECT 1
   FROM mastery m
  WHERE ((m.org_id = mastery_snapshots.org_id) AND (m.user_id = mastery_snapshots.user_id) AND (m.knowledge_point_id = mastery_snapshots.knowledge_point_id) AND app_can_access_student(m.user_id))))` }),
	pgPolicy("rls_mastery_snapshots_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("mastery_snapshots_score_check", sql`(score >= (0)::numeric) AND (score <= (1)::numeric)`),
	check("mastery_snapshots_evidence_state_check", sql`evidence_state = ANY (ARRAY['unknown'::text, 'estimated'::text, 'calibrated'::text])`),
]);

export const mastery = pgTable("mastery", {
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	score: numeric({ precision: 5, scale:  4 }),
	evidenceState: text("evidence_state").default('unknown').notNull(),
	attempts: integer().default(0).notNull(),
	correct: integer().default(0).notNull(),
	lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("mastery_kp_score_idx").using("btree", table.knowledgePointId.asc().nullsLast().op("numeric_ops"), table.score.asc().nullsLast().op("numeric_ops")),
	index("mastery_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "mastery_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "mastery_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "mastery_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.orgId, table.userId, table.knowledgePointId], name: "mastery_pkey"}),
	pgPolicy("rls_mastery_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_mastery_write", { as: "permissive", for: "all", to: ["app_runtime"] }),
	check("mastery_score_check", sql`(score >= (0)::numeric) AND (score <= (1)::numeric)`),
	check("mastery_evidence_state_check", sql`evidence_state = ANY (ARRAY['unknown'::text, 'estimated'::text, 'calibrated'::text])`),
]);

export const reviewTasks = pgTable("review_tasks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orgId: uuid("org_id").notNull(),
	userId: uuid("user_id").notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	subjectId: text("subject_id").notNull(),
	state: text().default('pending').notNull(),
	dueAt: timestamp("due_at", { withTimezone: true, mode: 'string' }).notNull(),
	intervalDays: smallint("interval_days").default(1).notNull(),
	independentCorrectStreak: smallint("independent_correct_streak").default(0).notNull(),
	consecutiveFailures: smallint("consecutive_failures").default(0).notNull(),
	scheduleVersion: text("schedule_version").default('review-v1').notNull(),
	reason: text(),
	sourceAttemptId: uuid("source_attempt_id"),
	completedAttemptId: uuid("completed_attempt_id"),
	result: text(),
	completedAt: timestamp("completed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("review_tasks_due_idx").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops"), table.state.asc().nullsLast().op("text_ops"), table.dueAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("review_tasks_open_uq").using("btree", table.orgId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops"), table.knowledgePointId.asc().nullsLast().op("text_ops")).where(sql`(state = 'pending'::text)`),
	foreignKey({
			columns: [table.orgId],
			foreignColumns: [orgs.id],
			name: "review_tasks_org_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "review_tasks_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "review_tasks_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId],
			foreignColumns: [subjects.id],
			name: "review_tasks_subject_id_fkey"
		}),
	foreignKey({
			columns: [table.sourceAttemptId],
			foreignColumns: [attempts.id],
			name: "review_tasks_source_attempt_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.completedAttemptId],
			foreignColumns: [attempts.id],
			name: "review_tasks_completed_attempt_id_fkey"
		}).onDelete("set null"),
	pgPolicy("rls_review_tasks_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((org_id = app_current_org_id()) AND app_can_access_student(user_id))` }),
	pgPolicy("rls_review_tasks_insert", { as: "permissive", for: "insert", to: ["app_runtime"] }),
	pgPolicy("rls_review_tasks_update", { as: "permissive", for: "update", to: ["app_runtime"] }),
	check("review_tasks_state_check", sql`state = ANY (ARRAY['pending'::text, 'completed'::text, 'skipped'::text])`),
	check("review_tasks_result_check", sql`result = ANY (ARRAY['independent_correct'::text, 'hinted_correct'::text, 'incorrect'::text, 'still_unclear'::text])`),
	check("review_tasks_interval_check", sql`(interval_days >= 1) AND (interval_days <= 60)`),
]);

export const textbookEditions = pgTable("textbook_editions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	ownerOrgId: uuid("owner_org_id"),
	visibility: text().default('platform').notNull(),
	stage: text().notNull(),
	subject: text().notNull(),
	subjectDetail: text("subject_detail"),
	edition: text(),
	grade: text(),
	gradeLevel: smallint("grade_level"),
	semester: text(),
	volume: text(),
	curriculum: text(),
	audience: text().default('普通').notNull(),
	title: text().notNull(),
	relativePath: text("relative_path").notNull(),
	fileName: text("file_name").notNull(),
	sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
	sha256: text(),
	pageCount: integer("page_count"),
	source: text().default('local-library').notNull(),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("textbook_editions_stage_subject_idx").using("btree", table.stage.asc().nullsLast().op("text_ops"), table.subject.asc().nullsLast().op("text_ops")),
	index("textbook_editions_edition_idx").using("btree", table.edition.asc().nullsLast().op("text_ops")),
	index("textbook_editions_grade_idx").using("btree", table.gradeLevel.asc().nullsLast().op("int2_ops"), table.semester.asc().nullsLast().op("text_ops")),
	index("textbook_editions_sha256_idx").using("btree", table.sha256.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.ownerOrgId],
			foreignColumns: [orgs.id],
			name: "textbook_editions_owner_org_id_fkey"
		}).onDelete("cascade"),
	unique("textbook_editions_path_uq").on(table.relativePath),
	pgPolicy("rls_textbook_editions_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`((visibility = 'platform'::text) OR (owner_org_id = app_current_org_id()))` }),
	check("textbook_editions_visibility_check", sql`(visibility = ANY (ARRAY['platform'::text, 'org'::text, 'private'::text])) AND (((visibility = 'platform'::text) AND (owner_org_id IS NULL)) OR ((visibility = ANY (ARRAY['org'::text, 'private'::text])) AND (owner_org_id IS NOT NULL)))`),
	check("textbook_editions_stage_check", sql`stage = ANY (ARRAY['小学'::text, '初中'::text, '高中'::text])`),
	check("textbook_editions_semester_check", sql`semester = ANY (ARRAY['上'::text, '下'::text, '全'::text])`),
	check("textbook_editions_audience_check", sql`audience = ANY (ARRAY['普通'::text, '盲校'::text, '聋校'::text])`),
	check("textbook_editions_size_bytes_check", sql`size_bytes >= 0`),
	check("textbook_editions_sha256_check", sql`sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'`),
	check("textbook_editions_page_count_check", sql`page_count IS NULL OR page_count > 0`),
]);

export const textbookSections = pgTable("textbook_sections", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	textbookEditionId: uuid("textbook_edition_id").notNull(),
	parentId: uuid("parent_id"),
	sectionKey: text("section_key").notNull(),
	level: smallint().notNull(),
	number: text(),
	title: text().notNull(),
	pageStart: integer("page_start"),
	pageEnd: integer("page_end"),
	pdfPageStart: integer("pdf_page_start"),
	pdfPageEnd: integer("pdf_page_end"),
	orderIndex: integer("order_index").notNull(),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("textbook_sections_edition_idx").using("btree", table.textbookEditionId.asc().nullsLast().op("uuid_ops"), table.orderIndex.asc().nullsLast().op("int4_ops")),
	index("textbook_sections_parent_idx").using("btree", table.parentId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.textbookEditionId],
			foreignColumns: [textbookEditions.id],
			name: "textbook_sections_textbook_edition_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.id],
			name: "textbook_sections_parent_id_fkey"
		}).onDelete("cascade"),
	unique("textbook_sections_key_uq").on(table.textbookEditionId, table.sectionKey),
	pgPolicy("rls_textbook_sections_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("textbook_sections_level_check", sql`level >= 1 AND level <= 3`),
	check("textbook_sections_range_check", sql`page_start IS NULL OR page_end IS NULL OR page_end >= page_start`),
	check("textbook_sections_pdf_range_check", sql`pdf_page_start IS NULL OR pdf_page_end IS NULL OR pdf_page_end >= pdf_page_start`),
]);

export const contentChunks = pgTable("content_chunks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	textbookEditionId: uuid("textbook_edition_id").notNull(),
	sectionId: uuid("section_id").notNull(),
	chunkIndex: integer("chunk_index").notNull(),
	headingPath: text("heading_path"),
	pageStart: integer("page_start"),
	pageEnd: integer("page_end"),
	content: text().notNull(),
	contentHash: text("content_hash").notNull(),
	charCount: integer("char_count").notNull(),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("content_chunks_edition_idx").using("btree", table.textbookEditionId.asc().nullsLast().op("uuid_ops")),
	index("content_chunks_section_idx").using("btree", table.sectionId.asc().nullsLast().op("uuid_ops"), table.chunkIndex.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.textbookEditionId],
			foreignColumns: [textbookEditions.id],
			name: "content_chunks_textbook_edition_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sectionId],
			foreignColumns: [textbookSections.id],
			name: "content_chunks_section_id_fkey"
		}).onDelete("cascade"),
	unique("content_chunks_index_uq").on(table.sectionId, table.chunkIndex),
	check("content_chunks_chunk_index_check", sql`chunk_index >= 0`),
	check("content_chunks_char_count_check", sql`char_count > 0`),
]);

export const kpTextbookMappings = pgTable("kp_textbook_mappings", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	knowledgePointId: text("knowledge_point_id").notNull(),
	sectionId: uuid("section_id").notNull(),
	textbookEditionId: uuid("textbook_edition_id").notNull(),
	confidence: numeric({ precision: 3, scale:  2 }).notNull(),
	method: text().notNull(),
	verified: boolean().default(false).notNull(),
	verifiedBy: uuid("verified_by"),
	verifiedAt: timestamp("verified_at", { withTimezone: true, mode: 'string' }),
	note: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("kp_textbook_mappings_kp_idx").using("btree", table.knowledgePointId.asc().nullsLast().op("text_ops")),
	index("kp_textbook_mappings_section_idx").using("btree", table.sectionId.asc().nullsLast().op("uuid_ops")),
	index("kp_textbook_mappings_edition_idx").using("btree", table.textbookEditionId.asc().nullsLast().op("uuid_ops"), table.verified.asc().nullsLast().op("bool_ops")),
	foreignKey({
			columns: [table.knowledgePointId],
			foreignColumns: [knowledgePoints.id],
			name: "kp_textbook_mappings_knowledge_point_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sectionId],
			foreignColumns: [textbookSections.id],
			name: "kp_textbook_mappings_section_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.textbookEditionId],
			foreignColumns: [textbookEditions.id],
			name: "kp_textbook_mappings_textbook_edition_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.verifiedBy],
			foreignColumns: [users.id],
			name: "kp_textbook_mappings_verified_by_fkey"
		}),
	unique("kp_textbook_mappings_uq").on(table.knowledgePointId, table.sectionId),
	pgPolicy("rls_kp_textbook_mappings_select", { as: "permissive", for: "select", to: ["app_runtime"], using: sql`true` }),
	check("kp_textbook_mappings_confidence_check", sql`confidence >= 0 AND confidence <= 1`),
	check("kp_textbook_mappings_method_check", sql`method = ANY (ARRAY['rule_exact'::text, 'rule_hierarchical'::text, 'rule_fuzzy'::text, 'manual'::text])`),
	check("kp_textbook_mappings_verified_check", sql`verified = false OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)`),
]);

export const studentCredentialsSafe = pgView("student_credentials_safe", {	id: uuid(),
	userId: uuid("user_id"),
	orgId: uuid("org_id"),
	studentCode: text("student_code"),
	status: text(),
	activatedAt: timestamp("activated_at", { withTimezone: true, mode: 'string' }),
	lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }),
}).with({"securityInvoker":true}).as(sql`SELECT id, user_id, org_id, student_code, status, activated_at, last_login_at, created_at, updated_at FROM student_credentials`);