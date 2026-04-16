<script lang="ts">
	import { untrack } from 'svelte';
	import type { Location } from '$lib/server/db/schema/locations.js';

	type LocationFormData = Partial<Pick<Location,
		| 'name' | 'description' | 'status'
		| 'streetAddress' | 'addressLine2' | 'city' | 'state' | 'postalCode' | 'countryCode'
		| 'phone' | 'website' | 'email'
		| 'facebookUrl' | 'twitterUrl' | 'instagramUrl'
		| 'storeCode' | 'timezone' | 'isServiceAreaBusiness' | 'serviceAreaDescription'
		| 'googlePlaceId'
	>>;

	interface Props {
		initialData?: LocationFormData;
		loading?: boolean;
		onSubmit: (data: LocationFormData) => void | Promise<void>;
		submitLabel?: string;
	}

	let {
		initialData = {},
		loading = false,
		onSubmit,
		submitLabel = 'Save location'
	}: Props = $props();

	// One-time initialization from props — untrack prevents reactive warnings
	// (form fields are user-controlled after mount, not prop-driven)
	let name = $state(untrack(() => initialData.name ?? ''));
	let description = $state(untrack(() => initialData.description ?? ''));
	let status = $state(untrack(() => initialData.status ?? 'draft'));
	let streetAddress = $state(untrack(() => initialData.streetAddress ?? ''));
	let addressLine2 = $state(untrack(() => initialData.addressLine2 ?? ''));
	let city = $state(untrack(() => initialData.city ?? ''));
	let stateField = $state(untrack(() => initialData.state ?? ''));
	let postalCode = $state(untrack(() => initialData.postalCode ?? ''));
	let countryCode = $state(untrack(() => initialData.countryCode ?? 'US'));
	let phone = $state(untrack(() => initialData.phone ?? ''));
	let website = $state(untrack(() => initialData.website ?? ''));
	let email = $state(untrack(() => initialData.email ?? ''));
	let facebookUrl = $state(untrack(() => initialData.facebookUrl ?? ''));
	let twitterUrl = $state(untrack(() => initialData.twitterUrl ?? ''));
	let instagramUrl = $state(untrack(() => initialData.instagramUrl ?? ''));
	let storeCode = $state(untrack(() => initialData.storeCode ?? ''));
	let timezone = $state(untrack(() => initialData.timezone ?? 'America/New_York'));
	let isServiceAreaBusiness = $state(untrack(() => initialData.isServiceAreaBusiness ?? false));
	let serviceAreaDescription = $state(untrack(() => initialData.serviceAreaDescription ?? ''));

	let errors: Record<string, string> = $state({});

	function validate(): boolean {
		errors = {};
		if (!name.trim()) errors.name = 'Name is required';
		if (website && !website.startsWith('http')) errors.website = 'Must be a valid URL';
		if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Must be a valid email';
		return Object.keys(errors).length === 0;
	}

	function handleSubmit(e: Event) {
		e.preventDefault();
		if (!validate()) return;
		onSubmit({
			name: name.trim(),
			description: description.trim() || undefined,
			status: status as Location['status'],
			streetAddress: streetAddress.trim() || undefined,
			addressLine2: addressLine2.trim() || undefined,
			city: city.trim() || undefined,
			state: stateField.trim() || undefined,
			postalCode: postalCode.trim() || undefined,
			countryCode: countryCode.trim() || 'US',
			phone: phone.trim() || undefined,
			website: website.trim() || undefined,
			email: email.trim() || undefined,
			facebookUrl: facebookUrl.trim() || undefined,
			twitterUrl: twitterUrl.trim() || undefined,
			instagramUrl: instagramUrl.trim() || undefined,
			storeCode: storeCode.trim() || undefined,
			timezone: timezone || 'America/New_York',
			isServiceAreaBusiness,
			serviceAreaDescription: serviceAreaDescription.trim() || undefined
		});
	}

	const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent';
	const errorInputClass = 'w-full rounded-lg border border-red-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent';
	const labelClass = 'block text-sm font-medium text-gray-700 mb-1';
