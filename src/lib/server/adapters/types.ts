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

export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	expiresAt?: Date;
	scopes?: string;
	externalAccountId?: string;
	externalAccountName?: string;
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
}
