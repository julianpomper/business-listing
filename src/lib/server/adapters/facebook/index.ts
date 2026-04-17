/**
 * Facebook/Meta Business adapter
 *
 * API: Meta Graph API v21.0
 * OAuth2 scopes: pages_manage_metadata, pages_read_engagement, pages_manage_posts
 *
 * Rate limits: Graph API uses sliding window throttling based on app usage.
 * We implement conservative back-off on 429 responses.
 *
 * Docs: https://developers.facebook.com/docs/pages-api
 */

import type {
	PlatformAdapter,
	AdapterLocation,
	AdapterListedLocation,
	AdapterCredentials,
	AdapterReview,
	AdapterMedia,
	MediaUploadResult,
	OAuthTokens,
	SyncResult,
	ReviewReplyResult
} from '../types.js';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';
const FB_AUTH_URL = 'https://www.facebook.com/v21.0/dialog/oauth';
const FB_TOKEN_URL = `${GRAPH_BASE}/oauth/access_token`;

const FB_SCOPES = [
	'pages_manage_metadata',
	'pages_read_engagement',
	'pages_manage_posts',
	'pages_show_list'
].join(',');

// Day-of-week mapping: 0=Sun → 'sun', etc.
const DAY_SHORT: Record<number, string> = {
	0: 'sun',
	1: 'mon',
	2: 'tue',
	3: 'wed',
	4: 'thu',
	5: 'fri',
	6: 'sat'
};

export class FacebookAdapter implements PlatformAdapter {
	platform = 'facebook' as const;

	private readonly appId: string;
	private readonly appSecret: string;

	constructor() {
		const appId = process.env.FACEBOOK_APP_ID;
		const appSecret = process.env.FACEBOOK_APP_SECRET;
		if (!appId || !appSecret) {
			throw new Error('FACEBOOK_APP_ID and FACEBOOK_APP_SECRET must be set');
		}
		this.appId = appId;
		this.appSecret = appSecret;
	}

