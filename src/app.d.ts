// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			// Populated by Keycloak JWT middleware (EAS-7)
			// null when no valid session is present
			user: {
				id: string; // users.id (internal UUID)
				accountId: string; // accounts.id (tenant scope)
				keycloakId: string; // Keycloak subject claim
				email: string;
				role: 'owner' | 'admin' | 'editor' | 'viewer';
			} | null;
		}
		// interface Locals {} (replaced above)
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
