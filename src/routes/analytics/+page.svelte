<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import type { PageData } from './$types.js';
	import type { LocationAnalyticsSummary } from '$lib/server/analytics.js';
	import MetricCard from '$lib/components/analytics/MetricCard.svelte';
	import Sparkline from '$lib/components/analytics/Sparkline.svelte';

	let { data }: { data: PageData } = $props();

	const PLATFORMS = [
		{ value: '', label: 'All Platforms' },
		{ value: 'google', label: 'Google' },
		{ value: 'facebook', label: 'Facebook' },
		{ value: 'apple', label: 'Apple' },
		{ value: 'bing', label: 'Bing' },
		{ value: 'yelp', label: 'Yelp' }
	];

	const PRESETS = [
		{ label: '7 days', days: 7 },
		{ label: '30 days', days: 30 },
		{ label: '90 days', days: 90 }
	];

	let startDate = $state(data.startDate);
	let endDate = $state(data.endDate);
	let platform = $state(data.platform ?? '');
	let syncing = $state(false);
	let syncMessage = $state('');

	function applyPreset(days: number) {
		const end = new Date();
		const start = new Date(end);
		start.setDate(start.getDate() - days);
		startDate = start.toISOString().split('T')[0];
		endDate = end.toISOString().split('T')[0];
		applyFilters();
	}

	function applyFilters() {
		const params = new URLSearchParams($page.url.searchParams);
		params.set('startDate', startDate);
		params.set('endDate', endDate);
		if (platform) {
			params.set('platform', platform);
		} else {
			params.delete('platform');
		}
		goto(`/analytics?${params}`, { invalidateAll: true });
	}

	async function triggerSync() {
		syncing = true;
		syncMessage = '';
		try {
			const res = await fetch('/api/analytics', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ days: 30 })
			});
			const data = await res.json();
			if (res.ok) {
				syncMessage = `Queued ${data.queued} sync job(s). Data will refresh shortly.`;
			} else {
				syncMessage = 'Failed to trigger sync. Please try again.';
			}
		} catch {
			syncMessage = 'Failed to trigger sync. Please try again.';
		} finally {
			syncing = false;
		}
	}

	function exportCsv() {
		const params = new URLSearchParams({ startDate, endDate });
		if (platform) params.set('platform', platform);
		window.location.href = `/api/analytics/export?${params}`;
	}

	function formatNumber(n: number): string {
		if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
		if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
		return n.toLocaleString();
	}

	// Derive top/bottom 5 locations
	const topLocations = $derived(data.perLocation.slice(0, 5));
	const bottomLocations = $derived([...data.perLocation].reverse().slice(0, 5));
</script>

<svelte:head>
	<title>Analytics — ListFlow</title>
</svelte:head>

