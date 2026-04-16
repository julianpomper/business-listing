<script lang="ts">
	import { goto } from '$app/navigation';
	import LocationForm from '$lib/components/LocationForm.svelte';
	import Toast from '$lib/components/Toast.svelte';

	let loading = $state(false);
	let errorMessage = $state('');

	async function handleSubmit(data: Record<string, unknown>) {
		loading = true;
		errorMessage = '';
		try {
			const res = await fetch('/api/locations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(data)
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.message ?? 'Failed to create location';
				return;
			}
			const { data: location } = await res.json();
			goto(`/locations/${location.id}`);
		} catch {
			errorMessage = 'Network error. Please try again.';
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>New location — ListFlow</title>
</svelte:head>

<div class="p-8 max-w-2xl">
	<div class="mb-6">
		<a href="/locations" class="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
			</svg>
			Locations
		</a>
		<h1 class="text-2xl font-bold text-gray-900">Add location</h1>
		<p class="mt-1 text-gray-500">Create a new business listing</p>
	</div>

	{#if errorMessage}
		<div class="mb-6">
			<Toast message={errorMessage} type="error" onDismiss={() => (errorMessage = '')} />
		</div>
	{/if}

	<div class="bg-white border border-gray-200 rounded-xl p-6">
		<LocationForm {loading} onSubmit={handleSubmit} submitLabel="Create location" />
	</div>
</div>
