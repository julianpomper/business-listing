// Shared TypeScript types for the application

export interface Business {
	id: string;
	name: string;
	description?: string;
	createdAt: Date;
	updatedAt: Date;
}

export interface Location {
	id: string;
	businessId: string;
	name: string;
	address: string;
	city: string;
	country: string;
	createdAt: Date;
	updatedAt: Date;
}

export interface Listing {
	id: string;
	locationId: string;
	platform: string;
	externalId?: string;
	status: 'pending' | 'active' | 'error';
	lastSyncedAt?: Date;
	createdAt: Date;
	updatedAt: Date;
}
