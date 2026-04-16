<script lang="ts">
	type SyncStatus = 'not_synced' | 'syncing' | 'synced' | 'error' | 'pending_review';
	type Platform = 'google' | 'facebook' | 'apple' | 'bing' | 'yelp' | 'tripadvisor' | 'foursquare';

	interface Props {
		platform: Platform;
		status: SyncStatus;
		listingUrl?: string | null;
	}

	let { platform, status, listingUrl }: Props = $props();

	const platformLabels: Record<Platform, string> = {
		google: 'Google',
		facebook: 'Facebook',
		apple: 'Apple',
		bing: 'Bing',
		yelp: 'Yelp',
		tripadvisor: 'TripAdvisor',
		foursquare: 'Foursquare'
	};

	const statusConfig: Record<SyncStatus, { label: string; classes: string; dot: string }> = {
		synced: {
			label: 'Synced',
			classes: 'bg-green-50 text-green-700 border-green-200',
			dot: 'bg-green-500'
		},
		syncing: {
			label: 'Syncing',
			classes: 'bg-blue-50 text-blue-700 border-blue-200',
			dot: 'bg-blue-500 animate-pulse'
		},
		error: {
			label: 'Error',
			classes: 'bg-red-50 text-red-700 border-red-200',
			dot: 'bg-red-500'
		},
		pending_review: {
			label: 'Pending',
			classes: 'bg-yellow-50 text-yellow-700 border-yellow-200',
			dot: 'bg-yellow-500'
		},
		not_synced: {
			label: 'Not synced',
			classes: 'bg-gray-50 text-gray-600 border-gray-200',
			dot: 'bg-gray-400'
		}
	};

	const config = $derived(statusConfig[status]);
	const label = $derived(platformLabels[platform]);
</script>

<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium {config.classes}">
	<span class="w-1.5 h-1.5 rounded-full {config.dot}"></span>
	{#if listingUrl}
		<a href={listingUrl} target="_blank" rel="noopener noreferrer" class="hover:underline">
			{label}
		</a>
	{:else}
		{label}
	{/if}
	<span class="opacity-60">·</span>
	{config.label}
</div>
