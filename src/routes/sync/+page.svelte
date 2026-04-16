<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount, onDestroy } from 'svelte';

	let { data } = $props();

	let syncing = $state(false);
	let syncingLocation = $state<string | null>(null);
	let pollInterval: ReturnType<typeof setInterval> | null = null;

	const PLATFORM_LABELS: Record<string, string> = {
		google: 'Google',
		facebook: 'Facebook',
		apple: 'Apple',
		bing: 'Bing',
		yelp: 'Yelp',
		tripadvisor: 'TripAdvisor',
		foursquare: 'Foursquare'
	};

	function statusClass(s: string): string {
		if (s === 'synced') return 'status-synced';
		if (s === 'error') return 'status-error';
		if (s === 'syncing') return 'status-syncing';
		if (s === 'pending_review') return 'status-pending';
		return 'status-not-synced';
	}

	function statusLabel(s: string): string {
		if (s === 'synced') return '✓';
		if (s === 'error') return '✗';
		if (s === 'syncing') return '⏳';
		if (s === 'pending_review') return '…';
		return '—';
	}

	function statusTitle(s: string, errorMsg: string | null): string {
		if (s === 'synced') return 'Synced';
		if (s === 'error') return errorMsg ? `Error: ${errorMsg}` : 'Sync error';
		if (s === 'syncing') return 'Sync in progress';
		if (s === 'pending_review') return 'Awaiting platform review';
		return 'Not synced';
	}

	async function syncAll() {
		syncing = true;
		try {
			await fetch('/api/sync/status', { method: 'POST' });
			await invalidateAll();
			startPolling();
		} finally {
			syncing = false;
		}
	}

	async function syncLocation(locationId: string) {
		syncingLocation = locationId;
		try {
			await fetch(`/api/locations/${locationId}/sync`, { method: 'POST' });
			await invalidateAll();
			startPolling();
		} finally {
			syncingLocation = null;
		}
	}

	function startPolling() {
		if (pollInterval) return;
		pollInterval = setInterval(async () => {
			await invalidateAll();
			if (!data.hasPendingJobs) stopPolling();
		}, 15000);
	}

	function stopPolling() {
		if (pollInterval) {
			clearInterval(pollInterval);
			pollInterval = null;
		}
	}

	onMount(() => {
		if (data.hasPendingJobs) startPolling();
	});

	onDestroy(() => stopPolling());

	$effect(() => {
		if (data.hasPendingJobs) startPolling();
		else stopPolling();
	});

	function relativeTime(date: Date | string): string {
		const d = typeof date === 'string' ? new Date(date) : date;
		const seconds = Math.floor((Date.now() - d.getTime()) / 1000);
		if (seconds < 60) return 'just now';
		if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
		if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
		return `${Math.floor(seconds / 86400)}d ago`;
	}
</script>

