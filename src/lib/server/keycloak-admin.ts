/**
 * Keycloak Admin REST API client.
 *
 * Uses the master-realm admin credentials (KEYCLOAK_ADMIN + KEYCLOAK_ADMIN_PASSWORD)
 * to obtain a short-lived token and call the Admin API.
 *
 * The token is cached and refreshed automatically on expiry.
 * All operations are scoped to KEYCLOAK_REALM.
 *
 * The client is designed to be injectable/mockable for testing via the
 * `createKeycloakAdminClient` factory.
 */

export interface KeycloakAdminUser {
	id: string;
	username: string;
	email: string;
	firstName?: string;
	lastName?: string;
	enabled: boolean;
	emailVerified: boolean;
	createdTimestamp?: number;
	attributes?: Record<string, string[]>;
	realmRoles?: string[];
}

export interface KeycloakAdminClientConfig {
	keycloakUrl: string;
	realm: string;
	adminUsername: string;
	adminPassword: string;
}

export interface KeycloakAdminClient {
	listUsers(params?: { search?: string; max?: number; first?: number }): Promise<KeycloakAdminUser[]>;
	getUserById(userId: string): Promise<KeycloakAdminUser | null>;
	getUserByEmail(email: string): Promise<KeycloakAdminUser | null>;
	createUser(user: {
		email: string;
		firstName?: string;
		lastName?: string;
		enabled?: boolean;
	}): Promise<string>;
	updateUser(
		userId: string,
		updates: { email?: string; firstName?: string; lastName?: string }
	): Promise<void>;
	enableUser(userId: string): Promise<void>;
	disableUser(userId: string): Promise<void>;
	deleteUser(userId: string): Promise<void>;
	/** Send an email asking the user to set their password (invitation flow). */
	sendRequiredActions(userId: string, actions: string[]): Promise<void>;
	getUserRealmRoles(userId: string): Promise<string[]>;
	assignRealmRole(userId: string, roleName: string): Promise<void>;
	removeRealmRole(userId: string, roleName: string): Promise<void>;
}

interface TokenCache {
	token: string;
	expiresAt: number;
}

