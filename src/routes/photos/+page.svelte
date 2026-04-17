<script lang="ts">
	let { data } = $props();
	const { locations } = $derived(data);

	const PHOTO_CATEGORIES = [
		{ value: 'ADDITIONAL', label: 'Additional' },
		{ value: 'EXTERIOR', label: 'Exterior' },
		{ value: 'INTERIOR', label: 'Interior' },
		{ value: 'PRODUCT', label: 'Product' },
		{ value: 'AT_WORK', label: 'At Work' },
		{ value: 'FOOD_AND_DRINK', label: 'Food & Drink' },
		{ value: 'MENU', label: 'Menu' },
		{ value: 'COMMON_AREA', label: 'Common Area' },
		{ value: 'ROOMS', label: 'Rooms' },
		{ value: 'TEAMS', label: 'Teams' },
		{ value: 'LOGO', label: 'Logo' },
		{ value: 'COVER', label: 'Cover' }
	];

	const PLATFORMS = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'];

	let selectedLocationIds = $state<Set<string>>(new Set());
	let photoFile = $state<File | null>(null);
	let category = $state('ADDITIONAL');
	let altText = $state('');
	let selectedPlatforms = $state<Set<string>>(new Set());
	let uploading = $state(false);
	let results = $state<Array<{ locationId: string; locationName: string; photoCount: number; error?: string }> | null>(null);

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);

	function showToast(message: string, type: 'success' | 'error') {
		toast = { message, type };
		setTimeout(() => (toast = null), 5000);
	}

	function toggleLocation(id: string) {
		const next = new Set(selectedLocationIds);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selectedLocationIds = next;
	}

	function toggleAllLocations() {
		if (selectedLocationIds.size === locations.length) {
			selectedLocationIds = new Set();
		} else {
			selectedLocationIds = new Set(locations.map((l: { id: string }) => l.id));
		}
	}

	function togglePlatform(p: string) {
		const next = new Set(selectedPlatforms);
		if (next.has(p)) next.delete(p);
		else next.add(p);
		selectedPlatforms = next;
	}

	async function submit() {
		if (!photoFile || selectedLocationIds.size === 0) return;
		uploading = true;
		results = null;
		try {
			const fd = new FormData();
			fd.append('file', photoFile);
			fd.append('locationIds', JSON.stringify([...selectedLocationIds]));
			fd.append('category', category);
			if (altText) fd.append('altText', altText);
			if (selectedPlatforms.size > 0) {
				fd.append('platforms', JSON.stringify([...selectedPlatforms]));
			}

			const res = await fetch('/api/locations/bulk-photos', { method: 'POST', body: fd });
			const body = await res.json();

			if (res.ok) {
				const locationMap = new Map(locations.map((l: { id: string; name: string }) => [l.id, l.name]));
				results = (body.data.results as Array<{ locationId: string; photoCount: number; error?: string }>).map((r) => ({
					...r,
					locationName: locationMap.get(r.locationId) ?? r.locationId
				}));
				const successCount = results.filter((r) => !r.error && r.photoCount > 0).length;
				showToast(`Photo queued for sync to ${successCount} location(s)`, 'success');
				photoFile = null;
			} else {
				showToast(body.error ?? 'Upload failed', 'error');
			}
		} catch {
			showToast('Network error. Please try again.', 'error');
		} finally {
			uploading = false;
		}
	}

	const canSubmit = $derived(!!photoFile && selectedLocationIds.size > 0 && !uploading);
</script>

<svelte:head>
	<title>Bulk Photo Upload — ListFlow</title>
</svelte:head>

