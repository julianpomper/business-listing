/**
 * Google Business Profile adapter
 *
 * API: Business Profile Performance API v1 / My Business Account Management API v1
 * OAuth2 scope: https://www.googleapis.com/auth/business.manage
 *
 * Rate limits:
 * - Write operations: 10/min per location (enforced via token bucket)
 * - Read operations: 10,000/day per project
 *
 * Docs: https://developers.google.com/my-business/reference/rest
 */

import type {
	PlatformAdapter,
	AdapterLocation,
	AdapterListedLocation,
	AdapterCredentials,
	AdapterReview,
	AdapterMedia,
	MediaUploadResult,
	MediaDeleteResult,
	OAuthTokens,
	SyncResult,
	ReviewReplyResult,
	AdapterQuestion,
	AdapterAnswer,
	QuestionAnswerResult
} from '../types.js';
import { RateLimiter } from './rate-limiter.js';

// GBP API base URLs
const GBP_OAUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GBP_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GBP_ACCOUNT_MGMT_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const GBP_INFO_URL = 'https://mybusinessinformation.googleapis.com/v1';
const GBP_PERFORMANCE_URL = 'https://businessprofileperformance.googleapis.com/v1';

const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';

// Day-of-week mapping: our 0=Sun…6=Sat → GBP SUNDAY…SATURDAY
const DAY_MAP: Record<number, string> = {
	0: 'SUNDAY',
	1: 'MONDAY',
	2: 'TUESDAY',
	3: 'WEDNESDAY',
	4: 'THURSDAY',
	5: 'FRIDAY',
	6: 'SATURDAY'
};

export class GoogleAdapter implements PlatformAdapter {
	platform = 'google' as const;

	private readonly clientId: string;
	private readonly clientSecret: string;
	// Token bucket rate limiter: 10 writes/min per location
	private readonly rateLimiter = new RateLimiter({ tokensPerSecond: 10 / 60, burst: 10 });

	constructor() {
		const clientId = process.env.GOOGLE_CLIENT_ID;
		const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
		if (!clientId || !clientSecret) {
			throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set');
		}
		this.clientId = clientId;
		this.clientSecret = clientSecret;
	}

