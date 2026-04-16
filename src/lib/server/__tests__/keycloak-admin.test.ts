/**
 * Unit tests for the Keycloak Admin API client.
 *
 * All HTTP calls are intercepted with vi.fn() mocks on globalThis.fetch.
 * No real Keycloak instance is needed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	createKeycloakAdminClient,
	resetKeycloakAdminClient,
	getKeycloakAdminClient
} from '../keycloak-admin.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BASE = 'http://kc.test';
const REALM = 'myrealm';
const ADMIN_TOKEN = 'admin-token-xyz';

function mockFetch(...handlers: Array<(url: string, init: RequestInit) => Response | null>) {
	let callIndex = 0;
	return vi.fn(async (url: string, init: RequestInit = {}) => {
		const handler = handlers[callIndex++] ?? handlers[handlers.length - 1];
		const res = handler(url, init);
		if (res === null) throw new Error(`Unexpected fetch call: ${url}`);
		return res;
	});
}

function tokenResponse() {
	return new Response(
		JSON.stringify({ access_token: ADMIN_TOKEN, expires_in: 300 }),
		{ status: 200, headers: { 'Content-Type': 'application/json' } }
	);
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

function emptyResponse(status = 204) {
	return new Response(null, { status });
}

const config = {
	keycloakUrl: BASE,
	realm: REALM,
	adminUsername: 'admin',
	adminPassword: 'secret'
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('createKeycloakAdminClient', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		resetKeycloakAdminClient();
	});

	describe('listUsers', () => {
		it('fetches an admin token then lists users', async () => {
			const kcUsers = [
				{ id: 'u1', username: 'a@x.com', email: 'a@x.com', enabled: true, emailVerified: true }
			];

			const fetch = mockFetch(
				() => tokenResponse(),
				() => jsonResponse(kcUsers)
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			const result = await client.listUsers();

			expect(result).toEqual(kcUsers);
			expect(fetch).toHaveBeenCalledTimes(2);

			// First call: token endpoint
			expect(fetch.mock.calls[0][0]).toContain('/realms/master/protocol/openid-connect/token');
			// Second call: users endpoint
			expect(fetch.mock.calls[1][0]).toContain(`/admin/realms/${REALM}/users`);
		});

		it('passes search query param when provided', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(url) => {
					expect(url).toContain('search=alice');
					return jsonResponse([]);
				}
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			await client.listUsers({ search: 'alice' });
		});

		it('caches the admin token for subsequent calls', async () => {
			const fetch = mockFetch(
				() => tokenResponse(), // only one token request
				() => jsonResponse([]),
				() => jsonResponse([])
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			await client.listUsers();
			await client.listUsers();

			// Token fetched once, two user list calls
			expect(fetch).toHaveBeenCalledTimes(3);
			const tokenCalls = fetch.mock.calls.filter((c) =>
				(c[0] as string).includes('openid-connect/token')
			);
			expect(tokenCalls).toHaveLength(1);
		});

		it('throws on non-OK response', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() => new Response('Forbidden', { status: 403 })
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			await expect(client.listUsers()).rejects.toThrow('listUsers failed: 403');
		});
	});

	describe('getUserById', () => {
		it('returns null for 404', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() => new Response('Not Found', { status: 404 })
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			const result = await client.getUserById('missing-id');
			expect(result).toBeNull();
		});

		it('returns the user on success', async () => {
			const kcUser = { id: 'u1', username: 'a@x.com', email: 'a@x.com', enabled: true, emailVerified: true };
			const fetch = mockFetch(
				() => tokenResponse(),
				() => jsonResponse(kcUser)
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			const result = await client.getUserById('u1');
			expect(result).toEqual(kcUser);
		});
	});

	describe('getUserByEmail', () => {
		it('returns first matching user', async () => {
			const kcUser = { id: 'u2', email: 'b@x.com', username: 'b@x.com', enabled: true, emailVerified: false };
			const fetch = mockFetch(
				() => tokenResponse(),
				(url) => {
					expect(url).toContain('exact=true');
					return jsonResponse([kcUser]);
				}
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			const result = await client.getUserByEmail('b@x.com');
			expect(result).toEqual(kcUser);
		});

		it('returns null when no match', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() => jsonResponse([])
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			expect(await client.getUserByEmail('unknown@x.com')).toBeNull();
		});
	});

	describe('createUser', () => {
		it('returns the new user ID from Location header', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() =>
					new Response(null, {
						status: 201,
						headers: { location: `${BASE}/admin/realms/${REALM}/users/new-uid-123` }
					})
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			const id = await client.createUser({ email: 'new@x.com' });
			expect(id).toBe('new-uid-123');
		});

		it('throws on 409 conflict', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() => new Response(null, { status: 409 })
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			await expect(client.createUser({ email: 'dup@x.com' })).rejects.toThrow('already exists');
		});
	});

	describe('updateUser', () => {
		it('sends PUT request with correct fields', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(url, init) => {
					expect(url).toContain('/users/uid-1');
					const body = JSON.parse(init.body as string);
					expect(body.email).toBe('updated@x.com');
					expect(body.firstName).toBe('Jane');
					return emptyResponse();
				}
			);
			vi.stubGlobal('fetch', fetch);

			const client = createKeycloakAdminClient(config);
			await client.updateUser('uid-1', { email: 'updated@x.com', firstName: 'Jane' });
		});
	});

	describe('enableUser / disableUser', () => {
		it('enableUser sends enabled: true', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(_, init) => {
					const body = JSON.parse(init.body as string);
					expect(body.enabled).toBe(true);
					return emptyResponse();
				}
			);
			vi.stubGlobal('fetch', fetch);
			await createKeycloakAdminClient(config).enableUser('uid-1');
		});

		it('disableUser sends enabled: false', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(_, init) => {
					const body = JSON.parse(init.body as string);
					expect(body.enabled).toBe(false);
					return emptyResponse();
				}
			);
			vi.stubGlobal('fetch', fetch);
			await createKeycloakAdminClient(config).disableUser('uid-1');
		});
	});

	describe('deleteUser', () => {
		it('sends DELETE request', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(url, init) => {
					expect((init.method as string).toUpperCase()).toBe('DELETE');
					expect(url).toContain('/users/uid-1');
					return emptyResponse();
				}
			);
			vi.stubGlobal('fetch', fetch);
			await createKeycloakAdminClient(config).deleteUser('uid-1');
		});

		it('does not throw on 404', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				() => new Response(null, { status: 404 })
			);
			vi.stubGlobal('fetch', fetch);
			await expect(createKeycloakAdminClient(config).deleteUser('gone')).resolves.toBeUndefined();
		});
	});

	describe('sendRequiredActions', () => {
		it('calls execute-actions-email endpoint', async () => {
			const fetch = mockFetch(
				() => tokenResponse(),
				(url, init) => {
					expect(url).toContain('execute-actions-email');
					const body = JSON.parse(init.body as string);
					expect(body).toContain('UPDATE_PASSWORD');
					return emptyResponse();
				}
			);
			vi.stubGlobal('fetch', fetch);
			await createKeycloakAdminClient(config).sendRequiredActions('uid-1', ['UPDATE_PASSWORD', 'VERIFY_EMAIL']);
		});
	});

	describe('getKeycloakAdminClient singleton', () => {
		beforeEach(() => {
			resetKeycloakAdminClient();
		});

		it('throws if required env vars are missing', () => {
			const orig = { ...process.env };
			delete process.env.KEYCLOAK_URL;
			expect(() => getKeycloakAdminClient()).toThrow(/KEYCLOAK_URL/);
			Object.assign(process.env, orig);
		});

		it('returns the same instance on repeated calls', () => {
			process.env.KEYCLOAK_URL = BASE;
			process.env.KEYCLOAK_REALM = REALM;
			process.env.KEYCLOAK_ADMIN = 'admin';
			process.env.KEYCLOAK_ADMIN_PASSWORD = 'secret';

			const a = getKeycloakAdminClient();
			const b = getKeycloakAdminClient();
			expect(a).toBe(b);
		});
	});
});
