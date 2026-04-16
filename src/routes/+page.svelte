<script lang="ts">
	import StatsWidget from '$lib/components/StatsWidget.svelte';
	import LocationCard from '$lib/components/LocationCard.svelte';

	let { data } = $props();
	const { stats, recentActivity, healthSummary } = $derived(data);

	const gradeBar = {
		excellent: 'bg-green-500',
		good: 'bg-blue-500',
		fair: 'bg-yellow-400',
		poor: 'bg-red-500'
	} as const;
</script>

<svelte:head>
	<title>Dashboard — ListFlow</title>
</svelte:head>

<div class="p-8">
	<div class="mb-8">
		<h1 class="text-2xl font-bold text-gray-900">Dashboard</h1>
		<p class="mt-1 text-gray-500">Overview of your business listings</p>
	</div>

	<!-- Stats -->
	<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
		<StatsWidget label="Total locations" value={stats.total} color="blue">
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" class="w-5 h-5">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
			</svg>
		</StatsWidget>

		<StatsWidget label="Active" value={stats.active} color="green" sub="Published locations">
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" class="w-5 h-5">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
		</StatsWidget>

		<StatsWidget label="Synced listings" value={stats.syncedListings} color="green" sub="Across all platforms">
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" class="w-5 h-5">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
			</svg>
		</StatsWidget>

		<StatsWidget
			label="Sync errors"
			value={stats.errorListings}
			color={stats.errorListings > 0 ? 'red' : 'gray'}
			sub="Need attention"
		>
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" class="w-5 h-5">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
		</StatsWidget>
	</div>

	<!-- Listing health overview -->
	{#if healthSummary.totalLocations > 0}
		<div class="bg-white border border-gray-200 rounded-xl p-6 mb-6">
			<div class="flex items-center justify-between mb-4">
				<div>
					<h2 class="text-base font-semibold text-gray-900">Listing health</h2>
					<p class="text-sm text-gray-500 mt-0.5">Average score across {healthSummary.totalLocations} location{healthSummary.totalLocations === 1 ? '' : 's'}</p>
				</div>
				<div class="text-3xl font-bold text-gray-900">{healthSummary.averageScore}<span class="text-lg text-gray-400 font-normal">/100</span></div>
			</div>

			<!-- Grade breakdown bars -->
			<div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
				{#each [
					{ grade: 'excellent', label: 'Excellent', count: healthSummary.excellent, color: 'text-green-700 bg-green-50' },
					{ grade: 'good',      label: 'Good',      count: healthSummary.good,      color: 'text-blue-700 bg-blue-50'  },
					{ grade: 'fair',      label: 'Fair',      count: healthSummary.fair,      color: 'text-yellow-700 bg-yellow-50' },
					{ grade: 'poor',      label: 'Poor',      count: healthSummary.poor,      color: 'text-red-700 bg-red-50'    }
				] as item}
					<div class="rounded-lg p-3 {item.color}">
						<div class="text-2xl font-bold">{item.count}</div>
						<div class="text-xs font-medium mt-0.5">{item.label}</div>
					</div>
				{/each}
			</div>

			<!-- Bottom-scoring locations -->
			{#if healthSummary.locations.filter((l) => l.score < 65).length > 0}
				<div class="mt-4 pt-4 border-t border-gray-100">
					<p class="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Needs attention</p>
					<div class="space-y-2">
						{#each healthSummary.locations.filter((l) => l.score < 65).slice(0, 5) as loc}
							<a href="/locations/{loc.id}" class="flex items-center gap-3 hover:bg-gray-50 rounded-lg px-2 py-1 -mx-2 transition-colors">
								<div class="w-8 h-1.5 bg-gray-100 rounded-full overflow-hidden">
									<div class="h-full rounded-full {gradeBar[loc.grade]}" style="width: {loc.score}%"></div>
								</div>
								<span class="text-sm text-gray-700 flex-1 truncate">{loc.name}</span>
								<span class="text-xs font-medium text-gray-500 shrink-0">{loc.score}</span>
							</a>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	<!-- Recent activity + quick actions -->
	<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
		<!-- Recent locations -->
		<div class="lg:col-span-2">
			<div class="flex items-center justify-between mb-4">
				<h2 class="text-base font-semibold text-gray-900">Recent locations</h2>
				<a href="/locations" class="text-sm text-blue-600 hover:text-blue-700 font-medium">
					View all →
				</a>
			</div>

			{#if recentActivity.length === 0}
				<div class="bg-white border border-gray-200 rounded-xl p-8 text-center">
					<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
					</svg>
					<p class="text-gray-500 text-sm">No locations yet</p>
					<a
						href="/locations/new"
						class="mt-3 inline-block text-sm text-blue-600 hover:text-blue-700 font-medium"
					>
						Add your first location →
					</a>
				</div>
			{:else}
				<div class="space-y-3">
					{#each recentActivity as location}
						<LocationCard {location} />
					{/each}
				</div>
			{/if}
		</div>

		<!-- Quick actions -->
		<div>
			<h2 class="text-base font-semibold text-gray-900 mb-4">Quick actions</h2>
			<div class="space-y-3">
				<a
					href="/locations/new"
					class="flex items-center gap-3 p-4 bg-white border border-gray-200 rounded-xl hover:border-blue-300 hover:shadow-sm transition-all group"
				>
					<div class="w-9 h-9 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center group-hover:bg-blue-100 transition-colors">
						<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
						</svg>
					</div>
					<div>
						<p class="text-sm font-medium text-gray-900">Add location</p>
						<p class="text-xs text-gray-500">Create a new business listing</p>
					</div>
				</a>

				<a
					href="/locations"
					class="flex items-center gap-3 p-4 bg-white border border-gray-200 rounded-xl hover:border-blue-300 hover:shadow-sm transition-all group"
				>
					<div class="w-9 h-9 bg-purple-50 text-purple-600 rounded-lg flex items-center justify-center group-hover:bg-purple-100 transition-colors">
						<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
						</svg>
					</div>
					<div>
						<p class="text-sm font-medium text-gray-900">Manage locations</p>
						<p class="text-xs text-gray-500">View, edit and sync listings</p>
					</div>
				</a>

				{#if stats.draft > 0}
					<a
						href="/locations?status=draft"
						class="flex items-center gap-3 p-4 bg-yellow-50 border border-yellow-200 rounded-xl hover:border-yellow-300 transition-all group"
					>
						<div class="w-9 h-9 bg-yellow-100 text-yellow-700 rounded-lg flex items-center justify-center">
							<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
							</svg>
						</div>
						<div>
							<p class="text-sm font-medium text-yellow-800">{stats.draft} draft{stats.draft === 1 ? '' : 's'}</p>
							<p class="text-xs text-yellow-600">Ready to publish</p>
						</div>
					</a>
				{/if}
			</div>
		</div>
	</div>
</div>
