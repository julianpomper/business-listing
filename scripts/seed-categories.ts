/**
 * Seed script: Google Business Profile category taxonomy
 *
 * Loads a subset of canonical Google categories into the categories table.
 * Run: npm run db:seed
 *
 * In production, replace SEED_CATEGORIES with the full taxonomy from:
 * https://support.google.com/business/answer/3038177
 * (or parse the official taxonomy CSV from the Google My Business API)
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { categories } from '../src/lib/server/db/schema/index.js';
import 'dotenv/config';

if (!process.env.DATABASE_URL) {
	throw new Error('DATABASE_URL environment variable is required');
}

// Representative subset of Google Business Profile categories
// Format: { googleId, name, fullName, depth, sortOrder, facebookCategoryId?, yelpCategoryAlias? }
const SEED_CATEGORIES = [
	// Root categories (depth 0)
	{
		googleId: 'gcid:food',
		name: 'Food',
		fullName: 'Food',
		depth: 0,
		sortOrder: 1
	},
	{
		googleId: 'gcid:retail',
		name: 'Retail',
		fullName: 'Retail',
		depth: 0,
		sortOrder: 2
	},
	{
		googleId: 'gcid:health',
		name: 'Health',
		fullName: 'Health',
		depth: 0,
		sortOrder: 3
	},
	{
		googleId: 'gcid:professional_services',
		name: 'Professional Services',
		fullName: 'Professional Services',
		depth: 0,
		sortOrder: 4
	},
	{
		googleId: 'gcid:travel_transportation',
		name: 'Travel & Transportation',
		fullName: 'Travel & Transportation',
		depth: 0,
		sortOrder: 5
	},
	// Food sub-categories (depth 1)
	{
		googleId: 'gcid:restaurant',
		name: 'Restaurant',
		fullName: 'Food > Restaurant',
		depth: 1,
		sortOrder: 10,
		facebookCategoryId: '2200',
		yelpCategoryAlias: 'restaurants'
	},
	{
		googleId: 'gcid:cafe',
		name: 'Cafe',
		fullName: 'Food > Cafe',
		depth: 1,
		sortOrder: 11,
		facebookCategoryId: '2243',
		yelpCategoryAlias: 'cafes'
	},
	{
		googleId: 'gcid:bakery',
		name: 'Bakery',
		fullName: 'Food > Bakery',
		depth: 1,
		sortOrder: 12,
		facebookCategoryId: '2256',
		yelpCategoryAlias: 'bakeries'
	},
	{
		googleId: 'gcid:bar',
		name: 'Bar',
		fullName: 'Food > Bar',
		depth: 1,
		sortOrder: 13,
		facebookCategoryId: '2204',
		yelpCategoryAlias: 'bars'
	},
	{
		googleId: 'gcid:pizza_restaurant',
		name: 'Pizza Restaurant',
		fullName: 'Food > Restaurant > Pizza Restaurant',
		depth: 2,
		sortOrder: 100,
		facebookCategoryId: '2242',
		yelpCategoryAlias: 'pizza'
	},
	{
		googleId: 'gcid:fast_food_restaurant',
		name: 'Fast Food Restaurant',
		fullName: 'Food > Restaurant > Fast Food Restaurant',
		depth: 2,
		sortOrder: 101,
		facebookCategoryId: '2203',
		yelpCategoryAlias: 'hotdogs'
	},
	// Retail sub-categories (depth 1)
	{
		googleId: 'gcid:clothing_store',
		name: 'Clothing Store',
		fullName: 'Retail > Clothing Store',
		depth: 1,
		sortOrder: 20,
		facebookCategoryId: '2253',
		yelpCategoryAlias: 'menscloth'
	},
	{
		googleId: 'gcid:grocery_store',
		name: 'Grocery Store',
		fullName: 'Retail > Grocery Store',
		depth: 1,
		sortOrder: 21,
		facebookCategoryId: '2221',
		yelpCategoryAlias: 'grocery'
	},
	// Health sub-categories (depth 1)
	{
		googleId: 'gcid:doctor',
		name: 'Doctor',
		fullName: 'Health > Doctor',
		depth: 1,
		sortOrder: 30,
		facebookCategoryId: '2301',
		yelpCategoryAlias: 'physicians'
	},
	{
		googleId: 'gcid:dentist',
		name: 'Dentist',
		fullName: 'Health > Dentist',
		depth: 1,
		sortOrder: 31,
		facebookCategoryId: '2302',
		yelpCategoryAlias: 'dentists'
	},
	{
		googleId: 'gcid:pharmacy',
		name: 'Pharmacy',
		fullName: 'Health > Pharmacy',
		depth: 1,
		sortOrder: 32,
		facebookCategoryId: '2395',
		yelpCategoryAlias: 'pharmacy'
	},
	// Professional Services (depth 1)
	{
		googleId: 'gcid:lawyer',
		name: 'Lawyer',
		fullName: 'Professional Services > Lawyer',
		depth: 1,
		sortOrder: 40,
		facebookCategoryId: '2254',
		yelpCategoryAlias: 'lawyers'
	},
	{
		googleId: 'gcid:accounting',
		name: 'Accountant',
		fullName: 'Professional Services > Accountant',
		depth: 1,
		sortOrder: 41,
		facebookCategoryId: '2200',
		yelpCategoryAlias: 'accountants'
	},
	// Travel (depth 1)
	{
		googleId: 'gcid:hotel',
		name: 'Hotel',
		fullName: 'Travel & Transportation > Hotel',
		depth: 1,
		sortOrder: 50,
		facebookCategoryId: '2314',
		yelpCategoryAlias: 'hotels'
	},
	{
		googleId: 'gcid:lodging',
		name: 'Lodging',
		fullName: 'Travel & Transportation > Lodging',
		depth: 1,
		sortOrder: 51,
		yelpCategoryAlias: 'bedbreakfast'
	}
];

async function seed() {
	const client = postgres(process.env.DATABASE_URL!);
	const db = drizzle(client);

	console.log(`Seeding ${SEED_CATEGORIES.length} categories...`);

	for (const cat of SEED_CATEGORIES) {
		await db
			.insert(categories)
			.values({
				googleId: cat.googleId,
				name: cat.name,
				fullName: cat.fullName,
				depth: cat.depth,
				sortOrder: cat.sortOrder,
				facebookCategoryId: (cat as { facebookCategoryId?: string }).facebookCategoryId ?? null,
				yelpCategoryAlias: (cat as { yelpCategoryAlias?: string }).yelpCategoryAlias ?? null
			})
			.onConflictDoUpdate({
				target: categories.googleId,
				set: {
					name: cat.name,
					fullName: cat.fullName,
					depth: cat.depth,
					sortOrder: cat.sortOrder
				}
			});
	}

	console.log('Category seed complete.');
	await client.end();
}

seed().catch((err) => {
	console.error('Seed failed:', err);
	process.exit(1);
});
