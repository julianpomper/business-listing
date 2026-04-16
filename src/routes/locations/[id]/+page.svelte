<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import PlatformStatusBadge from '$lib/components/PlatformStatusBadge.svelte';
	import SyncButton from '$lib/components/SyncButton.svelte';
	import Toast from '$lib/components/Toast.svelte';

	let { data } = $props();
	const { location, listings, recentJobs, reviewStats } = $derived(data);

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);

	function showToast(message: string, type: 'success' | 'error') {
		toast = { message, type };
		setTimeout(() => (toast = null), 4000);
	}

	const statusConfig = {
		active: 'bg-green-100 text-green-700',
		draft: 'bg-gray-100 text-gray-600',
		suspended: 'bg-yellow-100 text-yellow-700',
		closed: 'bg-red-100 text-red-700'
	};

	const addressParts = $derived(
		[location.streetAddress, location.city, location.state, location.postalCode, location.countryCode]
			.filter(Boolean)
			.join(', ')
	);

	const jobStatusConfig = {
		pending: 'text-yellow-600 bg-yellow-50',
		active: 'text-blue-600 bg-blue-50 animate-pulse',
		completed: 'text-green-600 bg-green-50',
		failed: 'text-red-600 bg-red-50',
		cancelled: 'text-gray-500 bg-gray-50'
	};
</script>

<svelte:head>
	<title>{location.name} — ListFlow</title>
</svelte:head>

<!-- Toast -->
{#if toast}
	<div class="fixed top-4 right-4 z-50">
		<Toast message={toast.message} type={toast.type} onDismiss={() => (toast = null)} />
	</div>
{/if}

<div class="p-8">
	<!-- Header -->
	<div class="flex items-start justify-between gap-4 mb-6">
		<div>
			<a href="/locations" class="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
				</svg>
				Locations
			</a>
			<div class="flex items-center gap-3">
				<h1 class="text-2xl font-bold text-gray-900">{location.name}</h1>
				<span class="text-sm px-2.5 py-1 rounded-full font-medium {statusConfig[location.status]}">
					{location.status.charAt(0).toUpperCase() + location.status.slice(1)}
				</span>
			</div>
			{#if addressParts}
				<p class="mt-1 text-gray-500 text-sm">{addressParts}</p>
			{/if}
		</div>

		<div class="flex items-center gap-2 shrink-0">
			<SyncButton
				locationId={location.id}
				onSuccess={() => {
					showToast('Sync started successfully', 'success');
					setTimeout(() => invalidateAll(), 2000);
				}}
				onError={(msg) => showToast(msg, 'error')}
			/>
			<a
				href="/locations/{location.id}/edit"
				class="inline-flex items-center gap-2 px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
				</svg>
				Edit
			</a>
		</div>
	</div>

	<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
		<!-- Left column: details + platform listings -->
		<div class="lg:col-span-2 space-y-6">
			<!-- Business info -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Business information</h2>
				<dl class="space-y-3">
					{#if location.description}
						<div>
							<dt class="text-xs font-medium text-gray-500 uppercase tracking-wide">Description</dt>
							<dd class="mt-1 text-sm text-gray-900">{location.description}</dd>
						</div>
					{/if}
					{#if location.phone}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Phone</dt>
							<dd class="text-sm text-gray-900">{location.phoneFormatted ?? location.phone}</dd>
						</div>
					{/if}
					{#if location.email}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Email</dt>
							<dd class="text-sm text-gray-900">
								<a href="mailto:{location.email}" class="text-blue-600 hover:underline">{location.email}</a>
							</dd>
						</div>
					{/if}
					{#if location.website}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Website</dt>
							<dd class="text-sm">
								<a href={location.website} target="_blank" rel="noopener noreferrer" class="text-blue-600 hover:underline truncate block max-w-xs">
									{location.website}
								</a>
							</dd>
						</div>
					{/if}
					{#if location.timezone}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Timezone</dt>
							<dd class="text-sm text-gray-900">{location.timezone}</dd>
						</div>
					{/if}
					{#if location.storeCode}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Store code</dt>
							<dd class="text-sm text-gray-900 font-mono">{location.storeCode}</dd>
						</div>
					{/if}
				</dl>
			</div>

			<!-- Platform listings -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Platform listings</h2>
				{#if listings.length === 0}
					<p class="text-sm text-gray-500">No platform listings yet. Trigger a sync to publish this location.</p>
				{:else}
					<div class="space-y-3">
						{#each listings as listing}
							<div class="flex items-center justify-between p-3 rounded-lg border border-gray-100 bg-gray-50">
								<PlatformStatusBadge
									platform={listing.platform}
									status={listing.syncStatus}
									listingUrl={listing.listingUrl}
								/>
								<div class="text-xs text-gray-400">
									{#if listing.lastSyncedAt}
										Synced {new Date(listing.lastSyncedAt).toLocaleDateString()}
									{:else if listing.lastErrorAt}
										<span class="text-red-500">
											Error: {listing.lastErrorMessage?.slice(0, 60) ?? 'Unknown error'}
										</span>
									{:else}
										Never synced
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>

		<!-- Right column: stats + sync history -->
		<div class="space-y-6">
			<!-- Quick stats -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Overview</h2>
				<dl class="space-y-3">
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Platform listings</dt>
						<dd class="text-sm font-semibold text-gray-900">{listings.length}</dd>
					</div>
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Synced</dt>
						<dd class="text-sm font-semibold text-gray-900">
							{listings.filter((l) => l.syncStatus === 'synced').length}
						</dd>
					</div>
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Errors</dt>
						<dd class="text-sm font-semibold {listings.filter((l) => l.syncStatus === 'error').length > 0 ? 'text-red-600' : 'text-gray-900'}">
							{listings.filter((l) => l.syncStatus === 'error').length}
						</dd>
					</div>
					{#if reviewStats.total > 0}
						<div class="border-t border-gray-100 pt-3 flex justify-between items-center">
							<dt class="text-sm text-gray-500">Reviews</dt>
							<dd class="text-sm font-semibold text-gray-900">
								{reviewStats.total}
								{#if reviewStats.avgRating}
									<span class="text-yellow-500 ml-1">★ {reviewStats.avgRating}</span>
								{/if}
							</dd>
						</div>
					{/if}
					{#if location.lastSyncedAt}
						<div class="border-t border-gray-100 pt-3">
							<dt class="text-xs text-gray-400">Last synced</dt>
							<dd class="text-xs text-gray-600 mt-0.5">{new Date(location.lastSyncedAt).toLocaleString()}</dd>
						</div>
					{/if}
				</dl>
			</div>

			<!-- Sync history -->
			{#if recentJobs.length > 0}
				<div class="bg-white border border-gray-200 rounded-xl p-6">
					<h2 class="text-base font-semibold text-gray-900 mb-4">Sync history</h2>
					<div class="space-y-2">
						{#each recentJobs as job}
							<div class="flex items-center justify-between gap-2 text-xs">
								<div class="flex items-center gap-1.5">
									<span class="px-1.5 py-0.5 rounded text-xs font-medium {jobStatusConfig[job.status]}">
										{job.status}
									</span>
									<span class="text-gray-600 capitalize">{job.platform}</span>
									<span class="text-gray-400">·</span>
									<span class="text-gray-500">{job.jobType.replace('_', ' ')}</span>
								</div>
								<span class="text-gray-400 shrink-0">{new Date(job.createdAt).toLocaleDateString()}</span>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</div>
</div>
