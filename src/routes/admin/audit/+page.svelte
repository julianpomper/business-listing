<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	let { data } = $props();
	const { entries, accountUsers, pagination, filters } = $derived(data);

	const actionOptions = [
		{ value: '', label: 'All actions' },
		{ value: 'create', label: 'Create' },
		{ value: 'update', label: 'Update' },
		{ value: 'delete', label: 'Delete' },
		{ value: 'sync_started', label: 'Sync started' },
		{ value: 'sync_completed', label: 'Sync completed' },
		{ value: 'sync_failed', label: 'Sync failed' },
		{ value: 'platform_connected', label: 'Platform connected' },
		{ value: 'platform_disconnected', label: 'Platform disconnected' },
		{ value: 'login', label: 'Login' },
		{ value: 'logout', label: 'Logout' }
	];

	const entityTypeOptions = [
		{ value: '', label: 'All entities' },
		{ value: 'location', label: 'Location' },
		{ value: 'platform_connection', label: 'Platform connection' },
		{ value: 'user', label: 'User' },
		{ value: 'api_key', label: 'API key' }
	];

	const auditActionLabel: Record<string, string> = {
		create: 'Created',
		update: 'Updated',
		delete: 'Deleted',
		sync_started: 'Sync started',
		sync_completed: 'Sync completed',
		sync_failed: 'Sync failed',
		login: 'Login',
		logout: 'Logout',
		token_refresh: 'Token refreshed',
		platform_connected: 'Platform connected',
		platform_disconnected: 'Platform disconnected'
	};

	const auditActionColor: Record<string, string> = {
		create: 'bg-green-100 text-green-700',
		update: 'bg-blue-100 text-blue-700',
		delete: 'bg-red-100 text-red-700',
		sync_started: 'bg-purple-100 text-purple-700',
		sync_completed: 'bg-green-100 text-green-700',
		sync_failed: 'bg-red-100 text-red-700',
		platform_connected: 'bg-indigo-100 text-indigo-700',
		platform_disconnected: 'bg-gray-100 text-gray-600',
		login: 'bg-teal-100 text-teal-700',
		logout: 'bg-gray-100 text-gray-600'
	};

	function applyFilters(overrides: Record<string, string>) {
		const params = new URLSearchParams($page.url.searchParams);
		params.delete('page');
		for (const [k, v] of Object.entries(overrides)) {
			if (v) params.set(k, v);
			else params.delete(k);
		}
		goto(`/admin/audit?${params.toString()}`);
	}

	function changePage(p: number) {
		const params = new URLSearchParams($page.url.searchParams);
		params.set('page', String(p));
		goto(`/admin/audit?${params.toString()}`);
	}

	function formatDiff(entry: { action: string; before: string | null; after: string | null; metadata: string | null }): string | null {
		if (entry.action === 'update' && entry.before && entry.after) {
			try {
				const before = JSON.parse(entry.before);
				const after = JSON.parse(entry.after);
				const changed = Object.keys(after).filter(
					(k) => !['updatedAt', 'createdAt', 'id', 'accountId'].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k])
				);
				return changed.length > 0 ? changed.join(', ') : null;
			} catch { return null; }
		}
		if (entry.action === 'sync_started' && entry.metadata) {
			try {
				const m = JSON.parse(entry.metadata);
				return m.platforms ? `Platforms: ${m.platforms.join(', ')}` : null;
			} catch { return null; }
		}
		return null;
	}
</script>

<svelte:head>
	<title>Audit Log — ListFlow</title>
</svelte:head>