<div class="p-6 max-w-7xl mx-auto">
	<!-- Header -->
	<div class="flex items-center justify-between mb-6">
		<div>
			<h1 class="text-2xl font-bold text-gray-900">Analytics</h1>
			<p class="text-sm text-gray-500 mt-1">Impressions, clicks, calls &amp; direction requests across all platforms</p>
		</div>
		<div class="flex gap-2">
			<button
				onclick={exportCsv}
				class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
				</svg>
				Export CSV
			</button>
			<button
				onclick={triggerSync}
				disabled={syncing}
				class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{#if syncing}
					<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
					</svg>
					Syncing…
				{:else}
					<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
					</svg>
					Sync Now
				{/if}
			</button>
		</div>
	</div>

	{#if syncMessage}
		<div class="mb-4 p-3 bg-blue-50 border border-blue-200 text-blue-800 rounded-lg text-sm">
			{syncMessage}
		</div>
	{/if}

	<!-- Filters -->
	<div class="bg-white border border-gray-200 rounded-xl p-4 mb-6">
		<div class="flex flex-wrap gap-4 items-end">
			<div>
				<label for="startDate" class="block text-xs font-medium text-gray-500 mb-1">Start Date</label>
				<input
					id="startDate"
					type="date"
					bind:value={startDate}
					class="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
				/>
			</div>
			<div>
				<label for="endDate" class="block text-xs font-medium text-gray-500 mb-1">End Date</label>
				<input
					id="endDate"
					type="date"
					bind:value={endDate}
					class="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
				/>
			</div>
			<div>
				<label for="platform" class="block text-xs font-medium text-gray-500 mb-1">Platform</label>
				<select
					id="platform"
					bind:value={platform}
					class="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
				>
					{#each PLATFORMS as p}
						<option value={p.value}>{p.label}</option>
					{/each}
				</select>
			</div>
			<div class="flex gap-2">
				{#each PRESETS as preset}
					<button
						onclick={() => applyPreset(preset.days)}
						class="px-3 py-2 text-sm font-medium text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
					>
						{preset.label}
					</button>
				{/each}
			</div>
			<button
				onclick={applyFilters}
				class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors"
			>
				Apply
			</button>
		</div>
	</div>

	<!-- Summary Cards -->
	<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
		<MetricCard
			title="Total Impressions"
			value={formatNumber(data.summary.totalImpressions)}
			description="Views across all platforms"
			color="blue"
		/>
		<MetricCard
			title="Website Clicks"
			value={formatNumber(data.summary.totalWebsiteClicks)}
			description="Clicks to your website"
			color="green"
		/>
		<MetricCard
			title="Call Clicks"
			value={formatNumber(data.summary.totalCallClicks)}
			description="Taps on phone number"
			color="yellow"
		/>
		<MetricCard
			title="Direction Requests"
			value={formatNumber(data.summary.totalDirectionRequests)}
			description="Requests for directions"
			color="purple"
		/>
	</div>

	{#if data.perLocation.length === 0}
		<!-- Empty state -->
		<div class="bg-white border border-gray-200 rounded-xl p-12 text-center">
			<svg class="w-12 h-12 text-gray-300 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
			</svg>
			<h3 class="text-lg font-semibold text-gray-700 mb-2">No analytics data yet</h3>
			<p class="text-sm text-gray-500 mb-4">
				Click "Sync Now" to fetch performance data from your connected platforms, or wait for the next scheduled sync.
			</p>
			<button
				onclick={triggerSync}
				disabled={syncing}
				class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{syncing ? 'Syncing…' : 'Sync Now'}
			</button>
		</div>
	{:else}
		<!-- Per-location breakdown table -->
		<div class="bg-white border border-gray-200 rounded-xl overflow-hidden mb-8">
			<div class="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
				<h2 class="text-base font-semibold text-gray-900">Location Breakdown</h2>
				<span class="text-sm text-gray-500">{data.perLocation.length} locations</span>
			</div>
			<div class="overflow-x-auto">
				<table class="w-full text-sm">
					<thead>
						<tr class="bg-gray-50 border-b border-gray-200">
							<th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Location</th>
							<th class="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Impressions</th>
							<th class="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Website Clicks</th>
							<th class="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Call Clicks</th>
							<th class="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Directions</th>
							<th class="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Trend</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-gray-200">
						{#each data.perLocation as loc (loc.locationId)}
							<tr class="hover:bg-gray-50 transition-colors">
								<td class="px-6 py-4">
									<a
										href={`/locations/${loc.locationId}`}
										class="font-medium text-gray-900 hover:text-blue-600 transition-colors"
									>
										{loc.locationName}
									</a>
								</td>
								<td class="px-6 py-4 text-right font-mono text-gray-700">
									{formatNumber(loc.totalImpressions)}
								</td>
								<td class="px-6 py-4 text-right font-mono text-gray-700">
									{formatNumber(loc.totalWebsiteClicks)}
								</td>
								<td class="px-6 py-4 text-right font-mono text-gray-700">
									{formatNumber(loc.totalCallClicks)}
								</td>
								<td class="px-6 py-4 text-right font-mono text-gray-700">
									{formatNumber(loc.totalDirectionRequests)}
								</td>
								<td class="px-6 py-4 text-right">
									<Sparkline data={loc.dailyImpressions} width={80} height={28} />
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>

		<!-- Top / Bottom performers -->
		<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
			<!-- Top performers -->
			<div class="bg-white border border-gray-200 rounded-xl overflow-hidden">
				<div class="px-6 py-4 border-b border-gray-200">
					<h2 class="text-base font-semibold text-gray-900">Top Performing Locations</h2>
					<p class="text-xs text-gray-500 mt-0.5">By total impressions</p>
				</div>
				<div class="divide-y divide-gray-100">
					{#each topLocations as loc, i (loc.locationId)}
						<div class="px-6 py-3 flex items-center justify-between">
							<div class="flex items-center gap-3">
								<span class="w-6 h-6 flex items-center justify-center rounded-full bg-blue-50 text-blue-700 text-xs font-bold">{i + 1}</span>
								<span class="text-sm font-medium text-gray-800">{loc.locationName}</span>
							</div>
							<span class="text-sm font-mono text-gray-600">{formatNumber(loc.totalImpressions)}</span>
						</div>
					{/each}
					{#if topLocations.length === 0}
						<div class="px-6 py-4 text-sm text-gray-400 text-center">No data</div>
					{/if}
				</div>
			</div>

			<!-- Bottom performers -->
			<div class="bg-white border border-gray-200 rounded-xl overflow-hidden">
				<div class="px-6 py-4 border-b border-gray-200">
					<h2 class="text-base font-semibold text-gray-900">Lowest Performing Locations</h2>
					<p class="text-xs text-gray-500 mt-0.5">By total impressions</p>
				</div>
				<div class="divide-y divide-gray-100">
					{#each bottomLocations as loc, i (loc.locationId)}
						<div class="px-6 py-3 flex items-center justify-between">
							<div class="flex items-center gap-3">
								<span class="w-6 h-6 flex items-center justify-center rounded-full bg-red-50 text-red-600 text-xs font-bold">{i + 1}</span>
								<span class="text-sm font-medium text-gray-800">{loc.locationName}</span>
							</div>
							<span class="text-sm font-mono text-gray-600">{formatNumber(loc.totalImpressions)}</span>
						</div>
					{/each}
					{#if bottomLocations.length === 0}
						<div class="px-6 py-4 text-sm text-gray-400 text-center">No data</div>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</div>
