/**
 * Common interface all platform adapters must implement.
 * Adapters are injected into the sync worker (EAS-9) and called per job type.
 */

export type Platform = 'google' | 'facebook' | 'apple' | 'bing' | 'yelp' | 'tripadvisor' | 'foursquare';

/** Unified location shape passed into adapters */
export interface AdapterLocation {
	id: string;
	name: string;
	description?: string | null;
	streetAddress?: string | null;
	addressLine2?: string | null;
	city?: string | null;
	state?: string | null;
	postalCode?: string | null;
	countryCode: string;
	latitude?: number | null;
	longitude?: number | null;
	phone?: string | null;
	website?: string | null;
	email?: string | null;
	timezone: string;
	isServiceAreaBusiness: boolean;
	serviceAreaDescription?: string | null;
	googlePlaceId?: string | null;
	// Opening hours for the week (regular)
	openingHours?: Array<{
		dayOfWeek: number; // 0=Sun, 6=Sat
		openTime: string; // "09:00"
		closeTime: string; // "17:00"
		isClosed: boolean;
		is24Hours: boolean;
	}>;
	// Additional category IDs (platform-native)
	categoryGoogleId?: string | null;
}

/** Decrypted credentials passed to adapter methods */
export interface AdapterCredentials {
	accessToken?: string;
	refreshToken?: string;
	apiKey?: string;
	apiSecret?: string;
	externalAccountId?: string | null;
}

export interface SyncResult {
	success: boolean;
	externalId?: string;
	listingUrl?: string;
	platformMetadata?: Record<string, unknown>;
	error?: string;
}

/** A review fetched from a platform */
export interface AdapterReview {
	externalId: string;
	reviewerName?: string;
	reviewerPhotoUrl?: string;
	rating?: number | null; // 1-5, null for text-only or unspecified
	body?: string;
	language?: string;
	isVerified?: boolean;
	reviewedAt?: Date;
}

export interface ReviewReplyResult {
	success: boolean;
	error?: string;
}

/** Photo categories supported across platforms — maps to GBP LocationAssociation.category */
export type PhotoCategory =
	| 'EXTERIOR'
	| 'INTERIOR'
	| 'PRODUCT'
	| 'AT_WORK'
	| 'FOOD_AND_DRINK'
	| 'MENU'
	| 'COMMON_AREA'
	| 'ROOMS'
	| 'TEAMS'
	| 'ADDITIONAL'
	| 'LOGO'
	| 'COVER';

/** A media item to push to a platform */
export interface AdapterMedia {
	/** Pre-signed URL the platform can fetch the image from */
	sourceUrl: string;
	/** Photo category — full GBP category string */
	category: PhotoCategory;
	altText?: string | null;
}

export interface MediaUploadResult {
	success: boolean;
	/** Platform-native media ID (for future deletion / re-ordering) */
	externalId?: string;
	error?: string;
}

export interface MediaDeleteResult {
	success: boolean;
	error?: string;
}

/** A duplicate candidate returned by searchDuplicates */
export interface DuplicateCandidate {
	/** Platform-native external ID of the duplicate listing */
	externalId: string;
	/** Business name as it appears on the platform */
	name: string;
	/** Full formatted address */
	address?: string;
	/** Public URL on the platform */
	listingUrl?: string;
	/** Raw platform metadata (e.g. place details JSON) */
	metadata?: Record<string, unknown>;
}

export interface SuppressionResult {
	success: boolean;
	/** Platform-native ID that was suppressed (may differ from requested if merged) */
	suppressedExternalId?: string;
	error?: string;
}

/** An author on a Q&A item (question or answer) */
export interface QAAuthor {
	displayName?: string;
	profilePhotoUrl?: string;
	/** MERCHANT = business owner, REGULAR_USER = customer */
	type: 'MERCHANT' | 'REGULAR_USER';
}