{#if toast}
	<div class="fixed top-4 right-4 z-50 max-w-sm">
		<div class="px-4 py-3 rounded-lg shadow-lg text-sm font-medium {toast.type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}">
			{toast.message}
		</div>
	</div>
{/if}

<div class="p-8 max-w-4xl mx-auto">
	<div class="mb-6">
		<h1 class="text-2xl font-semibold text-gray-900">Bulk Photo Upload</h1>
		<p class="text-sm text-gray-500 mt-1">Upload one photo and publish it to multiple locations and platforms at once.</p>
	</div>

	<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
		<!-- Left: photo + options -->
		<div class="space-y-5">
			<!-- File -->
			<div class="bg-white border border-gray-200 rounded-xl p-5">
				<h2 class="text-sm font-semibold text-gray-800 mb-3">Photo</h2>

				<div class="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center hover:border-indigo-400 transition-colors">
					{#if photoFile}
						<div class="flex items-center gap-3 justify-center">
							<svg class="w-8 h-8 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
							</svg>
							<div class="text-left">
								<p class="text-sm font-medium text-gray-700 truncate max-w-[200px]">{photoFile.name}</p>
								<p class="text-xs text-gray-400">{(photoFile.size / 1024 / 1024).toFixed(1)} MB</p>
							</div>
							<button
								onclick={() => (photoFile = null)}
								class="ml-auto text-gray-400 hover:text-red-500"
								title="Remove"
							>
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
								</svg>
							</button>
						</div>
					{:else}
						<label class="cursor-pointer">
							<svg class="w-8 h-8 text-gray-300 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
							</svg>
							<p class="text-sm text-gray-500">Click or drag to upload</p>
							<p class="text-xs text-gray-400 mt-1">JPEG, PNG, WebP, GIF, AVIF — max 10 MB</p>
							<input
								type="file"
								accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
								class="sr-only"
								onchange={(e) => { photoFile = (e.currentTarget as HTMLInputElement).files?.[0] ?? null; }}
							/>
						</label>
					{/if}
				</div>

				<!-- Category -->
				<div class="mt-4">
					<label class="block text-xs font-medium text-gray-600 mb-1" for="bulk-category">Category</label>
					<select
						id="bulk-category"
						bind:value={category}
						class="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
					>
						{#each PHOTO_CATEGORIES as cat}
							<option value={cat.value}>{cat.label}</option>
						{/each}
					</select>
				</div>

				<!-- Alt text -->
				<div class="mt-3">
					<label class="block text-xs font-medium text-gray-600 mb-1" for="bulk-alttext">Alt text (optional)</label>
					<input
						id="bulk-alttext"
						type="text"
						bind:value={altText}
						placeholder="Describe the photo"
						class="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
					/>
				</div>

				<!-- Platforms -->
				<div class="mt-4">
					<p class="text-xs font-medium text-gray-600 mb-2">Platforms (leave empty to use all active)</p>
					<div class="flex flex-wrap gap-2">
						{#each PLATFORMS as p}
							<button
								type="button"
								onclick={() => togglePlatform(p)}
								class="px-2.5 py-1 text-xs rounded-full border transition-colors capitalize {selectedPlatforms.has(p) ? 'bg-indigo-600 text-white border-indigo-600' : 'border-gray-300 text-gray-600 hover:border-indigo-400'}"
							>
								{p}
							</button>
						{/each}
					</div>
				</div>
			</div>

			<!-- Submit -->
			<button
				onclick={submit}
				disabled={!canSubmit}
				class="w-full py-2.5 text-sm font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
			>
				{#if uploading}
					Uploading…
				{:else}
					Upload to {selectedLocationIds.size} location{selectedLocationIds.size === 1 ? '' : 's'}
				{/if}
			</button>
		</div>

		<!-- Right: location selector -->
		<div class="bg-white border border-gray-200 rounded-xl p-5">
			<div class="flex items-center justify-between mb-3">
				<h2 class="text-sm font-semibold text-gray-800">
					Locations
					{#if selectedLocationIds.size > 0}
						<span class="ml-1 text-indigo-600">({selectedLocationIds.size} selected)</span>
					{/if}
				</h2>
				<button
					onclick={toggleAllLocations}
					class="text-xs text-indigo-600 hover:underline"
				>
					{selectedLocationIds.size === locations.length ? 'Deselect all' : 'Select all'}
				</button>
			</div>

			{#if locations.length === 0}
				<p class="text-sm text-gray-400 text-center py-8">No locations found.</p>
			{:else}
				<div class="space-y-1 max-h-96 overflow-y-auto">
					{#each locations as loc}
						<label class="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-gray-50 cursor-pointer">
							<input
								type="checkbox"
								checked={selectedLocationIds.has(loc.id)}
								onchange={() => toggleLocation(loc.id)}
								class="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
							/>
							<div class="min-w-0">
								<p class="text-sm font-medium text-gray-800 truncate">{loc.name}</p>
								{#if loc.city || loc.state}
									<p class="text-xs text-gray-400">{[loc.city, loc.state].filter(Boolean).join(', ')}</p>
								{/if}
							</div>
						</label>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	<!-- Results -->
	{#if results}
		<div class="mt-6 bg-white border border-gray-200 rounded-xl p-5">
			<h2 class="text-sm font-semibold text-gray-800 mb-3">Upload results</h2>
			<div class="space-y-2">
				{#each results as r}
					<div class="flex items-center justify-between text-sm py-2 border-b border-gray-100 last:border-0">
						<span class="text-gray-700">{r.locationName}</span>
						{#if r.error}
							<span class="text-xs text-red-600 bg-red-50 px-2 py-0.5 rounded-full">{r.error}</span>
						{:else}
							<span class="text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full">
								Queued ({r.photoCount} platform{r.photoCount === 1 ? '' : 's'})
							</span>
						{/if}
					</div>
				{/each}
			</div>
		</div>
	{/if}
</div>
