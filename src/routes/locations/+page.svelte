<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/stores';
	import LocationCard from '$lib/components/LocationCard.svelte';
	import BulkEditModal from '$lib/components/BulkEditModal.svelte';
	import type { BulkUpdates } from '$lib/components/BulkEditModal.svelte';

	let { data } = $props();
	const { locations, meta, filters, allLabels } = $derived(data);

	let searchValue = $state<string>('');
	let statusFilter = $state<string>('');
	let labelFilter = $state<string>('');

	// Sync filter state when data (and thus filters) changes on navigation
	$effect(() => {
		searchValue = filters.q ?? '';
		statusFilter = filters.status ?? '';
		labelFilter = filters.labelId ?? '';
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
		if (labelFilter) params.set('labelId', labelFilter);
		else params.delete('labelId');
		goto(`?${params.toString()}`, { keepFocus: true });
	}

	function onStatusChange() {
		applyFilters();
	}

	function onLabelChange() {
		applyFilters();
	}

	function goToPage(p: number) {
		const params = new URLSearchParams($page.url.searchParams);
		params.set('page', String(p));
		goto(`?${params.toString()}`);
	}

	// ── Multi-select ─────────────────────────────────────────────────────────────

	let selectedIds = $state<Set<string>>(new Set());
	let showBulkEdit = $state(false);
	let bulkActionError = $state('');
	let bulkActionSuccess = $state('');
	let isSyncing = $state(false);

	const pageIds = $derived(locations.map((l) => l.id));
	const allPageSelected = $derived(
		pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id))
	);
	const somePageSelected = $derived(
		pageIds.some((id) => selectedIds.has(id)) && !allPageSelected
	);
	const selectedCount = $derived(selectedIds.size);

	function toggleSelectAll() {
		if (allPageSelected) {
			// deselect page
			selectedIds = new Set([...selectedIds].filter((id) => !pageIds.includes(id)));
		} else {
			// select all on current page
			selectedIds = new Set([...selectedIds, ...pageIds]);
		}
	}

	function toggleSelect(id: string) {
		const next = new Set(selectedIds);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selectedIds = next;
	}

	function clearSelection() {
		selectedIds = new Set();
		bulkActionError = '';
		bulkActionSuccess = '';
	}

	// ── Bulk edit ─────────────────────────────────────────────────────────────────

	async function handleBulkSave(updates: BulkUpdates) {
		bulkActionError = '';
		const res = await fetch('/api/locations/bulk', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ids: [...selectedIds], updates })
		});

		if (!res.ok) {
			const body = await res.json().catch(() => ({}));
			bulkActionError = body?.error ?? 'Bulk update failed';
			throw new Error(bulkActionError);
		}

		const { meta: resultMeta } = await res.json();
		bulkActionSuccess = `Updated ${resultMeta.updatedCount} location${resultMeta.updatedCount === 1 ? '' : 's'}`;
		clearSelection();
		await invalidateAll();
	}

	// ── Bulk sync ──────────────────────────────────────────────────────────────────

	async function handleBulkSync() {
		bulkActionError = '';
		isSyncing = true;
		try {
			const ids = [...selectedIds];
			const results = await Promise.allSettled(
				ids.map((id) =>
					fetch(`/api/locations/${id}/sync`, { method: 'POST' }).then((r) => {
						if (!r.ok) throw new Error(`Sync failed for ${id}`);
					})
				)
			);

			const failed = results.filter((r) => r.status === 'rejected').length;
			if (failed > 0) {
				bulkActionError = `${failed} location${failed === 1 ? '' : 's'} failed to sync`;
			} else {
				bulkActionSuccess = `Sync queued for ${ids.length} location${ids.length === 1 ? '' : 's'}`;
			}
			clearSelection();
		} finally {
			isSyncing = false;
		}
	}

	// ── CSV export ────────────────────────────────────────────────────────────────

	function handleExportSelected() {
		const ids = [...selectedIds].join(',');
		window.location.href = `/api/locations/export?ids=${encodeURIComponent(ids)}`;
	}

	function handleExportAll() {
		const params = new URLSearchParams();
		if (filters.q) params.set('q', filters.q);
		if (filters.status) params.set('status', filters.status);
		window.location.href = `/api/locations/export${params.size ? `?${params}` : ''}`;
	}

	// ── Bulk label actions ─────────────────────────────────────────────────────

	let showBulkLabelModal = $state(false);
	let bulkLabelMode = $state<'assign' | 'remove'>('assign');
	let bulkLabelSelectedIds = $state<Set<string>>(new Set());
	let isBulkLabeling = $state(false);

	function openBulkLabel(mode: 'assign' | 'remove') {
		bulkLabelMode = mode;
		bulkLabelSelectedIds = new Set();
		showBulkLabelModal = true;
	}

	async function handleBulkLabel() {
		if (bulkLabelSelectedIds.size === 0) return;
		isBulkLabeling = true;
		bulkActionError = '';
		try {
			const method = bulkLabelMode === 'assign' ? 'POST' : 'DELETE';
			const res = await fetch('/api/locations/bulk-labels', {
				method,
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					locationIds: [...selectedIds],
					labelIds: [...bulkLabelSelectedIds]
				})
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				bulkActionError = body?.error ?? 'Bulk label action failed';
				return;
			}
			const action = bulkLabelMode === 'assign' ? 'assigned to' : 'removed from';
			bulkActionSuccess = `Labels ${action} ${selectedIds.size} location${selectedIds.size === 1 ? '' : 's'}`;
			showBulkLabelModal = false;
			clearSelection();
			await invalidateAll();
		} finally {
			isBulkLabeling = false;
		}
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
		<div class="flex items-center gap-2">
			<button
				type="button"
				onclick={handleExportAll}
				class="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
				title="Export all{filters.q || filters.status ? ' (filtered)' : ''} locations as CSV"
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
				</svg>
				Export CSV
			</button>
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
	</div>

	<!-- Filters -->
	<div class="flex gap-3 mb-6 flex-wrap">
		<div class="relative flex-1 min-w-[180px] max-w-sm">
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

		{#if allLabels.length > 0}
			<select
				bind:value={labelFilter}
				onchange={onLabelChange}
				class="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white"
			>
				<option value="">All labels</option>
				{#each allLabels as label}
					<option value={label.id}>{label.name}</option>
				{/each}
			</select>
		{/if}
	</div>

	<!-- Feedback banners -->
	{#if bulkActionSuccess}
		<div class="mb-4 flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-800">
			<svg class="w-4 h-4 text-green-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
			</svg>
			{bulkActionSuccess}
			<button type="button" onclick={() => (bulkActionSuccess = '')} aria-label="Dismiss" class="ml-auto text-green-600 hover:text-green-800">
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>
	{/if}

	{#if bulkActionError}
		<div class="mb-4 flex items-center gap-3 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
			<svg class="w-4 h-4 text-red-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
			{bulkActionError}
			<button type="button" onclick={() => (bulkActionError = '')} aria-label="Dismiss" class="ml-auto text-red-600 hover:text-red-800">
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>
	{/if}

	<!-- List -->
	{#if locations.length === 0}
		<div class="bg-white border border-gray-200 rounded-xl p-12 text-center">
			{#if filters.q || filters.status || filters.labelId}
				<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
				</svg>
				<p class="text-gray-500">No locations match your filters</p>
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
		<!-- Select-all row -->
		<div class="flex items-center gap-3 mb-2 px-2">
			<button
				type="button"
				onclick={toggleSelectAll}
				aria-label={allPageSelected ? 'Deselect all on this page' : 'Select all on this page'}
				class="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900 transition-colors"
			>
				<div
					class="w-4 h-4 rounded border-2 flex items-center justify-center transition-colors
						{allPageSelected
							? 'bg-blue-600 border-blue-600'
							: somePageSelected
								? 'bg-blue-100 border-blue-400'
								: 'bg-white border-gray-300 hover:border-blue-400'}"
				>
					{#if allPageSelected}
						<svg class="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
						</svg>
					{:else if somePageSelected}
						<div class="w-2 h-0.5 bg-blue-600 rounded"></div>
					{/if}
				</div>
				<span>
					{#if selectedCount > 0}
						{selectedCount} selected
					{:else}
						Select all
					{/if}
				</span>
			</button>
		</div>

		<div class="space-y-3">
			{#each locations as location}
				<LocationCard
					{location}
					selectable={true}
					selected={selectedIds.has(location.id)}
					onToggleSelect={toggleSelect}
				/>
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

<!-- Bulk action bar — floats above the page when items are selected -->
{#if selectedCount > 0}
	<div
		class="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-3 bg-gray-900 text-white rounded-2xl shadow-2xl"
		role="toolbar"
		aria-label="Bulk actions"
	>
		<span class="text-sm font-medium mr-1">{selectedCount} selected</span>

		<div class="w-px h-5 bg-white/20 mx-1"></div>

		<button
			type="button"
			onclick={() => (showBulkEdit = true)}
			class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
		>
			<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
			</svg>
			Edit
		</button>

		{#if allLabels.length > 0}
			<button
				type="button"
				onclick={() => openBulkLabel('assign')}
				class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
			>
				<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
				</svg>
				Label
			</button>
		{/if}

		<button
			type="button"
			onclick={handleBulkSync}
			disabled={isSyncing}
			class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-white/10 hover:bg-white/20 rounded-lg transition-colors disabled:opacity-50"
		>
			{#if isSyncing}
				<svg class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
				</svg>
				Syncing…
			{:else}
				<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
				</svg>
				Sync
			{/if}
		</button>

		<button
			type="button"
			onclick={handleExportSelected}
			class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
		>
			<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
			</svg>
			Export
		</button>

		<div class="w-px h-5 bg-white/20 mx-1"></div>

		<button
			type="button"
			onclick={clearSelection}
			class="p-1.5 text-white/60 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
			aria-label="Clear selection"
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
			</svg>
		</button>
	</div>
{/if}

<!-- Bulk edit modal -->
{#if showBulkEdit}
	<BulkEditModal
		selectedCount={selectedCount}
		onClose={() => (showBulkEdit = false)}
		onSave={handleBulkSave}
	/>
{/if}

<!-- Bulk label modal -->
{#if showBulkLabelModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={bulkLabelMode === 'assign' ? 'Assign labels' : 'Remove labels'}>
		<div class="bg-white rounded-xl shadow-xl w-full max-w-sm p-6">
			<h2 class="text-lg font-semibold text-gray-900 mb-1">
				{bulkLabelMode === 'assign' ? 'Assign labels' : 'Remove labels'}
			</h2>
			<p class="text-sm text-gray-500 mb-4">
				{bulkLabelMode === 'assign' ? 'Add' : 'Remove'} labels {bulkLabelMode === 'assign' ? 'to' : 'from'} {selectedCount} selected location{selectedCount === 1 ? '' : 's'}.
			</p>

			<div class="space-y-2 mb-6 max-h-60 overflow-y-auto">
				{#each allLabels as label}
					<label class="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
						<input
							type="checkbox"
							checked={bulkLabelSelectedIds.has(label.id)}
							onchange={() => {
								const next = new Set(bulkLabelSelectedIds);
								if (next.has(label.id)) next.delete(label.id);
								else next.add(label.id);
								bulkLabelSelectedIds = next;
							}}
							class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
						/>
						<span
							class="w-2.5 h-2.5 rounded-full shrink-0"
							style={label.color ? `background-color: ${label.color}` : 'background-color: #94a3b8'}
						></span>
						<span class="text-sm text-gray-800">{label.name}</span>
					</label>
				{/each}
			</div>

			<div class="flex items-center justify-end gap-3">
				<button
					type="button"
					onclick={() => (showBulkLabelModal = false)}
					class="px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={handleBulkLabel}
					disabled={bulkLabelSelectedIds.size === 0 || isBulkLabeling}
					class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
				>
					{#if isBulkLabeling}
						<svg class="w-4 h-4 animate-spin inline mr-1" fill="none" viewBox="0 0 24 24">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
						</svg>
					{/if}
					{bulkLabelMode === 'assign' ? 'Assign' : 'Remove'}
				</button>
			</div>
		</div>
	</div>
{/if}
