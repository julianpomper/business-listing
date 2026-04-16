<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import LocationCard from '$lib/components/LocationCard.svelte';

	let { data } = $props();
	const { locations, meta, filters } = $derived(data);

	let searchValue = $state<string>('');
	let statusFilter = $state<string>('');

	// Sync filter state when data (and thus filters) changes on navigation
	$effect(() => {
		searchValue = filters.q ?? '';
		statusFilter = filters.status ?? '';
	});

	let searchTimeout: ReturnType<typeof setTimeout>;

	function onSearch() {
		clearTimeout(searchTimeout);
		searchTimeout = setTimeout(() => applyFilters(), 300);
	}

	function applyFilters() {
		const params = new URLSearchParams($page.url.searchParams);
		params.set('page', '1');
		if (searchValue) params.set('q', searchValue);
		else params.delete('q');
		if (statusFilter) params.set('status', statusFilter);
		else params.delete('status');
		goto(`?${params.toString()}`, { keepFocus: true });
	}

	function onStatusChange() {
		applyFilters();
	}

	function goToPage(p: number) {
		const params = new URLSearchParams($page.url.searchParams);
		params.set('page', String(p));
		goto(`?${params.toString()}`);
	}
</script>

<svelte:head>
	<title>Locations — ListFlow</title>
</svelte:head>

<div class="p-8">
	<!-- Header -->
	<div class="flex items-center justify-between mb-6">
		<div>
			<h1 class="text-2xl font-bold text-gray-900">Locations</h1>
			<p class="mt-1 text-gray-500">
				{meta.total} location{meta.total === 1 ? '' : 's'}
			</p>
		</div>
		<a
			href="/locations/new"
			class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
			</svg>
			Add location
		</a>
	</div>

	<!-- Filters -->
	<div class="flex gap-3 mb-6">
		<div class="relative flex-1 max-w-sm">
			<svg class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
			</svg>
			<input
				type="search"
				bind:value={searchValue}
				oninput={onSearch}
				placeholder="Search locations…"
				class="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
			/>
		</div>

		<select
			bind:value={statusFilter}
			onchange={onStatusChange}
			class="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white"
		>
			<option value="">All statuses</option>
			<option value="active">Active</option>
			<option value="draft">Draft</option>
			<option value="suspended">Suspended</option>
			<option value="closed">Closed</option>
		</select>
	</div>

	<!-- List -->
	{#if locations.length === 0}
		<div class="bg-white border border-gray-200 rounded-xl p-12 text-center">
			{#if filters.q || filters.status}
				<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
				</svg>
				<p class="text-gray-500">No locations match your search</p>
				<a href="/locations" class="mt-2 inline-block text-sm text-blue-600 hover:text-blue-700">Clear filters</a>
			{:else}
				<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
				</svg>
				<p class="text-gray-500 mb-3">No locations yet</p>
				<a
					href="/locations/new"
					class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
				>
					Add your first location
				</a>
			{/if}
		</div>
	{:else}
		<div class="space-y-3">
			{#each locations as location}
				<LocationCard {location} />
			{/each}
		</div>

		<!-- Pagination -->
		{#if meta.totalPages > 1}
			<div class="flex items-center justify-between mt-6 pt-4 border-t border-gray-200">
				<p class="text-sm text-gray-500">
					Showing {(meta.page - 1) * meta.pageSize + 1}–{Math.min(meta.page * meta.pageSize, meta.total)} of {meta.total}
				</p>
				<div class="flex items-center gap-2">
					<button
						onclick={() => goToPage(meta.page - 1)}
						disabled={meta.page <= 1}
						class="px-3 py-1.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
					>
						Previous
					</button>
					<span class="text-sm text-gray-600">Page {meta.page} of {meta.totalPages}</span>
					<button
						onclick={() => goToPage(meta.page + 1)}
						disabled={meta.page >= meta.totalPages}
						class="px-3 py-1.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
					>
						Next
					</button>
				</div>
			</div>
		{/if}
	{/if}
</div>
