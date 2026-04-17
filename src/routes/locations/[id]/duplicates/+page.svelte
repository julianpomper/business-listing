<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Toast from '$lib/components/Toast.svelte';

	let { data } = $props();
	const { location, duplicates } = $derived(data);

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);
	let scanning = $state(false);
	let updating = $state<string | null>(null);

	function showToast(message: string, type: 'success' | 'error') {
		toast = { message, type };
		setTimeout(() => (toast = null), 5000);
	}

	async function triggerScan() {
		scanning = true;
		try {
			const res = await fetch(`/api/locations/${location.id}/duplicates`, { method: 'POST' });
			if (!res.ok) throw new Error('Scan failed');
			showToast('Duplicate scan queued — check back in a moment', 'success');
			setTimeout(() => invalidateAll(), 3000);
		} catch {
			showToast('Failed to start scan', 'error');
		} finally {
			scanning = false;
		}
	}

	async function updateStatus(duplicateId: string, status: 'confirmed' | 'dismissed' | 'suppressed') {
		updating = duplicateId;
		try {
			const res = await fetch(`/api/locations/${location.id}/duplicates/${duplicateId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ status })
			});
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new Error(err.error ?? 'Update failed');
			}
			const label = status === 'suppressed' ? 'Suppression queued' : status === 'dismissed' ? 'Dismissed' : 'Confirmed';
			showToast(label, 'success');
			await invalidateAll();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Update failed', 'error');
		} finally {
			updating = null;
		}
	}

	const statusConfig: Record<string, { label: string; classes: string }> = {
		detected:   { label: 'Detected',   classes: 'bg-yellow-100 text-yellow-800' },
		confirmed:  { label: 'Confirmed',  classes: 'bg-orange-100 text-orange-800' },
		suppressed: { label: 'Suppressed', classes: 'bg-green-100 text-green-800' },
		dismissed:  { label: 'Dismissed',  classes: 'bg-gray-100 text-gray-600' },
		error:      { label: 'Error',      classes: 'bg-red-100 text-red-800' }
	};

	const activeDuplicates = $derived(duplicates.filter((d) => ['detected', 'confirmed', 'error'].includes(d.status)));
	const resolvedDuplicates = $derived(duplicates.filter((d) => ['suppressed', 'dismissed'].includes(d.status)));
</script>

<Toast bind:toast />

<div class="p-8 max-w-4xl">
	<!-- Breadcrumb -->
	<nav class="mb-6 text-sm text-gray-500 flex items-center gap-1">
		<a href="/locations" class="hover:text-gray-700">Locations</a>
		<span>/</span>
		<a href="/locations/{location.id}" class="hover:text-gray-700">{location.name}</a>
		<span>/</span>
		<span class="text-gray-900">Duplicates</span>
	</nav>

	<!-- Header -->
	<div class="flex items-center justify-between mb-6">
		<div>
			<h1 class="text-2xl font-bold text-gray-900">Duplicate Listings</h1>
			<p class="mt-1 text-sm text-gray-500">
				Manage duplicate listings detected across connected platforms for <strong>{location.name}</strong>.
			</p>
		</div>
		<button
			onclick={triggerScan}
			disabled={scanning}
			class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
		>
			{#if scanning}
				<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
				</svg>
				Scanning…
			{:else}
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
				</svg>
				Scan for duplicates
			{/if}
		</button>
	</div>

	<!-- Active duplicates -->
	{#if activeDuplicates.length === 0 && resolvedDuplicates.length === 0}
		<div class="bg-white border border-gray-200 rounded-xl p-10 text-center">
			<svg class="mx-auto w-10 h-10 text-gray-300 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
			<p class="text-gray-500 text-sm">No duplicates found. Run a scan to check all connected platforms.</p>
		</div>
	{:else}
		{#if activeDuplicates.length > 0}
			<section class="mb-8">
				<h2 class="text-base font-semibold text-gray-900 mb-3">
					Needs review
					<span class="ml-2 text-sm font-normal text-gray-500">({activeDuplicates.length})</span>
				</h2>
				<div class="space-y-3">
					{#each activeDuplicates as dup (dup.id)}
						<div class="bg-white border border-yellow-200 rounded-xl p-5">
							<div class="flex items-start justify-between gap-4">
								<div class="min-w-0">
									<div class="flex items-center gap-2 flex-wrap mb-1">
										<span class="text-sm font-medium text-gray-900">{dup.duplicateName ?? 'Unknown name'}</span>
										<span class="text-xs px-2 py-0.5 rounded-full font-medium {statusConfig[dup.status]?.classes ?? ''}">
											{statusConfig[dup.status]?.label ?? dup.status}
										</span>
										<span class="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 capitalize">
											{dup.platform}
										</span>
										{#if dup.similarityScore != null}
											<span class="text-xs text-gray-400">
												{Math.round(dup.similarityScore * 100)}% match
											</span>
										{/if}
									</div>
									{#if dup.duplicateAddress}
										<p class="text-xs text-gray-500 truncate">{dup.duplicateAddress}</p>
									{/if}
									{#if dup.duplicateUrl}
										<a
											href={dup.duplicateUrl}
											target="_blank"
											rel="noopener noreferrer"
											class="text-xs text-blue-600 hover:underline mt-0.5 inline-block"
										>
											View on platform ↗
										</a>
									{/if}
									{#if dup.status === 'error' && dup.errorMessage}
										<p class="text-xs text-red-600 mt-1">{dup.errorMessage}</p>
									{/if}
								</div>

								<div class="flex items-center gap-2 shrink-0">
									<button
										onclick={() => updateStatus(dup.id, 'confirmed')}
										disabled={updating === dup.id || dup.status === 'confirmed'}
										class="px-3 py-1.5 text-xs font-medium border border-orange-300 text-orange-700 rounded-lg hover:bg-orange-50 disabled:opacity-40 transition-colors"
									>
										Confirm duplicate
									</button>
									<button
										onclick={() => updateStatus(dup.id, 'suppressed')}
										disabled={updating === dup.id}
										class="px-3 py-1.5 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-40 transition-colors"
									>
										{updating === dup.id ? 'Working…' : 'Request suppression'}
									</button>
									<button
										onclick={() => updateStatus(dup.id, 'dismissed')}
										disabled={updating === dup.id}
										class="px-3 py-1.5 text-xs font-medium border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 disabled:opacity-40 transition-colors"
									>
										Dismiss
									</button>
								</div>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Resolved duplicates (collapsed) -->
		{#if resolvedDuplicates.length > 0}
			<details class="mt-4">
				<summary class="text-sm text-gray-500 cursor-pointer hover:text-gray-700 select-none">
					Resolved ({resolvedDuplicates.length})
				</summary>
				<div class="mt-3 space-y-2">
					{#each resolvedDuplicates as dup (dup.id)}
						<div class="bg-gray-50 border border-gray-200 rounded-xl px-5 py-3 flex items-center gap-3">
							<span class="text-sm text-gray-600">{dup.duplicateName ?? dup.duplicateExternalId}</span>
							<span class="text-xs text-gray-400 capitalize">{dup.platform}</span>
							<span class="ml-auto text-xs px-2 py-0.5 rounded-full font-medium {statusConfig[dup.status]?.classes ?? ''}">
								{statusConfig[dup.status]?.label ?? dup.status}
							</span>
						</div>
					{/each}
				</div>
			</details>
		{/if}
	{/if}
</div>
