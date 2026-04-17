import { z } from 'zod';

// ─── Locations ────────────────────────────────────────────────────────────────

export const CreateLocationSchema = z.object({
	name: z.string().min(1).max(255),
	description: z.string().max(5000).optional(),
	categoryId: z.string().uuid().optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional().default('draft'),
	streetAddress: z.string().max(255).optional(),
	addressLine2: z.string().max(255).optional(),
	city: z.string().max(100).optional(),
	state: z.string().max(100).optional(),
	postalCode: z.string().max(20).optional(),
	countryCode: z.string().length(2).optional().default('US'),
	latitude: z.number().min(-90).max(90).optional(),
	longitude: z.number().min(-180).max(180).optional(),
	phone: z.string().max(30).optional(),
	website: z
		.string()
		.url()
		.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https protocol' })
		.optional(),
	email: z.string().email().optional(),
	facebookUrl: z
		.string()
		.url()
		.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https protocol' })
		.optional(),
	twitterUrl: z
		.string()
		.url()
		.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https protocol' })
		.optional(),
	instagramUrl: z
		.string()
		.url()
		.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https protocol' })
		.optional(),
	storeCode: z.string().max(100).optional(),
	timezone: z.string().max(100).optional().default('America/New_York'),
	isServiceAreaBusiness: z.boolean().optional().default(false),
	serviceAreaDescription: z.string().max(2000).optional(),
	googlePlaceId: z.string().max(255).optional()
});

export const UpdateLocationSchema = CreateLocationSchema.partial();

export const ListLocationsQuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
	q: z.string().max(255).optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional()
});

// Fields that can be bulk-updated (excludes name, coordinates, store codes, google IDs)
export const BulkUpdateFieldsSchema = z.object({
	description: z.string().max(5000).optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional(),
	phone: z.string().max(30).optional(),
	website: z
		.string()
		.url()
		.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https protocol' })
		.optional(),
	email: z.string().email().optional(),
	timezone: z.string().max(100).optional(),
	isServiceAreaBusiness: z.boolean().optional()
});

export const BulkUpdateLocationsSchema = z.object({
	ids: z.array(z.string().uuid()).min(1).max(100),
	updates: BulkUpdateFieldsSchema
}).refine(
	(data) => Object.keys(data.updates).length > 0,
	{ message: 'At least one field must be provided in updates', path: ['updates'] }
);

export const ExportLocationsQuerySchema = z.object({
	ids: z.string().optional(), // comma-separated UUIDs for selected export
	q: z.string().max(255).optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional()
});

// ─── Platform Connections ─────────────────────────────────────────────────────

export const CreateConnectionSchema = z.object({
	platform: z.enum(['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare']),
	// For OAuth flows: the authorization code returned by the platform
	authCode: z.string().optional(),
	redirectUri: z.string().url().optional(),
	// For API-key flows
	apiKey: z.string().optional(),
	apiSecret: z.string().optional(),
	externalAccountId: z.string().max(255).optional()
});

export type CreateLocationInput = z.infer<typeof CreateLocationSchema>;
export type UpdateLocationInput = z.infer<typeof UpdateLocationSchema>;
export type ListLocationsQuery = z.infer<typeof ListLocationsQuerySchema>;
export type BulkUpdateLocationsInput = z.infer<typeof BulkUpdateLocationsSchema>;
export type ExportLocationsQuery = z.infer<typeof ExportLocationsQuerySchema>;
export type CreateConnectionInput = z.infer<typeof CreateConnectionSchema>;

// ─── Users ────────────────────────────────────────────────────────────────────

export const ListUsersQuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
	q: z.string().max(255).optional()
});

export const InviteUserSchema = z.object({
	email: z.string().email().max(255),
	name: z.string().max(255).optional(),
	role: z.enum(['admin', 'editor', 'viewer']).optional().default('viewer')
});

export const UpdateUserSchema = z
	.object({
		role: z.enum(['admin', 'editor', 'viewer']),
		isActive: z.boolean(),
		name: z.string().max(255),
		email: z.string().email().max(255)
	})
	.partial()
	.refine((data) => Object.keys(data).length > 0, {
		message: 'At least one field must be provided'
	});

export const UpdateProfileSchema = z.object({
	name: z.string().min(1).max(255).optional(),
	email: z.string().email().max(255).optional()
}).refine((data) => Object.keys(data).length > 0, {
	message: 'At least one field must be provided'
});

export type ListUsersQuery = z.infer<typeof ListUsersQuerySchema>;
export type InviteUserInput = z.infer<typeof InviteUserSchema>;
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;

// ─── API Keys ─────────────────────────────────────────────────────────────────

export const CreateApiKeySchema = z.object({
	name: z.string().min(1).max(255),
	expiresAt: z.string().datetime({ offset: true }).optional()
});

export type CreateApiKeyInput = z.infer<typeof CreateApiKeySchema>;
