/**
 * Google Business Profile Q&A schema.
 *
 * google_questions: one row per question per location.
 * google_answers: one row per answer (top answers fetched from GBP, plus owner answers we post).
 *
 * Only Google supports Q&A; schema is Google-specific rather than platform-generic.
 */

import {
	pgTable,
	uuid,
	varchar,
	text,
	integer,
	boolean,
	timestamp,
	unique,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { users } from './users.js';

export const googleQuestions = pgTable(
	'google_questions',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),

		// Platform-native identifier: "accounts/{a}/locations/{l}/questions/{q}"
		externalId: varchar('external_id', { length: 512 }).notNull(),

		// Author of the question (typically a customer)
		authorName: varchar('author_name', { length: 255 }),
		authorPhotoUrl: text('author_photo_url'),
		/** MERCHANT | REGULAR_USER */
		authorType: varchar('author_type', { length: 32 }).notNull().default('REGULAR_USER'),

		upvoteCount: integer('upvote_count').notNull().default(0),
		text: text('text').notNull(),
		totalAnswerCount: integer('total_answer_count').notNull().default(0),

		/** True when we have stored at least one owner (MERCHANT) answer in google_answers */
		hasOwnerAnswer: boolean('has_owner_answer').notNull().default(false),

		// Timestamps from Google
		questionCreatedAt: timestamp('question_created_at', { withTimezone: true }),
		questionUpdatedAt: timestamp('question_updated_at', { withTimezone: true }),

		// When we last fetched this question from Google
		syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		unique('google_questions_location_external_unique').on(table.locationId, table.externalId),
		index('idx_google_questions_location_id').on(table.locationId),
		index('idx_google_questions_has_owner_answer').on(table.locationId, table.hasOwnerAnswer)
	]
);

export const googleAnswers = pgTable(
	'google_answers',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		questionId: uuid('question_id')
			.notNull()
			.references(() => googleQuestions.id, { onDelete: 'cascade' }),

		// Platform-native identifier: "accounts/{a}/locations/{l}/questions/{q}/answers/{a}"
		externalId: varchar('external_id', { length: 512 }).notNull(),

		authorName: varchar('author_name', { length: 255 }),
		authorPhotoUrl: text('author_photo_url'),
		/** MERCHANT | REGULAR_USER */
		authorType: varchar('author_type', { length: 32 }).notNull().default('REGULAR_USER'),

		upvoteCount: integer('upvote_count').notNull().default(0),
		text: text('text').notNull(),

		/** True for the business owner's answer (MERCHANT type authored via our system or fetched) */
		isOwnerAnswer: boolean('is_owner_answer').notNull().default(false),

		/** Set when the answer was authored through our platform (for audit trail) */
		authoredByUserId: uuid('authored_by_user_id').references(() => users.id, {
			onDelete: 'set null'
		}),

		// Timestamps from Google
		answerCreatedAt: timestamp('answer_created_at', { withTimezone: true }),
		answerUpdatedAt: timestamp('answer_updated_at', { withTimezone: true }),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		unique('google_answers_question_external_unique').on(table.questionId, table.externalId),
		index('idx_google_answers_question_id').on(table.questionId),
		index('idx_google_answers_is_owner').on(table.questionId, table.isOwnerAnswer)
	]
);

export type GoogleQuestion = typeof googleQuestions.$inferSelect;
export type NewGoogleQuestion = typeof googleQuestions.$inferInsert;
export type GoogleAnswer = typeof googleAnswers.$inferSelect;
export type NewGoogleAnswer = typeof googleAnswers.$inferInsert;