/** A question fetched from Google Business Profile Q&A */
export interface AdapterQuestion {
	/** Platform-native question name (e.g. "accounts/.../locations/.../questions/abc") */
	externalId: string;
	author: QAAuthor;
	upvoteCount: number;
	text: string;
	totalAnswerCount: number;
	/** Top answers returned inline by the API (up to 5) */
	topAnswers: AdapterAnswer[];
	createdAt?: Date;
	updatedAt?: Date;
}

/** An answer to a Q&A question */
export interface AdapterAnswer {
	/** Platform-native answer name */
	externalId: string;
	author: QAAuthor;
	upvoteCount: number;
	text: string;
	createdAt?: Date;
	updatedAt?: Date;
}

export interface QuestionAnswerResult {
	success: boolean;
	/** The created/updated answer's external ID */
	externalId?: string;
	error?: string;
}

export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	expiresAt?: Date;
	scopes?: string;
	externalAccountId?: string;
	externalAccountName?: string;
}

/**
 * A location listing fetched from a platform during an import pull.
 * Extends AdapterLocation with the platform-native external ID.
 */
export interface AdapterListedLocation extends AdapterLocation {
	/** Platform-native external ID (e.g. "accounts/123/locations/456") */
	externalId: string;
}

/** Interface every platform adapter must implement */
export interface PlatformAdapter {
	platform: Platform;

	/** Generate the OAuth2 authorization URL (if OAuth-based) */
	getAuthorizationUrl(params: { redirectUri: string; state: string }): string;

	/** Exchange an authorization code for tokens */
	exchangeCode(params: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens>;

	/** Refresh an expired access token using the refresh token */
	refreshAccessToken(refreshToken: string): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>>;

	/** Create or update the location on the platform */
	upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult>;

	/** Delete/unlist the location from the platform */
	deleteLocation(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }>;

	/** Fetch the current state of the listing from the platform */
	fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null>;

	/**
	 * Fetch recent reviews for a location from the platform.
	 * Returns empty array if not supported or no reviews.
	 */
	fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]>;

	/**
	 * Post a reply to a review on the platform.
	 * Returns a result indicating success or failure.
	 */
	replyToReview(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult>;

	/**
	 * Update an existing reply on the platform.
	 * Optional — only adapters that support reply editing should implement this.
	 */
	updateReply?(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult>;

	/**
	 * Delete a reply from the platform.
	 * Optional — only adapters that support reply deletion should implement this.
	 */
	deleteReply?(
		reviewExternalId: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult>;

	/**
	 * List all locations available in the connected account on the platform.
	 * Used by the import-pull feature to fetch existing listings.
	 * Optional — adapters that don't support listing should omit this method.
	 */
	listLocations?(credentials: AdapterCredentials): Promise<AdapterListedLocation[]>;

	/**
	 * Upload a photo to the platform for the given listing.
	 * Optional — adapters that don't support photo upload omit this method.
	 */
	uploadMedia?(
		externalId: string,
		media: AdapterMedia,
		credentials: AdapterCredentials
	): Promise<MediaUploadResult>;

	/**
	 * Delete a photo from the platform by its platform-native media ID.
	 * Optional — adapters that don't support photo deletion omit this method.
	 */
	deleteMedia?(
		mediaExternalId: string,
		credentials: AdapterCredentials
	): Promise<MediaDeleteResult>;

	/**
	 * Search the platform for listings that may be duplicates of the given location.
	 * Optional — adapters that don't support duplicate search omit this method.
	 * Returns a list of candidate duplicate listings (excluding the canonical externalId).
	 */
	searchDuplicates?(
		location: AdapterLocation,
		canonicalExternalId: string | null,
		credentials: AdapterCredentials
	): Promise<DuplicateCandidate[]>;

	/**
	 * Request suppression of a duplicate listing on the platform.
	 * Optional — adapters that don't support suppression omit this method.
	 * On Google, this maps to the reportGoogleLocation / Business Profile duplicate flow.
	 */
	suppressDuplicate?(
		duplicateExternalId: string,
		canonicalExternalId: string,
		credentials: AdapterCredentials
	): Promise<SuppressionResult>;
}
