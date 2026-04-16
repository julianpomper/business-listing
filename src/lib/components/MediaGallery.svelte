<script lang="ts">
	import { invalidateAll } from '$app/navigation';

	interface MediaItem {
		id: string;
		type: string;
		status: string;
		url: string | null;
		originalFilename: string | null;
		altText: string | null;
		fileSizeBytes: number | null;
		createdAt: string | Date;
	}

	let {
		locationId,
		items = [],
		onToast
	}: {
		locationId: string;
		items: MediaItem[];
		onToast: (message: string, type: 'success' | 'error') => void;
	} = $props();

	let uploading = $state(false);
	let dragOver = $state(false);
	let deletingId = $state<string | null>(null);
	let syncingId = $state<string | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);
	let selectedType = $state<'photo' | 'logo' | 'cover'>('photo');

	async function uploadFile(file: File) {
		uploading = true;
		try {
			const formData = new FormData();
			formData.append('file', file);
			formData.append('type', selectedType);
			formData.append('altText', file.name.replace(/\.[^.]+$/, ''));

			const res = await fetch(`/api/locations/${locationId}/media`, {
				method: 'POST',
				body: formData
			});

			if (res.ok) {
				onToast('Photo uploaded successfully', 'success');
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				onToast(body.error ?? 'Upload failed', 'error');
			}
		} finally {
			uploading = false;
		}
	}

	async function handleFileChange(e: Event) {
		const target = e.target as HTMLInputElement;
		const file = target.files?.[0];
		if (file) await uploadFile(file);
		if (fileInput) fileInput.value = '';
	}

	function handleDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const file = e.dataTransfer?.files[0];
		if (file) uploadFile(file);
	}

	async function deleteMedia(mediaId: string) {
		if (!confirm('Remove this photo?')) return;
		deletingId = mediaId;
		try {
			const res = await fetch(`/api/locations/${locationId}/media/${mediaId}`, {
				method: 'DELETE'
			});
			if (res.ok) {
				onToast('Photo removed', 'success');
				await invalidateAll();
			} else {
				onToast('Failed to remove photo', 'error');
			}
		} finally {
			deletingId = null;
		}
	}

	async function syncMedia(mediaId: string) {
		syncingId = mediaId;
		try {
			const res = await fetch(`/api/locations/${locationId}/media/${mediaId}/sync`, {
				method: 'POST'
			});
			if (res.ok) {
				onToast('Sync queued for all platforms', 'success');
			} else {
				onToast('Failed to queue sync', 'error');
			}
		} finally {
			syncingId = null;
		}
	}

	function formatSize(bytes: number | null): string {
		if (!bytes) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
		return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	}
</script>

<div class="bg-white border border-gray-200 rounded-xl p-6">
	<div class="flex items-center justify-between mb-4">
		<h2 class="text-base font-semibold text-gray-900">Photos & Media</h2>
		<div class="flex items-center gap-2">
			<select
				bind:value={selectedType}
				class="text-sm border border-gray-300 rounded-md px-2 py-1 text-gray-700"
			>
				<option value="photo">Photo</option>
				<option value="logo">Logo</option>
				<option value="cover">Cover</option>
			</select>
			<button
				onclick={() => fileInput?.click()}
				disabled={uploading}
				class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{#if uploading}
					<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"></path>
					</svg>
					Uploading…
				{:else}
					<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
					</svg>
					Add photo
				{/if}
			</button>
		</div>
	</div>

	<!-- Hidden file input -->
	<input
		bind:this={fileInput}
		type="file"
		accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
		class="hidden"
		onchange={handleFileChange}
	/>

	<!-- Drop zone (shown when no items) or drag overlay -->
	{#if items.length === 0}
		<div
			class="border-2 border-dashed rounded-xl p-10 text-center transition-colors {dragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-300'}"
			role="button"
			tabindex="0"
			ondragover={(e) => { e.preventDefault(); dragOver = true; }}
			ondragleave={() => { dragOver = false; }}
			ondrop={handleDrop}
			onclick={() => fileInput?.click()}
			onkeydown={(e) => e.key === 'Enter' && fileInput?.click()}
		>
			<svg class="mx-auto w-10 h-10 text-gray-300 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
					d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
			</svg>
			<p class="text-sm text-gray-500">Drag & drop a photo here, or <span class="text-blue-600">click to browse</span></p>
			<p class="text-xs text-gray-400 mt-1">JPEG, PNG, WebP, GIF, AVIF — up to 10 MB</p>
		</div>
	{:else}
		<!-- Photo grid -->
		<div
			class="grid grid-cols-2 sm:grid-cols-3 gap-3"
			ondragover={(e) => { e.preventDefault(); dragOver = true; }}
			ondragleave={() => { dragOver = false; }}
			ondrop={handleDrop}
		>
			{#each items as item (item.id)}
				<div class="group relative rounded-lg overflow-hidden bg-gray-100 aspect-square">
					{#if item.url}
						<img
							src={item.url}
							alt={item.altText ?? item.originalFilename ?? 'Location photo'}
							class="w-full h-full object-cover"
							loading="lazy"
						/>
					{:else}
						<div class="w-full h-full flex items-center justify-center text-gray-300">
							<svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
									d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
							</svg>
						</div>
					{/if}

					<!-- Type badge -->
					<span class="absolute top-1.5 left-1.5 text-xs px-1.5 py-0.5 rounded bg-black/50 text-white capitalize">
						{item.type}
					</span>

					<!-- Hover overlay with actions -->
					<div class="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100">
						<button
							onclick={() => syncMedia(item.id)}
							disabled={syncingId === item.id}
							title="Sync to platforms"
							class="p-1.5 bg-white rounded-full text-gray-700 hover:bg-blue-50 hover:text-blue-600 transition-colors disabled:opacity-50"
						>
							<svg class="w-4 h-4 {syncingId === item.id ? 'animate-spin' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
							</svg>
						</button>
						<button
							onclick={() => deleteMedia(item.id)}
							disabled={deletingId === item.id}
							title="Delete photo"
							class="p-1.5 bg-white rounded-full text-gray-700 hover:bg-red-50 hover:text-red-600 transition-colors disabled:opacity-50"
						>
							<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
							</svg>
						</button>
					</div>

					<!-- File size -->
					{#if item.fileSizeBytes}
						<span class="absolute bottom-1.5 right-1.5 text-xs px-1 py-0.5 rounded bg-black/40 text-white">
							{formatSize(item.fileSizeBytes)}
						</span>
					{/if}
				</div>
			{/each}

			<!-- Add another photo card -->
			<button
				onclick={() => fileInput?.click()}
				disabled={uploading}
				class="relative rounded-lg border-2 border-dashed border-gray-300 aspect-square flex flex-col items-center justify-center text-gray-400 hover:border-blue-400 hover:text-blue-500 transition-colors disabled:opacity-50"
			>
				<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
				</svg>
				<span class="text-xs mt-1">Add photo</span>
			</button>
		</div>
	{/if}

	{#if items.length > 0}
		<p class="text-xs text-gray-400 mt-3">{items.length} photo{items.length !== 1 ? 's' : ''} · Hover for actions · Syncs to connected platforms</p>
	{/if}
</div>
