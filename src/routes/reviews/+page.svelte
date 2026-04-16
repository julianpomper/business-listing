<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/stores';
	import StarRating from '$lib/components/StarRating.svelte';
	import Toast from '$lib/components/Toast.svelte';

	let { data } = $props();
	const { reviews, meta, stats, userLocations, filters } = $derived(data);

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);
	let replyingTo = $state<string | null>(null);
	let replyText = $state('');
	let replyLoading = $state(false);
	let editingReply = $state<string | null>(null);
	let editText = $state('');
	let editLoading = $state(false);
	let deleteLoading = $state<string | null>(null);

	// Filter state (controlled by URL params)
	let filterPlatform = $state(filters.platform ?? '');
	let filterStatus = $state(filters.status ?? '');
	let filterLocation = $state(filters.locationId ?? '');

	const REPLY_PLATFORMS = new Set(['google', 'facebook', 'yelp']);

	const platformLabels: Record<string, string> = {
		google: 'Google',
		facebook: 'Facebook',
		yelp: 'Yelp',
		apple: 'Apple',
		bing: 'Bing',
		tripadvisor: 'TripAdvisor',
		foursquare: 'Foursquare'
	};

	const statusConfig: Record<string, string> = {
		new: 'bg-blue-100 text-blue-700',
		read: 'bg-gray-100 text-gray-600',
		replied: 'bg-green-100 text-green-700',
		flagged: 'bg-yellow-100 text-yellow-700',
		archived: 'bg-gray-100 text-gray-400'
	};

	function showToast(message: string, type: 'success' | 'error') {
		toast = { message, type };
		setTimeout(() => (toast = null), 4000);
	}

	function applyFilters() {
		const params = new URLSearchParams();
		if (filterPlatform) params.set('platform', filterPlatform);
		if (filterStatus) params.set('status', filterStatus);
		if (filterLocation) params.set('locationId', filterLocation);
		goto(`/reviews?${params.toString()}`);
	}

	function clearFilters() {
		filterPlatform = '';
		filterStatus = '';
		filterLocation = '';
		goto('/reviews');
	}

	function goPage(p: number) {
		const url = new URL($page.url);
		url.searchParams.set('page', String(p));
		goto(url.toString());
	}

	async function submitReply(reviewId: string, locationId: string) {
		if (!replyText.trim()) return;
		replyLoading = true;
		try {
			const res = await fetch(`/api/locations/${locationId}/reviews/${reviewId}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text: replyText.trim() })
			});
			if (res.ok) {
				showToast('Reply posted', 'success');
				replyingTo = null;
				replyText = '';
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to post reply', 'error');
			}
		} finally {
			replyLoading = false;
		}
	}

	async function submitEditReply(reviewId: string, locationId: string) {
		if (!editText.trim()) return;
		editLoading = true;
		try {
			const res = await fetch(`/api/locations/${locationId}/reviews/${reviewId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text: editText.trim() })
			});
			if (res.ok) {
				showToast('Reply updated', 'success');
				editingReply = null;
				editText = '';
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to update reply', 'error');
			}
		} finally {
			editLoading = false;
		}
	}

	async function deleteReply(reviewId: string, locationId: string) {
		deleteLoading = reviewId;
		try {
			const res = await fetch(`/api/locations/${locationId}/reviews/${reviewId}`, {
				method: 'DELETE'
			});
			if (res.ok) {
				showToast('Reply deleted', 'success');
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to delete reply', 'error');
			}
		} finally {
			deleteLoading = null;
		}
	}

	async function updateStatus(reviewId: string, locationId: string, status: string) {
		await fetch(`/api/locations/${locationId}/reviews/${reviewId}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ status })
		});
		await invalidateAll();
	}
</script>

<svelte:head>
	<title>Reviews — ListFlow</title>
</svelte:head>

{#if toast}
	<div class="fixed top-4 right-4 z-50">
		<Toast message={toast.message} type={toast.type} onDismiss={() => (toast = null)} />
	</div>
{/if}

<div class="p-8">
	<!-- Header -->
	<div class="flex items-start justify-between gap-4 mb-6">
		<div>
			<h1 class="text-2xl font-bold text-gray-900">Reviews</h1>
			{#if stats.total > 0}
				<p class="mt-1 text-sm text-gray-500">
					{stats.total} review{stats.total === 1 ? '' : 's'}
					{#if stats.avgRating}
						· <span class="text-yellow-600 font-medium">★ {stats.avgRating}</span> avg
					{/if}
					across all locations
				</p>
			{/if}
		</div>
	</div>

	<!-- Filters -->
	<div class="bg-white border border-gray-200 rounded-xl p-4 mb-6">
		<div class="flex flex-wrap items-end gap-3">
			<div>
				<label class="block text-xs font-medium text-gray-500 mb-1">Platform</label>
				<select
					bind:value={filterPlatform}
					class="text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
				>
					<option value="">All platforms</option>
					{#each Object.entries(platformLabels) as [val, label]}
						<option value={val}>{label}</option>
					{/each}
				</select>
			</div>

			<div>
				<label class="block text-xs font-medium text-gray-500 mb-1">Status</label>
				<select
					bind:value={filterStatus}
					class="text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
				>
					<option value="">All statuses</option>
					<option value="new">New</option>
					<option value="read">Read</option>
					<option value="replied">Replied</option>
					<option value="flagged">Flagged</option>
					<option value="archived">Archived</option>
				</select>
			</div>

			{#if userLocations.length > 1}
				<div>
					<label class="block text-xs font-medium text-gray-500 mb-1">Location</label>
					<select
						bind:value={filterLocation}
						class="text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
					>
						<option value="">All locations</option>
						{#each userLocations as loc}
							<option value={loc.id}>{loc.name}</option>
						{/each}
					</select>
				</div>
			{/if}

			<button
				onclick={applyFilters}
				class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
			>
				Apply
			</button>

			{#if filterPlatform || filterStatus || filterLocation}
				<button
					onclick={clearFilters}
					class="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
				>
					Clear
				</button>
			{/if}
		</div>
	</div>

	<!-- Review list -->
	{#if reviews.length === 0}
		<div class="bg-white border border-gray-200 rounded-xl p-12 text-center">
			<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
			</svg>
			<p class="text-sm text-gray-500">No reviews found.</p>
			<p class="text-xs text-gray-400 mt-1">
				Go to a location and click "Fetch reviews" to pull from connected platforms.
			</p>
		</div>
	{:else}
		<div class="space-y-3">
			{#each reviews as review}
				<div class="bg-white border border-gray-200 rounded-xl p-5">
					<div class="flex items-start gap-4">
						<!-- Avatar -->
						{#if review.reviewerPhotoUrl}
							<img
								src={review.reviewerPhotoUrl}
								alt={review.reviewerName ?? 'Reviewer'}
								class="w-10 h-10 rounded-full object-cover shrink-0"
							/>
						{:else}
							<div class="w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center shrink-0">
								<span class="text-gray-500 text-sm font-medium">
									{review.reviewerName?.[0]?.toUpperCase() ?? '?'}
								</span>
							</div>
						{/if}

						<div class="flex-1 min-w-0">
							<!-- Meta row -->
							<div class="flex flex-wrap items-center gap-2 mb-1">
								<span class="font-medium text-gray-900 text-sm">
									{review.reviewerName ?? 'Anonymous'}
								</span>
								<span class="text-xs text-gray-400 capitalize">
									{platformLabels[review.platform] ?? review.platform}
								</span>
								<a
									href="/locations/{review.locationId}"
									class="text-xs text-blue-600 hover:underline"
								>
									{review.locationName}
								</a>
								{#if review.reviewedAt}
									<span class="text-xs text-gray-400">
										{new Date(review.reviewedAt).toLocaleDateString()}
									</span>
								{/if}
								<span class="text-xs px-2 py-0.5 rounded-full font-medium {statusConfig[review.status]}">
									{review.status}
								</span>
							</div>

							<StarRating rating={review.rating} size="sm" />

							{#if review.body}
								<p class="mt-2 text-sm text-gray-700">{review.body}</p>
							{/if}

							<!-- Existing reply -->
							{#if review.replyText && editingReply !== review.id}
								<div class="mt-3 pl-3 border-l-2 border-blue-200">
									<div class="flex items-center justify-between gap-2">
										<p class="text-xs text-gray-500 font-medium">Your reply
											{#if review.repliedAt}
												· {new Date(review.repliedAt).toLocaleDateString()}
											{/if}
										</p>
										{#if REPLY_PLATFORMS.has(review.platform)}
											<div class="flex gap-1">
												<button
													onclick={() => { editingReply = review.id; editText = review.replyText ?? ''; }}
													class="text-xs text-blue-600 hover:text-blue-700 px-1.5 py-0.5 rounded hover:bg-blue-50 transition-colors"
												>
													Edit
												</button>
												<button
													onclick={() => deleteReply(review.id, review.locationId)}
													disabled={deleteLoading === review.id}
													class="text-xs text-red-500 hover:text-red-600 px-1.5 py-0.5 rounded hover:bg-red-50 transition-colors disabled:opacity-50"
												>
													{deleteLoading === review.id ? 'Deleting…' : 'Delete'}
												</button>
											</div>
										{/if}
									</div>
									<p class="text-sm text-gray-600 mt-0.5">{review.replyText}</p>
								</div>
							{/if}

							<!-- Edit reply form -->
							{#if editingReply === review.id}
								<div class="mt-3">
									<textarea
										bind:value={editText}
										rows="3"
										placeholder="Edit your reply…"
										maxlength="4000"
										class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
									></textarea>
									<div class="flex items-center justify-between mt-2">
										<div class="flex gap-2">
											<button
												onclick={() => submitEditReply(review.id, review.locationId)}
												disabled={editLoading || !editText.trim()}
												class="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
											>
												{editLoading ? 'Saving…' : 'Save reply'}
											</button>
											<button
												onclick={() => { editingReply = null; editText = ''; }}
												class="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-900 transition-colors"
											>
												Cancel
											</button>
										</div>
										<span class="text-xs text-gray-400">{editText.length}/4000</span>
									</div>
								</div>
							{/if}

							<!-- New reply form -->
							{#if replyingTo === review.id}
								<div class="mt-3">
									<textarea
										bind:value={replyText}
										rows="3"
										placeholder="Write your reply…"
										maxlength="4000"
										class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
									></textarea>
									<div class="flex items-center justify-between mt-2">
										<div class="flex gap-2">
											<button
												onclick={() => submitReply(review.id, review.locationId)}
												disabled={replyLoading || !replyText.trim()}
												class="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
											>
												{replyLoading ? 'Posting…' : 'Post reply'}
											</button>
											<button
												onclick={() => { replyingTo = null; replyText = ''; }}
												class="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-900 transition-colors"
											>
												Cancel
											</button>
										</div>
										<span class="text-xs text-gray-400">{replyText.length}/4000</span>
									</div>
								</div>
							{/if}
						</div>

						<!-- Actions -->
						<div class="flex items-center gap-2 shrink-0">
							{#if !review.replyText && REPLY_PLATFORMS.has(review.platform)}
								<button
									onclick={() => { replyingTo = review.id; replyText = ''; }}
									class="text-xs text-blue-600 hover:text-blue-700 px-2 py-1 rounded hover:bg-blue-50 transition-colors"
								>
									Reply
								</button>
							{/if}
							<select
								value={review.status}
								onchange={(e) => updateStatus(review.id, review.locationId, (e.target as HTMLSelectElement).value)}
								class="text-xs border border-gray-200 rounded px-1.5 py-1 text-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
							>
								<option value="new">New</option>
								<option value="read">Read</option>
								<option value="replied">Replied</option>
								<option value="flagged">Flagged</option>
								<option value="archived">Archived</option>
							</select>
						</div>
					</div>
				</div>
			{/each}
		</div>

		<!-- Pagination -->
		{#if meta.totalPages > 1}
			<div class="flex items-center justify-between mt-6">
				<p class="text-sm text-gray-500">
					Showing {(meta.page - 1) * meta.pageSize + 1}–{Math.min(meta.page * meta.pageSize, meta.total)} of {meta.total}
				</p>
				<div class="flex gap-2">
					<button
						onclick={() => goPage(meta.page - 1)}
						disabled={meta.page <= 1}
						class="px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 disabled:opacity-40 transition-colors"
					>
						Previous
					</button>
					<button
						onclick={() => goPage(meta.page + 1)}
						disabled={meta.page >= meta.totalPages}
						class="px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 disabled:opacity-40 transition-colors"
					>
						Next
					</button>
				</div>
			</div>
		{/if}
	{/if}
</div>