<div class="p-8">
	<div class="mb-6">
		<h1 class="text-2xl font-bold text-gray-900">Audit Log</h1>
		<p class="mt-1 text-sm text-gray-500">Account-wide activity history. Showing {pagination.total} total events.</p>
	</div>

	<!-- Filters -->
	<div class="bg-white border border-gray-200 rounded-xl p-4 mb-6 flex flex-wrap gap-3 items-end">
		<div class="flex flex-col gap-1">
			<label class="text-xs font-medium text-gray-500 uppercase tracking-wide" for="filter-action">Action</label>
			<select
				id="filter-action"
				value={filters.action ?? ''}
				onchange={(e) => applyFilters({ action: (e.target as HTMLSelectElement).value })}
				class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
			>
				{#each actionOptions as opt}
					<option value={opt.value}>{opt.label}</option>
				{/each}
			</select>
		</div>

		<div class="flex flex-col gap-1">
			<label class="text-xs font-medium text-gray-500 uppercase tracking-wide" for="filter-entity">Entity type</label>
			<select
				id="filter-entity"
				value={filters.entityType ?? ''}
				onchange={(e) => applyFilters({ entityType: (e.target as HTMLSelectElement).value })}
				class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
			>
				{#each entityTypeOptions as opt}
					<option value={opt.value}>{opt.label}</option>
				{/each}
			</select>
		</div>

		<div class="flex flex-col gap-1">
			<label class="text-xs font-medium text-gray-500 uppercase tracking-wide" for="filter-actor">Actor</label>
			<select
				id="filter-actor"
				value={filters.actorId ?? ''}
				onchange={(e) => applyFilters({ actorId: (e.target as HTMLSelectElement).value })}
				class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
			>
				<option value="">All users</option>
				{#each accountUsers as u}
					<option value={u.id}>{u.name ?? u.email}</option>
				{/each}
			</select>
		</div>

		<div class="flex flex-col gap-1">
			<label class="text-xs font-medium text-gray-500 uppercase tracking-wide" for="filter-from">From</label>
			<input
				id="filter-from"
				type="date"
				value={filters.dateFrom ? filters.dateFrom.slice(0, 10) : ''}
				onchange={(e) => {
					const v = (e.target as HTMLInputElement).value;
					applyFilters({ dateFrom: v ? `${v}T00:00:00Z` : '' });
				}}
				class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
			/>
		</div>

		<div class="flex flex-col gap-1">
			<label class="text-xs font-medium text-gray-500 uppercase tracking-wide" for="filter-to">To</label>
			<input
				id="filter-to"
				type="date"
				value={filters.dateTo ? filters.dateTo.slice(0, 10) : ''}
				onchange={(e) => {
					const v = (e.target as HTMLInputElement).value;
					applyFilters({ dateTo: v ? `${v}T23:59:59Z` : '' });
				}}
				class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
			/>
		</div>

		{#if filters.action || filters.entityType || filters.actorId || filters.dateFrom || filters.dateTo}
			<button
				onclick={() => goto('/admin/audit')}
				class="text-sm text-gray-500 hover:text-gray-700 px-3 py-1.5 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
			>
				Clear filters
			</button>
		{/if}
	</div>

	<!-- Table -->
	<div class="bg-white border border-gray-200 rounded-xl overflow-hidden">
		{#if entries.length === 0}
			<div class="text-center py-16">
				<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
				</svg>
				<p class="text-sm text-gray-500">No audit log entries match your filters.</p>
			</div>
		{:else}
			<table class="w-full text-sm">
				<thead class="bg-gray-50 border-b border-gray-200">
					<tr>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">Time</th>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">Action</th>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">Entity</th>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">Details</th>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">Actor</th>
						<th class="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wide">IP</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-gray-100">
					{#each entries as entry}
						{@const diff = formatDiff(entry)}
						<tr class="hover:bg-gray-50 transition-colors">
							<td class="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
								{new Date(entry.createdAt).toLocaleString()}
							</td>
							<td class="px-4 py-3">
								<span class="px-1.5 py-0.5 rounded text-xs font-medium {auditActionColor[entry.action] ?? 'bg-gray-100 text-gray-600'}">
									{auditActionLabel[entry.action] ?? entry.action}
								</span>
							</td>
							<td class="px-4 py-3 text-xs text-gray-600">
								<span class="capitalize">{entry.entityType}</span>
								{#if entry.entityId && entry.entityType === 'location'}
									<br />
									<a href="/locations/{entry.entityId}" class="text-blue-600 hover:underline font-mono text-[10px]">
										{entry.entityId.slice(0, 8)}…
									</a>
								{:else if entry.entityId}
									<br />
									<span class="font-mono text-[10px] text-gray-400">{entry.entityId.slice(0, 8)}…</span>
								{/if}
							</td>
							<td class="px-4 py-3 text-xs text-gray-500 max-w-[200px] truncate">
								{diff ?? '—'}
							</td>
							<td class="px-4 py-3 text-xs text-gray-600">
								{entry.actorName ?? entry.actorEmail ?? 'System'}
							</td>
							<td class="px-4 py-3 text-xs text-gray-400 font-mono">
								{entry.ipAddress ?? '—'}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<!-- Pagination -->
			{#if pagination.totalPages > 1}
				<div class="flex items-center justify-between px-4 py-3 border-t border-gray-100 bg-gray-50">
					<p class="text-xs text-gray-500">
						Page {pagination.page} of {pagination.totalPages} ({pagination.total} entries)
					</p>
					<div class="flex items-center gap-2">
						<button
							onclick={() => changePage(pagination.page - 1)}
							disabled={pagination.page <= 1}
							class="px-3 py-1.5 text-xs border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
						>
							Previous
						</button>
						<button
							onclick={() => changePage(pagination.page + 1)}
							disabled={pagination.page >= pagination.totalPages}
							class="px-3 py-1.5 text-xs border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
						>
							Next
						</button>
					</div>
				</div>
			{/if}
		{/if}
	</div>
</div>