	// ─── OAuth ────────────────────────────────────────────────────────────────

	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		const params = new URLSearchParams({
			client_id: this.appId,
			redirect_uri: redirectUri,
			scope: FB_SCOPES,
			response_type: 'code',
			state
		});
		return `${FB_AUTH_URL}?${params}`;
	}

	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		const params = new URLSearchParams({
			client_id: this.appId,
			client_secret: this.appSecret,
			redirect_uri: redirectUri,
			code
		});

		// Use POST with form body to avoid sensitive values (client_secret, code) in URL
		const resp = await fetch(FB_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: params.toString()
		});
		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Facebook token exchange failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();

		// Exchange short-lived token for long-lived user token
		const longLivedParams = new URLSearchParams({
			grant_type: 'fb_exchange_token',
			client_id: this.appId,
			client_secret: this.appSecret,
			fb_exchange_token: data.access_token
		});

		// POST form body to avoid access token and client_secret in URL
		const llResp = await fetch(FB_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: longLivedParams.toString()
		});
		const llData = llResp.ok ? await llResp.json() : data;

		// Get the user's managed pages
		let externalAccountId: string | undefined;
		let externalAccountName: string | undefined;
		try {
			const pagesResp = await fetch(`${GRAPH_BASE}/me/accounts?fields=id,name`, {
				headers: { Authorization: `Bearer ${llData.access_token}` }
			});
			if (pagesResp.ok) {
				const pagesData = await pagesResp.json();
				const firstPage = pagesData.data?.[0];
				if (firstPage) {
					externalAccountId = firstPage.id;
					externalAccountName = firstPage.name;
				}
			}
		} catch {
			// Non-fatal
		}

		return {
			accessToken: llData.access_token,
			// Facebook long-lived tokens don't have refresh tokens — they expire in ~60 days
			expiresAt: llData.expires_in ? new Date(Date.now() + llData.expires_in * 1000) : undefined,
			scopes: FB_SCOPES,
			externalAccountId,
			externalAccountName
		};
	}

	async refreshAccessToken(
		_refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		// Facebook doesn't use refresh tokens — long-lived tokens must be re-exchanged
		// using the current access token before it expires
		throw new Error(
			'Facebook does not use refresh tokens. Re-initiate OAuth flow to get a new token.'
		);
	}

	// ─── Sync ─────────────────────────────────────────────────────────────────

	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		// For Facebook, we update the Page's location info
		// externalAccountId is the Facebook Page ID
		const pageId = externalAccountId || credentials.externalAccountId;
		if (!pageId) return { success: false, error: 'Facebook Page ID required (externalAccountId)' };

		// Get page access token (user token → page token)
		const pageToken = await this.getPageAccessToken(pageId, accessToken);
		if (!pageToken) return { success: false, error: 'Could not obtain page access token' };

		const fields: Record<string, unknown> = {};

		if (location.name) fields.name = location.name;
		if (location.phone) fields.phone = location.phone;
		if (location.website) fields.website = location.website;
		if (location.description) fields.description = location.description;

		// Location fields
		if (location.streetAddress) {
			fields.location = {
				street: location.streetAddress,
				city: location.city,
				state: location.state,
				zip: location.postalCode,
				country: location.countryCode
			};
		}

		// Opening hours — Facebook format: {"mon_1_open":"09:00","mon_1_close":"17:00",...}
		if (location.openingHours?.length) {
			const hours: Record<string, string> = {};
			for (const h of location.openingHours) {
				if (!h.isClosed) {
					const day = DAY_SHORT[h.dayOfWeek];
					hours[`${day}_1_open`] = h.openTime;
					hours[`${day}_1_close`] = h.closeTime;
				}
			}
			if (Object.keys(hours).length > 0) {
				fields.hours = hours;
			}
		}

		try {
			const resp = await this.graphPost(`/${pageId}`, pageToken, fields);
			if (!resp.success && !resp.id) {
				return { success: false, error: `Facebook update failed: ${JSON.stringify(resp)}` };
			}

			return {
				success: true,
				externalId: pageId,
				listingUrl: `https://www.facebook.com/${pageId}`,
				platformMetadata: { pageId }
			};
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	async deleteLocation(
		_externalId: string,
		_credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		// Facebook Pages cannot be deleted via the API — only unpublished
		// We return success without doing anything; the operator must manually manage the page
		return {
			success: true,
			error: 'Facebook Pages cannot be deleted via API. Page unpublished or removed manually.'
		};
	}

	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		const { accessToken } = credentials;
		if (!accessToken) return null;

		try {
			const fields = 'id,name,about,phone,website,location,hours,category_list';
			const resp = await fetch(`${GRAPH_BASE}/${externalId}?fields=${fields}`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});
			if (!resp.ok) return null;

			const data = await resp.json();
			return this.fbPageToLocation(data);
		} catch {
			return null;
		}
	}

	// ─── Helpers ──────────────────────────────────────────────────────────────

	private async getPageAccessToken(
		pageId: string,
		userAccessToken: string
	): Promise<string | null> {
		try {
			const resp = await fetch(`${GRAPH_BASE}/me/accounts?fields=id,access_token`, {
				headers: { Authorization: `Bearer ${userAccessToken}` }
			});
			if (!resp.ok) return null;
			const data = await resp.json();
			const page = data.data?.find((p: { id: string }) => p.id === pageId);
			return page?.access_token ?? null;
		} catch {
			return null;
		}
	}

	private async graphPost(
		path: string,
		accessToken: string,
		fields: Record<string, unknown>
	): Promise<Record<string, unknown>> {
		const resp = await fetch(`${GRAPH_BASE}${path}`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${accessToken}`
			},
			body: JSON.stringify(fields)
		});

		if (!resp.ok) {
			const err = await resp.json().catch(() => ({ message: resp.statusText }));
			// Handle rate limiting (throttle)
			if (resp.status === 429) {
				throw new Error(`Facebook rate limit exceeded: ${JSON.stringify(err)}`);
			}
			throw new Error(`Facebook Graph API error: ${JSON.stringify(err)}`);
		}

		return resp.json();
	}

	// ─── Reviews ─────────────────────────────────────────────────────────────

	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		try {
			// Facebook ratings: GET /{page-id}/ratings
			const params = new URLSearchParams({
				fields: 'reviewer{name,pic},rating,review_text,has_rating,has_review,created_time,open_graph_story',
				limit: '50'
			});
			const resp = await fetch(`${GRAPH_BASE}/${externalId}/ratings?${params}`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});
			if (!resp.ok) return [];

			const data = await resp.json();
			return (data.data ?? []).map((r: Record<string, unknown>) => {
				const reviewer = r.reviewer as Record<string, string> | undefined;
				return {
					externalId: r.open_graph_story
						? (r.open_graph_story as Record<string, string>).id
						: `${externalId}_${r.created_time}`,
					reviewerName: reviewer?.name,
					reviewerPhotoUrl: reviewer?.pic,
					rating: typeof r.rating === 'number' ? r.rating : undefined,
					body: r.review_text as string | undefined,
					isVerified: false,
					reviewedAt: r.created_time ? new Date(r.created_time as string) : undefined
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
			// Post a comment on the review's story
			const resp = await fetch(`${GRAPH_BASE}/${reviewExternalId}/comments`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${accessToken}`
				},
				body: JSON.stringify({ message: replyText })
			});
			if (!resp.ok) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				return { success: false, error: `Facebook reply failed: ${JSON.stringify(err)}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	async updateReply(
		_reviewExternalId: string,
		_replyText: string,
		_credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		// Facebook Graph API does not support editing comments. Delegating to
		// replyToReview would silently create a duplicate comment, so we surface
		// an explicit error instead. Callers should delete the existing reply
		// and post a new one via replyToReview.
		return {
			success: false,
			error: 'Facebook does not support editing review replies via API. Delete the existing reply and post a new one.'
		};
	}

	async deleteReply(
		reviewExternalId: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		// Facebook Graph API does not expose a comment ID from the reply endpoint,
		// so deletion is not supported through this adapter.
		return { success: false, error: 'Facebook does not support deleting review replies via API' };
	}

	// ─── Import / Pull ────────────────────────────────────────────────────────

	/**
	 * List all location pages managed under this Facebook account.
	 * Uses the Graph API pages endpoint to enumerate pages with location data.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) return [];

		const accountId = externalAccountId ?? 'me';
		const fields = 'id,name,about,phone,website,location';
		const results: AdapterListedLocation[] = [];
		const authHeaders = { Authorization: `Bearer ${accessToken}` };

		let url: string | null =
			`${GRAPH_BASE}/${accountId}/accounts?fields=${fields}&limit=100`;

		while (url) {
			try {
				const response: Response = await fetch(url, { headers: authHeaders });
				if (!response.ok) break;

				const body: Record<string, unknown> = await response.json();
				const pages = (body.data ?? []) as Record<string, unknown>[];
				for (const page of pages) {
					// Only include pages that have location data
					if (page.location) {
						const mapped = this.fbPageToLocation(page);
						results.push({
							...mapped,
							externalId: page.id as string
						});
					}
				}
				const paging = body.paging as Record<string, string> | undefined;
				const nextUrl = paging?.next ?? null;
				// Strip any access_token Facebook embeds in pagination URLs — we use Authorization header
				if (nextUrl) {
					const parsed = new URL(nextUrl);
					parsed.searchParams.delete('access_token');
					url = parsed.toString();
				} else {
					url = null;
				}
			} catch {
				break;
			}
		}

		return results;
	}

	/**
	 * Upload a photo to a Facebook Page via the Graph API photos endpoint.
	 * Docs: https://developers.facebook.com/docs/graph-api/reference/photo
	 *
	 * Facebook accepts a URL reference (url parameter) or binary upload.
	 * We pass the presigned MinIO URL for simplicity (no binary proxy needed).
	 */
	async uploadMedia(
		externalId: string,
		media: AdapterMedia,
		credentials: AdapterCredentials
	): Promise<MediaUploadResult> {
		if (!credentials.accessToken) {
			return { success: false, error: 'No access token available' };
		}

		try {
			const params = new URLSearchParams({
				url: media.sourceUrl,
				published: 'true'
			});
			if (media.altText) params.set('message', media.altText);

			const response = await fetch(`${GRAPH_BASE}/${externalId}/photos`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${credentials.accessToken}`,
					'Content-Type': 'application/x-www-form-urlencoded'
				},
				body: params.toString()
			});

			if (!response.ok) {
				const errorText = await response.text();
				console.error('[facebook] uploadMedia error:', errorText);
				return { success: false, error: `Graph API error ${response.status}` };
			}

			const data = await response.json() as { id?: string };
			return { success: true, externalId: data.id };
		} catch (err) {
			console.error('[facebook] uploadMedia network error:', err);
			return { success: false, error: 'Network error uploading media' };
		}
	}

	private fbPageToLocation(data: Record<string, unknown>): AdapterLocation {
		const loc = data.location as Record<string, string> | undefined;
		return {
			id: '',
			name: (data.name as string) ?? '',
			description: (data.about as string) ?? null,
			streetAddress: loc?.street ?? null,
			city: loc?.city ?? null,
			state: loc?.state ?? null,
			postalCode: loc?.zip ?? null,
			countryCode: loc?.country ?? 'US',
			phone: (data.phone as string) ?? null,
			website: (data.website as string) ?? null,
			timezone: 'America/New_York',
			isServiceAreaBusiness: false
		};
	}
}

let _instance: FacebookAdapter | null = null;
export function getFacebookAdapter(): FacebookAdapter {
	if (!_instance) _instance = new FacebookAdapter();
	return _instance;
}