<div class="sync-page">
	<div class="page-header">
		<div>
			<h1>Sync Status</h1>
			<p class="subtitle">Listing status across all connected platforms</p>
		</div>
		<button
			class="btn btn-primary"
			onclick={syncAll}
			disabled={syncing || data.connectedPlatforms.length === 0}
		>
			{syncing ? 'Queuing…' : 'Sync All'}
		</button>
	</div>

	{#if data.connectedPlatforms.length === 0}
		<div class="empty-state">
			<p>No platforms connected. <a href="/settings/connections">Connect a platform</a> to start syncing.</p>
		</div>
	{:else}
		<!-- Summary bar -->
		<div class="summary-bar">
			<div class="summary-item synced">
				<span class="count">{data.summary.synced}</span>
				<span class="label">Synced</span>
			</div>
			<div class="summary-item syncing">
				<span class="count">{data.summary.syncing}</span>
				<span class="label">Syncing</span>
			</div>
			<div class="summary-item error">
				<span class="count">{data.summary.error}</span>
				<span class="label">Failed</span>
			</div>
			<div class="summary-item not-synced">
				<span class="count">{data.summary.notSynced}</span>
				<span class="label">Not synced</span>
			</div>
			<div class="summary-item total">
				<span class="count">{data.summary.total}</span>
				<span class="label">Total cells</span>
			</div>
		</div>

		{#if data.locationRows.length === 0}
			<div class="empty-state">
				<p>No locations found. <a href="/locations/new">Add a location</a> to get started.</p>
			</div>
		{:else}
			<!-- Status matrix table -->
			<div class="table-wrapper">
				<table class="sync-matrix">
					<thead>
						<tr>
							<th class="location-col">Location</th>
							{#each data.connectedPlatforms as platform}
								<th class="platform-col">{PLATFORM_LABELS[platform] ?? platform}</th>
							{/each}
							<th class="action-col"></th>
						</tr>
					</thead>
					<tbody>
						{#each data.locationRows as loc}
							<tr class:inactive={loc.status !== 'active'}>
								<td class="location-name">
									<a href="/locations/{loc.id}">{loc.name}</a>
									{#if loc.status !== 'active'}<span class="badge">{loc.status}</span>{/if}
								</td>
								{#each data.connectedPlatforms as platform}
									{@const cell = loc.platforms[platform]}
									<td class="status-cell">
										{#if cell}
											<span
												class="status-indicator {statusClass(cell.syncStatus)}"
												title={statusTitle(cell.syncStatus, cell.lastErrorMessage)}
											>
												{statusLabel(cell.syncStatus)}
											</span>
											{#if cell.syncStatus === 'synced' && cell.listingUrl}
												<a
													href={cell.listingUrl}
													target="_blank"
													rel="noopener noreferrer"
													class="listing-link"
													title="View live listing"
												>↗</a>
											{/if}
											{#if cell.lastSyncedAt}
												<span class="sync-time" title={new Date(cell.lastSyncedAt).toLocaleString()}>
													{relativeTime(cell.lastSyncedAt)}
												</span>
											{/if}
										{:else}
											<span class="status-indicator status-not-synced" title="Not synced">—</span>
										{/if}
									</td>
								{/each}
								<td class="action-col">
									<button
										class="btn btn-sm"
										onclick={() => syncLocation(loc.id)}
										disabled={syncingLocation === loc.id}
									>
										{syncingLocation === loc.id ? '…' : 'Sync'}
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
</div>

<style>
	.sync-page {
		max-width: 1100px;
		margin: 0 auto;
		padding: 1.5rem;
	}

	.page-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		margin-bottom: 1.5rem;
	}

	h1 {
		font-size: 1.5rem;
		font-weight: 600;
		margin: 0 0 0.25rem;
	}

	.subtitle {
		color: #6b7280;
		margin: 0;
		font-size: 0.875rem;
	}

	.summary-bar {
		display: flex;
		gap: 1rem;
		margin-bottom: 1.5rem;
		flex-wrap: wrap;
	}

	.summary-item {
		display: flex;
		flex-direction: column;
		align-items: center;
		background: #f9fafb;
		border: 1px solid #e5e7eb;
		border-radius: 0.5rem;
		padding: 0.75rem 1.25rem;
		min-width: 80px;
	}

	.summary-item .count {
		font-size: 1.5rem;
		font-weight: 700;
	}

	.summary-item .label {
		font-size: 0.75rem;
		color: #6b7280;
		margin-top: 0.125rem;
	}

	.summary-item.synced .count { color: #16a34a; }
	.summary-item.syncing .count { color: #2563eb; }
	.summary-item.error .count { color: #dc2626; }
	.summary-item.not-synced .count { color: #9ca3af; }
	.summary-item.total .count { color: #374151; }

	.table-wrapper {
		overflow-x: auto;
		border: 1px solid #e5e7eb;
		border-radius: 0.5rem;
	}

	.sync-matrix {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.875rem;
	}

	.sync-matrix th,
	.sync-matrix td {
		padding: 0.625rem 0.875rem;
		text-align: center;
		border-bottom: 1px solid #e5e7eb;
	}

	.sync-matrix th {
		background: #f9fafb;
		font-weight: 600;
		color: #374151;
		font-size: 0.8125rem;
	}

	.location-col {
		text-align: left !important;
		min-width: 180px;
	}

	.location-name {
		text-align: left !important;
	}

	.location-name a {
		color: #1d4ed8;
		text-decoration: none;
		font-weight: 500;
	}

	.location-name a:hover {
		text-decoration: underline;
	}

	.badge {
		display: inline-block;
		margin-left: 0.375rem;
		font-size: 0.6875rem;
		background: #f3f4f6;
		color: #6b7280;
		padding: 0.0625rem 0.375rem;
		border-radius: 9999px;
		border: 1px solid #e5e7eb;
	}

	.platform-col {
		min-width: 90px;
	}

	.status-cell {
		position: relative;
	}

	.status-indicator {
		display: inline-block;
		width: 1.5rem;
		height: 1.5rem;
		line-height: 1.5rem;
		border-radius: 50%;
		font-size: 0.75rem;
		font-weight: 600;
		text-align: center;
	}

	.status-synced { background: #dcfce7; color: #16a34a; }
	.status-error { background: #fee2e2; color: #dc2626; }
	.status-syncing { background: #dbeafe; color: #2563eb; }
	.status-pending { background: #fef9c3; color: #ca8a04; }
	.status-not-synced { background: #f3f4f6; color: #9ca3af; }

	.listing-link {
		margin-left: 0.25rem;
		font-size: 0.75rem;
		color: #6b7280;
		text-decoration: none;
	}

	.listing-link:hover { color: #1d4ed8; }

	.sync-time {
		display: block;
		font-size: 0.6875rem;
		color: #9ca3af;
		margin-top: 0.125rem;
	}

	.action-col {
		width: 70px;
	}

	.inactive {
		opacity: 0.6;
	}

	.empty-state {
		padding: 3rem;
		text-align: center;
		color: #6b7280;
		border: 1px dashed #e5e7eb;
		border-radius: 0.5rem;
	}

	.btn {
		padding: 0.5rem 1rem;
		border-radius: 0.375rem;
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		border: 1px solid #d1d5db;
		background: white;
		color: #374151;
	}

	.btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.btn-primary {
		background: #1d4ed8;
		color: white;
		border-color: #1d4ed8;
	}

	.btn-primary:hover:not(:disabled) {
		background: #1e40af;
	}

	.btn-sm {
		padding: 0.25rem 0.625rem;
		font-size: 0.8125rem;
	}
</style>

