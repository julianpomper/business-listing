<script lang="ts">
	interface Props {
		locationId: string;
		disabled?: boolean;
		onSuccess?: () => void;
		onError?: (message: string) => void;
	}

	let { locationId, disabled = false, onSuccess, onError }: Props = $props();

	let loading = $state(false);

	async function triggerSync() {
		if (loading || disabled) return;
		loading = true;
		try {
			const res = await fetch(`/api/locations/${locationId}/sync`, { method: 'POST' });
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				onError?.(body.message ?? 'Sync failed. Please try again.');
			} else {
				onSuccess?.();
			}
		} catch {
			onError?.('Network error. Please try again.');
		} finally {
			loading = false;
		}
	}
</script>

<button
	onclick={triggerSync}
	disabled={loading || disabled}
	class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
>
	{#if loading}
		<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
			<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
			<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
		</svg>
		Syncing…
	{:else}
		<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
			<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
		</svg>
		Sync now
	{/if}
</button>
