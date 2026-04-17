import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import {
	locations,
	platformListings,
	syncQueue,
	reviews,
	media,
	locationLabels,
	locationLabelAssignments,
	auditLogs,
	users,
	openingHours,
	hourTemplates,
	listingChangeEvents,
	duplicateListings,
	googleQuestions,
	googleAnswers,
	locationPhotos
} from '$lib/server/db/schema/index.js';
import { eq, and, desc, count, avg, asc, inArray, ne } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { getPresignedUrl } from '$lib/server/minio.js';
import { getLocationHealth } from '$lib/server/health/index.js';
import { validateAllPlatforms, type ValidatableLocation } from '$lib/server/adapters/validation.js';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);
	const id = event.params.id!;

	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
		.limit(1);

	if (!location) throw error(404, 'Location not found');

	const [listings, recentJobs, reviewStats, recentReviews, mediaItems, healthReport, assignedLabelRows, allLabels, recentAuditLogs, locationHours, templates, recentChangeEvents, activeDuplicates, recentQuestions, unansweredCount, locationPhotoRows] = await Promise.all([
		db.select().from(platformListings).where(eq(platformListings.locationId, id)),
		db
			.select()
			.from(syncQueue)
			.where(eq(syncQueue.locationId, id))
			.orderBy(desc(syncQueue.createdAt))
			.limit(10),
		db
			.select({ total: count(), avgRating: avg(reviews.rating) })
			.from(reviews)
			.where(eq(reviews.locationId, id)),
		db
			.select()
			.from(reviews)
			.where(eq(reviews.locationId, id))
			.orderBy(desc(reviews.reviewedAt))
			.limit(10),
		db
			.select()
			.from(media)
			.where(and(eq(media.locationId, id), eq(media.accountId, user.accountId)))
			.orderBy(asc(media.sortOrder), asc(media.createdAt)),
		getLocationHealth(id, user.accountId),
		db
			.select({ label: locationLabels })
			.from(locationLabelAssignments)
			.innerJoin(locationLabels, eq(locationLabels.id, locationLabelAssignments.labelId))
			.where(eq(locationLabelAssignments.locationId, id)),
		db
			.select()
			.from(locationLabels)
			.where(eq(locationLabels.accountId, user.accountId))
			.orderBy(asc(locationLabels.name)),
		db
			.select({
				id: auditLogs.id,
				action: auditLogs.action,
				entityType: auditLogs.entityType,
				before: auditLogs.before,
				after: auditLogs.after,
				metadata: auditLogs.metadata,
				createdAt: auditLogs.createdAt,
				actorName: users.name,
				actorEmail: users.email
			})
			.from(auditLogs)
			.leftJoin(users, eq(auditLogs.userId, users.id))
			.where(
				and(
					eq(auditLogs.accountId, user.accountId),
					eq(auditLogs.entityType, 'location'),
					eq(auditLogs.entityId, id)
				)
			)
			.orderBy(desc(auditLogs.createdAt))
			.limit(20),
		db
			.select()
			.from(openingHours)
			.where(eq(openingHours.locationId, id))
			.orderBy(asc(openingHours.type), asc(openingHours.dayOfWeek)),
		db
			.select()
			.from(hourTemplates)
			.where(eq(hourTemplates.accountId, user.accountId))
			.orderBy(asc(hourTemplates.name)),
		db
			.select({
				id: listingChangeEvents.id,
				platform: listingChangeEvents.platform,
				fieldDiffs: listingChangeEvents.fieldDiffs,
				status: listingChangeEvents.status,
				revertedAt: listingChangeEvents.revertedAt,
				notificationSentAt: listingChangeEvents.notificationSentAt,
				detectedAt: listingChangeEvents.detectedAt
			})
			.from(listingChangeEvents)
			.where(
				and(
					eq(listingChangeEvents.locationId, id),
					eq(listingChangeEvents.status, 'pending')
				)
			)
			.orderBy(desc(listingChangeEvents.detectedAt))
			.limit(10),
		db
			.select()
			.from(duplicateListings)
			.where(
				and(
					eq(duplicateListings.locationId, id),
					inArray(duplicateListings.status, ['detected', 'confirmed', 'error'])
				)
			)
			.orderBy(desc(duplicateListings.detectedAt)),
		// Load recent Q&A questions (latest 10)
		db
			.select()
			.from(googleQuestions)
			.where(eq(googleQuestions.locationId, id))
			.orderBy(desc(googleQuestions.questionCreatedAt))
			.limit(10),
		// Count unanswered questions
		db
			.select({ total: count() })
			.from(googleQuestions)
			.where(and(eq(googleQuestions.locationId, id), eq(googleQuestions.hasOwnerAnswer, false))),
		// Load location photos (exclude deleted) joined with media for URLs
		db
			.select({
				id: locationPhotos.id,
				mediaId: locationPhotos.mediaId,
				platform: locationPhotos.platform,
				category: locationPhotos.category,
				externalId: locationPhotos.externalId,
				syncStatus: locationPhotos.syncStatus,
				syncError: locationPhotos.syncError,
				syncedAt: locationPhotos.syncedAt,
				createdAt: locationPhotos.createdAt,
				objectKey: media.objectKey,
				contentType: media.contentType,
				fileSizeBytes: media.fileSizeBytes,
				altText: media.altText,
				originalFilename: media.originalFilename
			})
			.from(locationPhotos)
			.innerJoin(media, eq(locationPhotos.mediaId, media.id))
			.where(
				and(
					eq(locationPhotos.locationId, id),
					ne(locationPhotos.syncStatus, 'deleted')
				)
			)
			.orderBy(desc(locationPhotos.createdAt))
			.limit(50)
	]);

	// Attach answers to each question
	const questionIds = recentQuestions.map((q) => q.id);
	const allAnswers =
		questionIds.length > 0
			? await db
					.select()
					.from(googleAnswers)
					.where(inArray(googleAnswers.questionId, questionIds))
			: [];

	const answersMap = new Map<string, typeof allAnswers>();
	for (const a of allAnswers) {
		const list = answersMap.get(a.questionId) ?? [];
		list.push(a);
		answersMap.set(a.questionId, list);
	}

	const questionsWithAnswers = recentQuestions.map((q) => ({
		...q,
		answers: answersMap.get(q.id) ?? []
	}));

	// Attach presigned URLs to location photos (1 hour TTL)
	const photosWithUrls = await Promise.all(
		locationPhotoRows.map(async (p) => {
			let url: string | null = null;
			try {
				url = await getPresignedUrl(p.objectKey, 3600);
			} catch {
				// Non-fatal
			}
			return { ...p, url };
		})
	);

	// Attach presigned URLs to media items (1 hour TTL)
	const mediaWithUrls = await Promise.all(
		mediaItems.map(async (item) => {
			let url: string | null = null;
			try {
				url = await getPresignedUrl(item.objectKey, 3600);
			} catch {
				// Non-fatal
			}
			return { ...item, url };
		})
	);

	// Run per-platform validation server-side so the UI can show inline warnings
	const validatable: ValidatableLocation = {
		name: location.name,
		description: location.description,
		streetAddress: location.streetAddress,
		addressLine2: location.addressLine2,
		city: location.city,
		state: location.state,
		postalCode: location.postalCode,
		countryCode: location.countryCode,
		phone: location.phone,
		website: location.website,
		email: location.email,
		timezone: location.timezone,
		isServiceAreaBusiness: location.isServiceAreaBusiness,
		categoryGoogleId: location.googlePlaceId ?? null,
		latitude: location.latitude,
		longitude: location.longitude
	};

	const validationReport = validateAllPlatforms(validatable);

	return {
		location,
		listings,
		recentJobs,
		reviewStats: {
			total: Number(reviewStats[0]?.total ?? 0),
			avgRating: reviewStats[0]?.avgRating ? Number(reviewStats[0].avgRating).toFixed(1) : null
		},
		recentReviews,
		mediaItems: mediaWithUrls,
		health: healthReport,
		validationReport,
		openingHoursCount: locationHours.length,
		assignedLabels: assignedLabelRows.map((r) => r.label),
		allLabels,
		recentAuditLogs,
		hours: locationHours,
		hourTemplates: templates,
		pendingChangeEvents: recentChangeEvents.map((e) => ({
			...e,
			fieldDiffs: JSON.parse(e.fieldDiffs)
		})),
		activeDuplicates,
		recentQuestions: questionsWithAnswers,
		unansweredQuestionsCount: Number(unansweredCount[0]?.total ?? 0),
		locationPhotos: photosWithUrls
	};
};