	// ─── OAuth ────────────────────────────────────────────────────────────────

	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		const params = new URLSearchParams({
			client_id: this.clientId,
			redirect_uri: redirectUri,
			response_type: 'code',
			scope: GBP_SCOPE,
			access_type: 'offline',
			prompt: 'consent', // force refresh_token issuance
			state
		});
		return `${GBP_OAUTH_URL}?${params}`;
	}

	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		const resp = await fetch(GBP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				code,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				redirect_uri: redirectUri,
				grant_type: 'authorization_code'
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Google token exchange failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();

		// Fetch the account name for the token
		let externalAccountId: string | undefined;
		let externalAccountName: string | undefined;
		try {
			const accountResp = await fetch(`${GBP_ACCOUNT_MGMT_URL}/accounts`, {
				headers: { Authorization: `Bearer ${data.access_token}` }
			});
			if (accountResp.ok) {
				const accountData = await accountResp.json();
				const firstAccount = accountData.accounts?.[0];
				if (firstAccount) {
					externalAccountId = firstAccount.name; // e.g. "accounts/123"
					externalAccountName = firstAccount.accountName;
				}
			}
		} catch {
			// Non-fatal: proceed without account info
		}

		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined,
			scopes: data.scope,
			externalAccountId,
			externalAccountName
		};
	}

	async refreshAccessToken(
		refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		const resp = await fetch(GBP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				refresh_token: refreshToken,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				grant_type: 'refresh_token'
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Google token refresh failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();
		return {
			accessToken: data.access_token,
			expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined
		};
	}

	// ─── Sync ─────────────────────────────────────────────────────────────────

	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		await this.rateLimiter.consume(location.id);

		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) {
			return { success: false, error: 'Missing access token' };
		}

		const gbpPayload = this.locationToGbp(location);

		try {
			if (location.googlePlaceId) {
				// UPDATE existing location
				// GBP uses PATCH with updateMask
				const locationName = location.googlePlaceId; // "accounts/{id}/locations/{id}"
				const updateMask = [
					'title',
					'phoneNumbers',
					'websiteUri',
					'regularHours',
					'storefrontAddress',
					'categories',
					'profile'
				].join(',');

				const resp = await fetch(
					`${GBP_INFO_URL}/${locationName}?updateMask=${updateMask}`,
					{
						method: 'PATCH',
						headers: {
							Authorization: `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(gbpPayload)
					}
				);

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `GBP update failed: ${JSON.stringify(err)}` };
				}

				const updated = await resp.json();
				return {
					success: true,
					externalId: updated.name,
					listingUrl: updated.metadata?.mapsUri,
					platformMetadata: { mapsUri: updated.metadata?.mapsUri, placeId: updated.metadata?.placeId }
				};
			} else {
				// CREATE new location
				if (!externalAccountId) {
					return { success: false, error: 'externalAccountId required to create GBP location' };
				}

				const resp = await fetch(
					`${GBP_INFO_URL}/${externalAccountId}/locations?validateOnly=false`,
					{
						method: 'POST',
						headers: {
							Authorization: `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(gbpPayload)
					}
				);

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `GBP create failed: ${JSON.stringify(err)}` };
				}

				const created = await resp.json();
				return {
					success: true,
					externalId: created.name,
					listingUrl: created.metadata?.mapsUri,
					platformMetadata: { mapsUri: created.metadata?.mapsUri, placeId: created.metadata?.placeId }
				};
			}
		} catch (err) {
			return { success: false, error: `GBP adapter error: ${String(err)}` };
		}
	}

	async deleteLocation(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		await this.rateLimiter.consume(externalId);
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(`${GBP_INFO_URL}/${externalId}`, {
				method: 'DELETE',
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok && resp.status !== 404) {
				return { success: false, error: `GBP delete failed: ${resp.status}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		const { accessToken } = credentials;
		if (!accessToken) return null;

		try {
			const resp = await fetch(`${GBP_INFO_URL}/${externalId}?readMask=*`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok) return null;

			const data = await resp.json();
			return this.gbpToLocation(data);
		} catch {
			return null;
		}
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────

	/** Map our unified location to GBP API payload */
	private locationToGbp(loc: AdapterLocation): Record<string, unknown> {
		const payload: Record<string, unknown> = {
			title: loc.name
		};

		if (loc.phone) {
			payload.phoneNumbers = { primaryPhone: loc.phone };
		}

		if (loc.website) {
			payload.websiteUri = loc.website;
		}

		if (loc.streetAddress) {
			payload.storefrontAddress = {
				addressLines: [loc.streetAddress, loc.addressLine2].filter(Boolean),
				locality: loc.city,
				administrativeArea: loc.state,
				postalCode: loc.postalCode,
				regionCode: loc.countryCode
			};
		}

		if (loc.description) {
			payload.profile = { description: loc.description };
		}

		if (loc.categoryGoogleId) {
			payload.categories = {
				primaryCategory: { name: loc.categoryGoogleId }
			};
		}

		// Regular opening hours
		if (loc.openingHours?.length) {
			payload.regularHours = {
				periods: loc.openingHours
					.filter((h) => !h.isClosed)
					.map((h) => ({
						openDay: DAY_MAP[h.dayOfWeek],
						closeDay: DAY_MAP[h.dayOfWeek],
						openTime: { hours: parseInt(h.openTime.split(':')[0]), minutes: parseInt(h.openTime.split(':')[1]) },
						closeTime: { hours: parseInt(h.closeTime.split(':')[0]), minutes: parseInt(h.closeTime.split(':')[1]) }
					}))
			};
		}

		return payload;
	}

	/** Map GBP API response back to our unified location shape */
	private gbpToLocation(gbp: Record<string, unknown>): AdapterLocation {
		const addr = gbp.storefrontAddress as Record<string, unknown> | undefined;
		const addrLines = (addr?.addressLines as string[]) ?? [];
		const phone = gbp.phoneNumbers as Record<string, string> | undefined;

		return {
			id: '', // caller fills in
			name: (gbp.title as string) ?? '',
			description: (gbp.profile as Record<string, string> | undefined)?.description ?? null,
			streetAddress: addrLines[0] ?? null,
			addressLine2: addrLines[1] ?? null,
			city: (addr?.locality as string) ?? null,
			state: (addr?.administrativeArea as string) ?? null,
			postalCode: (addr?.postalCode as string) ?? null,
			countryCode: (addr?.regionCode as string) ?? 'US',
			phone: phone?.primaryPhone ?? null,
			website: (gbp.websiteUri as string) ?? null,
			timezone: 'America/New_York', // GBP doesn't return timezone in location
			isServiceAreaBusiness: false,
			googlePlaceId: (gbp.name as string) ?? null
		};
	}

	// ─── Reviews ─────────────────────────────────────────────────────────────

	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		try {
			// GBP reviews: GET {locationName}/reviews
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${externalId}/reviews?pageSize=50`,
				{ headers: { Authorization: `Bearer ${accessToken}` } }
			);
			if (!resp.ok) return [];

			const data = await resp.json();
			const starMap: Record<string, number | null> = {
				STAR_RATING_UNSPECIFIED: null,
				ONE: 1,
				TWO: 2,
				THREE: 3,
				FOUR: 4,
				FIVE: 5
			};
			return (data.reviews ?? []).map((r: Record<string, unknown>) => {
				const reviewer = r.reviewer as Record<string, string> | undefined;
				const rawRating = r.starRating as string | undefined;
				return {
					externalId: r.reviewId as string,
					reviewerName: reviewer?.displayName,
					reviewerPhotoUrl: reviewer?.profilePhotoUrl,
					rating: rawRating != null && rawRating in starMap ? starMap[rawRating] : null,
					body: r.comment as string | undefined,
					isVerified: false,
					reviewedAt: r.createTime ? new Date(r.createTime as string) : undefined
				};
			});
		} catch {
			return [];
		}
	}

	async replyToReview(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${reviewExternalId}/reply`,
				{
					method: 'PUT',
					headers: {
						Authorization: `Bearer ${accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ comment: replyText })
				}
			);
			if (!resp.ok) {
				const err = await resp.text();
				return { success: false, error: `GBP reply failed: ${resp.status} ${err}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	async updateReply(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		// GBP uses the same PUT endpoint for create and update
		return this.replyToReview(reviewExternalId, replyText, credentials);
	}

	async deleteReply(
		reviewExternalId: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${reviewExternalId}/reply`,
				{
					method: 'DELETE',
					headers: { Authorization: `Bearer ${accessToken}` }
				}
			);
			if (!resp.ok) {
				const err = await resp.text();
				return { success: false, error: `GBP delete reply failed: ${resp.status} ${err}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	// ─── Import / Pull ────────────────────────────────────────────────────────

	/**
	 * List all locations across all accounts connected under this credential.
	 * Paginates through GBP's location list API.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) return [];

		// Determine which accounts to list. If we have a stored externalAccountId use it;
		// otherwise fetch the account list.
		let accountNames: string[] = [];
		if (externalAccountId) {
			accountNames = [externalAccountId];
		} else {
			try {
				const resp = await fetch(`${GBP_ACCOUNT_MGMT_URL}/accounts`, {
					headers: { Authorization: `Bearer ${accessToken}` }
				});
				if (resp.ok) {
					const data = await resp.json();
					accountNames = (data.accounts ?? []).map((a: Record<string, string>) => a.name);
				}
			} catch {
				return [];
			}
		}

		const results: AdapterListedLocation[] = [];

		for (const accountName of accountNames) {
			let pageToken: string | undefined;
			do {
				const url = new URL(`${GBP_INFO_URL}/${accountName}/locations`);
				url.searchParams.set('readMask', 'name,title,storefrontAddress,phoneNumbers,websiteUri,profile,categories');
				url.searchParams.set('pageSize', '100');
				if (pageToken) url.searchParams.set('pageToken', pageToken);

				try {
					const resp = await fetch(url.toString(), {
						headers: { Authorization: `Bearer ${accessToken}` }
					});
					if (!resp.ok) break;

					const data = await resp.json();
					const locations = (data.locations ?? []) as Record<string, unknown>[];
					for (const loc of locations) {
						const mapped = this.gbpToLocation(loc);
						results.push({
							...mapped,
							externalId: (loc.name as string) ?? ''
						});
					}
					pageToken = data.nextPageToken as string | undefined;
				} catch {
					break;
				}
			} while (pageToken);
		}

		return results;
	}

	/**
	 * Upload a photo to a GBP location via the My Business Media API.
	 * Docs: https://developers.google.com/my-business/reference/businessinformation/rest/v1/accounts.locations.media/create
	 *
	 * GBP fetches the photo from a public URL; it does NOT accept binary uploads.
	 * We pass the presigned MinIO URL as the `sourceUrl`.
	 */
	async uploadMedia(
		externalId: string,
		media: AdapterMedia,
		credentials: AdapterCredentials
	): Promise<MediaUploadResult> {
		if (!credentials.accessToken) {
			return { success: false, error: 'No access token available' };
		}

		// media.category is already a valid GBP LocationAssociation.category value
		const category = media.category;

		try {
			const response = await fetch(
				`${GBP_INFO_URL}/${externalId}/media`,
				{
					method: 'POST',
					headers: {
						Authorization: `Bearer ${credentials.accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({
						mediaFormat: 'PHOTO',
						locationAssociation: { category },
						sourceUrl: media.sourceUrl,
						description: media.altText
					})
				}
			);

			if (!response.ok) {
				const errorText = await response.text();
				console.error('[google] uploadMedia error:', errorText);
				return { success: false, error: `GBP API error ${response.status}` };
			}

			const data = await response.json() as { name?: string };
			return { success: true, externalId: data.name };
		} catch (err) {
			console.error('[google] uploadMedia network error:', err);
			return { success: false, error: 'Network error uploading media' };
		}
	}

	/**
	 * Delete a photo from GBP by its platform-native media resource name.
	 * API: DELETE {GBP_INFO_URL}/{mediaName}
	 * mediaExternalId format: "locations/{id}/media/{id}"
	 */
	async deleteMedia(
		mediaExternalId: string,
		credentials: AdapterCredentials
	): Promise<MediaDeleteResult> {
		if (!credentials.accessToken) {
			return { success: false, error: 'No access token available' };
		}

		try {
			const response = await fetch(`${GBP_INFO_URL}/${mediaExternalId}`, {
				method: 'DELETE',
				headers: { Authorization: `Bearer ${credentials.accessToken}` }
			});

			if (!response.ok && response.status !== 404) {
				const errorText = await response.text();
				console.error('[google] deleteMedia error:', errorText);
				return { success: false, error: `GBP API error ${response.status}` };
			}

			return { success: true };
		} catch (err) {
			console.error('[google] deleteMedia network error:', err);
			return { success: false, error: 'Network error deleting media' };
		}
	}

	// ─── Q&A ──────────────────────────────────────────────────────────────────

	/**
	 * Validate that an externalId matches the expected GBP question resource pattern.
	 * Pattern: accounts/{id}/locations/{id}/questions/{id}
	 * Each segment must be non-empty and must not contain slashes or whitespace.
	 */
	private isValidQuestionId(externalId: string): boolean {
		return /^accounts\/[^/\s]+\/locations\/[^/\s]+\/questions\/[^/\s]+$/.test(externalId);
	}

	/**
	 * Validate that an externalId matches the expected GBP answer resource pattern.
	 * Pattern: accounts/{id}/locations/{id}/questions/{id}/answers/{id}
	 * Each segment must be non-empty and must not contain slashes or whitespace.
	 */
	private isValidAnswerId(externalId: string): boolean {
		return /^accounts\/[^/\s]+\/locations\/[^/\s]+\/questions\/[^/\s]+\/answers\/[^/\s]+$/.test(externalId);
	}

	/**
	 * Fetch all questions (and their top answers) for a GBP location.
	 * Paginates through all pages.
	 *
	 * API: GET https://mybusiness.googleapis.com/v4/{locationName}/questions
	 * Docs: https://developers.google.com/my-business/reference/rest/v4/accounts.locations.questions/list
	 */
	async fetchQuestions(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterQuestion[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		const results: AdapterQuestion[] = [];
		let pageToken: string | undefined;

		do {
			const url = new URL(
				`https://mybusiness.googleapis.com/v4/${externalId}/questions`
			);
			url.searchParams.set('pageSize', '100');
			// Return up to 5 top answers inline per question (API max)
			url.searchParams.set('answersPerQuestion', '5');
			if (pageToken) url.searchParams.set('pageToken', pageToken);

			try {
				const resp = await fetch(url.toString(), {
					headers: { Authorization: `Bearer ${accessToken}` }
				});
				if (!resp.ok) break;

				const data = await resp.json();
				const questions = (data.questions ?? []) as Record<string, unknown>[];
				for (const q of questions) {
					results.push(this.gbpToQuestion(q));
				}
				pageToken = data.nextPageToken as string | undefined;
			} catch {
				break;
			}
		} while (pageToken);

		return results;
	}

	/**
	 * Post the business owner's answer to a question.
	 * Each location can have at most one owner answer per question.
	 *
	 * API: POST https://mybusiness.googleapis.com/v4/{questionName}/answers/
	 */
	async answerQuestion(
		questionExternalId: string,
		text: string,
		credentials: AdapterCredentials
	): Promise<QuestionAnswerResult> {
		if (!this.isValidQuestionId(questionExternalId)) {
			return { success: false, error: 'Invalid resource ID' };
		}
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${questionExternalId}/answers/`,
				{
					method: 'POST',
					headers: {
						Authorization: `Bearer ${accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ answer: { text } })
				}
			);
			if (!resp.ok) {
				const err = await resp.text();
				return { success: false, error: `GBP answer failed: ${resp.status} ${err}` };
			}
			const data = await resp.json() as { name?: string };
			return { success: true, externalId: data.name };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	/**
	 * Update an existing owner answer on a question.
	 * Uses PATCH on the specific answer resource.
	 *
	 * API: PATCH https://mybusiness.googleapis.com/v4/{answerName}
	 */
	async updateAnswer(
		answerExternalId: string,
		text: string,
		credentials: AdapterCredentials
	): Promise<QuestionAnswerResult> {
		if (!this.isValidAnswerId(answerExternalId)) {
			return { success: false, error: 'Invalid resource ID' };
		}
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${answerExternalId}`,
				{
					method: 'PATCH',
					headers: {
						Authorization: `Bearer ${accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ answer: { text } })
				}
			);
			if (!resp.ok) {
				const err = await resp.text();
				return { success: false, error: `GBP update answer failed: ${resp.status} ${err}` };
			}
			return { success: true, externalId: answerExternalId };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	/**
	 * Delete the owner answer from a question.
	 *
	 * API: DELETE https://mybusiness.googleapis.com/v4/{answerName}
	 */
	async deleteAnswer(
		answerExternalId: string,
		credentials: AdapterCredentials
	): Promise<QuestionAnswerResult> {
		if (!this.isValidAnswerId(answerExternalId)) {
			return { success: false, error: 'Invalid resource ID' };
		}
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(
				`https://mybusiness.googleapis.com/v4/${answerExternalId}`,
				{
					method: 'DELETE',
					headers: { Authorization: `Bearer ${accessToken}` }
				}
			);
			if (!resp.ok && resp.status !== 404) {
				const err = await resp.text();
				return { success: false, error: `GBP delete answer failed: ${resp.status} ${err}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	// ─── Q&A mapping ─────────────────────────────────────────────────────────

	private gbpToQuestion(q: Record<string, unknown>): AdapterQuestion {
		const author = q.author as Record<string, string> | undefined;
		const topAnswersRaw = (q.topAnswers ?? []) as Record<string, unknown>[];
		return {
			externalId: q.name as string,
			author: {
				displayName: author?.displayName,
				profilePhotoUrl: author?.profilePhotoUrl,
				type: (author?.type as 'MERCHANT' | 'REGULAR_USER') ?? 'REGULAR_USER'
			},
			upvoteCount: (q.upvoteCount as number) ?? 0,
			text: q.text as string,
			totalAnswerCount: (q.totalAnswerCount as number) ?? 0,
			topAnswers: topAnswersRaw.map((a) => this.gbpToAnswer(a)),
			createdAt: q.createTime ? new Date(q.createTime as string) : undefined,
			updatedAt: q.updateTime ? new Date(q.updateTime as string) : undefined
		};
	}

	private gbpToAnswer(a: Record<string, unknown>): AdapterAnswer {
		const author = a.author as Record<string, string> | undefined;
		return {
			externalId: a.name as string,
			author: {
				displayName: author?.displayName,
				profilePhotoUrl: author?.profilePhotoUrl,
				type: (author?.type as 'MERCHANT' | 'REGULAR_USER') ?? 'REGULAR_USER'
			},
			upvoteCount: (a.upvoteCount as number) ?? 0,
			text: a.text as string,
			createdAt: a.createTime ? new Date(a.createTime as string) : undefined,
			updatedAt: a.updateTime ? new Date(a.updateTime as string) : undefined
		};
	}

	// ─── Performance Insights ────────────────────────────────────────────────────

	/**
	 * Fetch daily performance metrics for a GBP location using the Business Profile
	 * Performance API v1 (fetchMultiDailyMetricsTimeSeries).
	 *
	 * Docs: https://developers.google.com/my-business/reference/businessprofileperformance/rest/v1/locations/fetchMultiDailyMetricsTimeSeries
	 *
	 * @param externalId  GBP location resource name, e.g. "locations/12345678901234567"
	 * @param credentials Decrypted OAuth credentials
	 * @param startDate   ISO date string "YYYY-MM-DD" (inclusive)
	 * @param endDate     ISO date string "YYYY-MM-DD" (inclusive)
	 * @returns Array of daily metric rows
	 */
	async fetchInsights(
		externalId: string,
		credentials: AdapterCredentials,
		startDate: string,
		endDate: string
	): Promise<GbpDailyMetric[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		// The performance API expects the bare location name (not the full resource path)
		// externalId may be "accounts/123/locations/456" or "locations/456"
		const locationName = externalId.startsWith('locations/')
			? externalId
			: externalId.replace(/^.*\/(locations\/.+)$/, '$1');

		const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
		const [endYear, endMonth, endDay] = endDate.split('-').map(Number);

		const metrics = [
			'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
			'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
			'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
			'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
			'WEBSITE_CLICKS',
			'CALL_CLICKS',
			'BUSINESS_DIRECTION_REQUESTS'
		];

		// Build query string — the API accepts repeated dailyMetric params
		const params = new URLSearchParams();
		for (const m of metrics) params.append('dailyMetrics', m);
		params.set('dailyRange.start_date.year', String(startYear));
		params.set('dailyRange.start_date.month', String(startMonth));
		params.set('dailyRange.start_date.day', String(startDay));
		params.set('dailyRange.end_date.year', String(endYear));
		params.set('dailyRange.end_date.month', String(endMonth));
		params.set('dailyRange.end_date.day', String(endDay));

		try {
			const resp = await fetch(
				`${GBP_PERFORMANCE_URL}/${locationName}:fetchMultiDailyMetricsTimeSeries?${params}`,
				{ headers: { Authorization: `Bearer ${accessToken}` } }
			);

			if (!resp.ok) {
				const err = await resp.text();
				console.error('[google] fetchInsights error:', resp.status, err);
				return [];
			}

			const data = await resp.json() as GbpMultiDailyMetricsResponse;
			return aggregateGbpMetrics(data);
		} catch (err) {
			console.error('[google] fetchInsights network error:', err);
			return [];
		}
	}
}

// ─── GBP Performance API types & helpers ─────────────────────────────────────

interface GbpDateValue {
	date: { year: number; month: number; day: number };
	value: string; // API returns numeric strings
}

interface GbpDailyTimeSeries {
	dailyMetric: string;
	dailySubEntityType?: unknown;
	timeSeries: { datedValues: GbpDateValue[] };
}

interface GbpMultiDailyMetricsResponse {
	multiDailyMetricTimeSeries?: Array<{
		dailyMetricTimeSeries: GbpDailyTimeSeries[];
	}>;
}

export interface GbpDailyMetric {
	date: string; // "YYYY-MM-DD"
	impressions: number;
	websiteClicks: number;
	callClicks: number;
	directionRequests: number;
}

/**
 * Aggregate the raw per-metric time-series response into per-day totals.
 */
function aggregateGbpMetrics(data: GbpMultiDailyMetricsResponse): GbpDailyMetric[] {
	const byDate = new Map<string, GbpDailyMetric>();

	const ensure = (dateStr: string): GbpDailyMetric => {
		if (!byDate.has(dateStr)) {
			byDate.set(dateStr, { date: dateStr, impressions: 0, websiteClicks: 0, callClicks: 0, directionRequests: 0 });
		}
		return byDate.get(dateStr)!;
	};

	for (const group of data.multiDailyMetricTimeSeries ?? []) {
		for (const series of group.dailyMetricTimeSeries ?? []) {
			const { dailyMetric, timeSeries } = series;
			for (const dv of timeSeries?.datedValues ?? []) {
				const { year, month, day } = dv.date;
				const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
				const row = ensure(dateStr);
				const val = parseInt(dv.value ?? '0', 10) || 0;

				if (
					dailyMetric === 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_MOBILE_MAPS' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'
				) {
					row.impressions += val;
				} else if (dailyMetric === 'WEBSITE_CLICKS') {
					row.websiteClicks += val;
				} else if (dailyMetric === 'CALL_CLICKS') {
					row.callClicks += val;
				} else if (dailyMetric === 'BUSINESS_DIRECTION_REQUESTS') {
					row.directionRequests += val;
				}
			}
		}
	}

	return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** Singleton — instantiated lazily to defer env-var check to first use */
let _instance: GoogleAdapter | null = null;
export function getGoogleAdapter(): GoogleAdapter {
	if (!_instance) _instance = new GoogleAdapter();
	return _instance;
}