export function createKeycloakAdminClient(config: KeycloakAdminClientConfig): KeycloakAdminClient {
	const { keycloakUrl, realm, adminUsername, adminPassword } = config;
	const base = keycloakUrl.replace(/\/$/, '');

	let _tokenCache: TokenCache | null = null;

	async function getAdminToken(): Promise<string> {
		const now = Date.now();
		// Refresh 30 s before actual expiry
		if (_tokenCache && _tokenCache.expiresAt - 30_000 > now) {
			return _tokenCache.token;
		}

		const res = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'password',
				client_id: 'admin-cli',
				username: adminUsername,
				password: adminPassword
			}),
			signal: AbortSignal.timeout(8_000)
		});

		if (!res.ok) {
			const text = await res.text().catch(() => '');
			throw new Error(`Keycloak admin auth failed (${res.status}): ${text}`);
		}

		const data = (await res.json()) as { access_token: string; expires_in: number };
		_tokenCache = {
			token: data.access_token,
			expiresAt: now + data.expires_in * 1_000
		};
		return _tokenCache.token;
	}

	async function adminFetch(
		path: string,
		options: RequestInit = {}
	): Promise<Response> {
		const token = await getAdminToken();
		const url = `${base}/admin/realms/${realm}${path}`;
		const res = await fetch(url, {
			...options,
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${token}`,
				...(options.headers as Record<string, string> | undefined)
			},
			signal: options.signal ?? AbortSignal.timeout(8_000)
		});
		return res;
	}

	return {
		async listUsers(params = {}) {
			const qs = new URLSearchParams();
			if (params.search) qs.set('search', params.search);
			if (params.max !== undefined) qs.set('max', String(params.max));
			if (params.first !== undefined) qs.set('first', String(params.first));

			const res = await adminFetch(`/users?${qs.toString()}`);
			if (!res.ok) {
				throw new Error(`listUsers failed: ${res.status}`);
			}
			return res.json() as Promise<KeycloakAdminUser[]>;
		},

		async getUserById(userId) {
			const res = await adminFetch(`/users/${encodeURIComponent(userId)}`);
			if (res.status === 404) return null;
			if (!res.ok) throw new Error(`getUserById failed: ${res.status}`);
			return res.json() as Promise<KeycloakAdminUser>;
		},

		async getUserByEmail(email) {
			const qs = new URLSearchParams({ email, exact: 'true' });
			const res = await adminFetch(`/users?${qs.toString()}`);
			if (!res.ok) throw new Error(`getUserByEmail failed: ${res.status}`);
			const users = (await res.json()) as KeycloakAdminUser[];
			return users[0] ?? null;
		},

		async createUser(user) {
			const [firstName, ...rest] = (user.firstName ?? user.email.split('@')[0]).trim().split(' ');
			const lastName = user.lastName ?? rest.join(' ') ?? '';

			const res = await adminFetch('/users', {
				method: 'POST',
				body: JSON.stringify({
					username: user.email,
					email: user.email,
					firstName,
					lastName,
					enabled: user.enabled ?? true,
					emailVerified: false,
					requiredActions: ['UPDATE_PASSWORD', 'VERIFY_EMAIL']
				})
			});

			if (res.status === 409) {
				throw new Error('A user with this email already exists in Keycloak');
			}
			if (!res.ok) {
				const text = await res.text().catch(() => '');
				throw new Error(`createUser failed (${res.status}): ${text}`);
			}

			const location = res.headers.get('location') ?? '';
			const userId = location.split('/').pop() ?? '';
			if (!userId) throw new Error('User created but Keycloak did not return a user ID');
			return userId;
		},

		async updateUser(userId, updates) {
			const body: Record<string, unknown> = {};
			if (updates.email !== undefined) {
				body.email = updates.email;
				body.username = updates.email;
				// Require the user to re-verify the new address before it is trusted.
				body.emailVerified = false;
				body.requiredActions = ['VERIFY_EMAIL'];
			}
			if (updates.firstName !== undefined) body.firstName = updates.firstName;
			if (updates.lastName !== undefined) body.lastName = updates.lastName;

			const res = await adminFetch(`/users/${encodeURIComponent(userId)}`, {
				method: 'PUT',
				body: JSON.stringify(body)
			});
			if (!res.ok) throw new Error(`updateUser failed: ${res.status}`);
		},

		async enableUser(userId) {
			const res = await adminFetch(`/users/${encodeURIComponent(userId)}`, {
				method: 'PUT',
				body: JSON.stringify({ enabled: true })
			});
			if (!res.ok) throw new Error(`enableUser failed: ${res.status}`);
		},

		async disableUser(userId) {
			const res = await adminFetch(`/users/${encodeURIComponent(userId)}`, {
				method: 'PUT',
				body: JSON.stringify({ enabled: false })
			});
			if (!res.ok) throw new Error(`disableUser failed: ${res.status}`);
		},

		async deleteUser(userId) {
			const res = await adminFetch(`/users/${encodeURIComponent(userId)}`, {
				method: 'DELETE'
			});
			if (res.status === 404) return; // already gone
			if (!res.ok) throw new Error(`deleteUser failed: ${res.status}`);
		},

		async sendRequiredActions(userId, actions) {
			const res = await adminFetch(
				`/users/${encodeURIComponent(userId)}/execute-actions-email`,
				{
					method: 'PUT',
					body: JSON.stringify(actions)
				}
			);
			if (!res.ok) {
				const text = await res.text().catch(() => '');
				throw new Error(`sendRequiredActions failed (${res.status}): ${text}`);
			}
		},

		async getUserRealmRoles(userId) {
			const res = await adminFetch(
				`/users/${encodeURIComponent(userId)}/role-mappings/realm`
			);
			if (!res.ok) throw new Error(`getUserRealmRoles failed: ${res.status}`);
			const roles = (await res.json()) as Array<{ name: string }>;
			return roles.map((r) => r.name);
		},

		async assignRealmRole(userId, roleName) {
			// Resolve role representation
			const roleRes = await adminFetch(
				`/roles/${encodeURIComponent(roleName)}`
			);
			if (!roleRes.ok) throw new Error(`Role ${roleName} not found in Keycloak`);
			const role = await roleRes.json();

			const res = await adminFetch(
				`/users/${encodeURIComponent(userId)}/role-mappings/realm`,
				{ method: 'POST', body: JSON.stringify([role]) }
			);
			if (!res.ok) throw new Error(`assignRealmRole failed: ${res.status}`);
		},

		async removeRealmRole(userId, roleName) {
			const roleRes = await adminFetch(
				`/roles/${encodeURIComponent(roleName)}`
			);
			if (!roleRes.ok) return; // role doesn't exist — nothing to remove

			const role = await roleRes.json();
			const res = await adminFetch(
				`/users/${encodeURIComponent(userId)}/role-mappings/realm`,
				{ method: 'DELETE', body: JSON.stringify([role]) }
			);
			if (!res.ok) throw new Error(`removeRealmRole failed: ${res.status}`);
		}
	};
}

/**
 * Singleton instance built from environment variables.
 * Throws at call time if required vars are missing.
 */
let _client: KeycloakAdminClient | undefined;

export function getKeycloakAdminClient(): KeycloakAdminClient {
	if (!_client) {
		const keycloakUrl = process.env.KEYCLOAK_URL;
		const realm = process.env.KEYCLOAK_REALM;
		const adminUsername = process.env.KEYCLOAK_ADMIN;
		const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD;

		if (!keycloakUrl || !realm || !adminUsername || !adminPassword) {
			throw new Error(
				'Keycloak admin client requires KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_ADMIN, and KEYCLOAK_ADMIN_PASSWORD'
			);
		}

		_client = createKeycloakAdminClient({ keycloakUrl, realm, adminUsername, adminPassword });
	}
	return _client;
}

/** Reset singleton — useful in tests. */
export function resetKeycloakAdminClient(): void {
	_client = undefined;
}