</script>

<form onsubmit={handleSubmit} class="space-y-8">
	<!-- Basic Info -->
	<section>
		<h2 class="text-base font-semibold text-gray-900 mb-4 pb-2 border-b border-gray-200">Basic information</h2>
		<div class="grid grid-cols-1 gap-4">
			<div>
				<label for="name" class={labelClass}>
					Business name <span class="text-red-500">*</span>
				</label>
				<input
					id="name"
					type="text"
					bind:value={name}
					placeholder="Acme Coffee Shop"
					class={errors.name ? errorInputClass : inputClass}
				/>
				{#if errors.name}
					<p class="mt-1 text-xs text-red-600">{errors.name}</p>
				{/if}
			</div>

			<div>
				<label for="description" class={labelClass}>Description</label>
				<textarea
					id="description"
					bind:value={description}
					rows="3"
					placeholder="Brief description of your business…"
					class="{inputClass} resize-none"
				></textarea>
			</div>

			<div class="grid grid-cols-2 gap-4">
				<div>
					<label for="status" class={labelClass}>Status</label>
					<select id="status" bind:value={status} class={inputClass}>
						<option value="draft">Draft</option>
						<option value="active">Active</option>
						<option value="suspended">Suspended</option>
						<option value="closed">Closed</option>
					</select>
				</div>
				<div>
					<label for="storeCode" class={labelClass}>Store code</label>
					<input
						id="storeCode"
						type="text"
						bind:value={storeCode}
						placeholder="STORE-001"
						class={inputClass}
					/>
				</div>
			</div>
		</div>
	</section>

	<!-- Address -->
	<section>
		<h2 class="text-base font-semibold text-gray-900 mb-4 pb-2 border-b border-gray-200">Address</h2>
		<div class="grid grid-cols-1 gap-4">
			<div>
				<label for="streetAddress" class={labelClass}>Street address</label>
				<input
					id="streetAddress"
					type="text"
					bind:value={streetAddress}
					placeholder="123 Main St"
					class={inputClass}
				/>
			</div>
			<div>
				<label for="addressLine2" class={labelClass}>Address line 2</label>
				<input
					id="addressLine2"
					type="text"
					bind:value={addressLine2}
					placeholder="Suite 100"
					class={inputClass}
				/>
			</div>
			<div class="grid grid-cols-3 gap-4">
				<div>
					<label for="city" class={labelClass}>City</label>
					<input id="city" type="text" bind:value={city} placeholder="New York" class={inputClass} />
				</div>
				<div>
					<label for="state" class={labelClass}>State / Province</label>
					<input id="state" type="text" bind:value={stateField} placeholder="NY" class={inputClass} />
				</div>
				<div>
					<label for="postalCode" class={labelClass}>Postal code</label>
					<input id="postalCode" type="text" bind:value={postalCode} placeholder="10001" class={inputClass} />
				</div>
			</div>
			<div>
				<label for="countryCode" class={labelClass}>Country</label>
				<input id="countryCode" type="text" bind:value={countryCode} placeholder="US" maxlength="2" class="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 uppercase focus:outline-none focus:ring-2 focus:ring-blue-500" />
			</div>
			<div class="flex items-center gap-2">
				<input
					id="isServiceAreaBusiness"
					type="checkbox"
					bind:checked={isServiceAreaBusiness}
					class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
				/>
				<label for="isServiceAreaBusiness" class="text-sm text-gray-700">
					This is a service-area business (no physical storefront)
				</label>
			</div>
			{#if isServiceAreaBusiness}
				<div>
					<label for="serviceAreaDescription" class={labelClass}>Service area description</label>
					<textarea
						id="serviceAreaDescription"
						bind:value={serviceAreaDescription}
						rows="2"
						placeholder="We serve the greater New York metropolitan area…"
						class="{inputClass} resize-none"
					></textarea>
				</div>
			{/if}
		</div>
	</section>

	<!-- Contact -->
	<section>
		<h2 class="text-base font-semibold text-gray-900 mb-4 pb-2 border-b border-gray-200">Contact</h2>
		<div class="grid grid-cols-1 gap-4">
			<div class="grid grid-cols-2 gap-4">
				<div>
					<label for="phone" class={labelClass}>Phone</label>
					<input id="phone" type="tel" bind:value={phone} placeholder="+1 (555) 000-0000" class={inputClass} />
				</div>
				<div>
					<label for="email" class={labelClass}>Email</label>
					<input
						id="email"
						type="email"
						bind:value={email}
						placeholder="info@acme.com"
						class={errors.email ? errorInputClass : inputClass}
					/>
					{#if errors.email}
						<p class="mt-1 text-xs text-red-600">{errors.email}</p>
					{/if}
				</div>
			</div>
			<div>
				<label for="website" class={labelClass}>Website</label>
				<input
					id="website"
					type="url"
					bind:value={website}
					placeholder="https://acme.com"
					class={errors.website ? errorInputClass : inputClass}
				/>
				{#if errors.website}
					<p class="mt-1 text-xs text-red-600">{errors.website}</p>
				{/if}
			</div>
		</div>
	</section>

	<!-- Social -->
	<section>
		<h2 class="text-base font-semibold text-gray-900 mb-4 pb-2 border-b border-gray-200">Social media</h2>
		<div class="grid grid-cols-1 gap-4">
			<div>
				<label for="facebookUrl" class={labelClass}>Facebook URL</label>
				<input id="facebookUrl" type="url" bind:value={facebookUrl} placeholder="https://facebook.com/acme" class={inputClass} />
			</div>
			<div>
				<label for="twitterUrl" class={labelClass}>Twitter / X URL</label>
				<input id="twitterUrl" type="url" bind:value={twitterUrl} placeholder="https://twitter.com/acme" class={inputClass} />
			</div>
			<div>
				<label for="instagramUrl" class={labelClass}>Instagram URL</label>
				<input id="instagramUrl" type="url" bind:value={instagramUrl} placeholder="https://instagram.com/acme" class={inputClass} />
			</div>
		</div>
	</section>

	<!-- Settings -->
	<section>
		<h2 class="text-base font-semibold text-gray-900 mb-4 pb-2 border-b border-gray-200">Settings</h2>
		<div>
			<label for="timezone" class={labelClass}>Timezone</label>
			<select id="timezone" bind:value={timezone} class={inputClass}>
				<option value="America/New_York">Eastern (ET)</option>
				<option value="America/Chicago">Central (CT)</option>
				<option value="America/Denver">Mountain (MT)</option>
				<option value="America/Los_Angeles">Pacific (PT)</option>
				<option value="America/Phoenix">Arizona (MST)</option>
				<option value="America/Anchorage">Alaska (AKT)</option>
				<option value="Pacific/Honolulu">Hawaii (HT)</option>
				<option value="Europe/London">London (GMT/BST)</option>
				<option value="Europe/Berlin">Berlin (CET)</option>
				<option value="Europe/Paris">Paris (CET)</option>
				<option value="Asia/Tokyo">Tokyo (JST)</option>
				<option value="Asia/Shanghai">Shanghai (CST)</option>
				<option value="Australia/Sydney">Sydney (AEST)</option>
				<option value="UTC">UTC</option>
			</select>
		</div>
	</section>

	<!-- Submit -->
	<div class="flex items-center justify-end gap-3 pt-4 border-t border-gray-200">
		<a href="/locations" class="px-4 py-2 text-sm font-medium text-gray-700 hover:text-gray-900 transition-colors">
			Cancel
		</a>
		<button
			type="submit"
			disabled={loading}
			class="px-6 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
		>
			{#if loading}
				Saving…
			{:else}
				{submitLabel}
			{/if}
		</button>
	</div>
</form>
