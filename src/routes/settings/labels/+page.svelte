<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { LocationLabel } from '$lib/server/db/schema/location_labels.js';

	let { data } = $props();
	const labels = $derived(data.labels as LocationLabel[]);

	// ── Create ────────────────────────────────────────────────────────────────────
	let newName = $state('');
	let newColor = $state('#3b82f6');
	let newDescription = $state('');
	let isCreating = $state(false);
	let createError = $state('');

	async function createLabel() {
		if (!newName.trim()) return;
		isCreating = true;
		createError = '';
		try {
			const res = await fetch('/api/labels', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: newName.trim(),
					color: newColor || undefined,
					description: newDescription.trim() || undefined
				})
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				createError = body?.error ?? 'Failed to create label';
				return;
			}
			newName = '';
			newDescription = '';
			await invalidateAll();
		} finally {
			isCreating = false;
		}
	}

	// ── Edit ──────────────────────────────────────────────────────────────────────
	let editingId = $state<string | null>(null);
	let editName = $state('');
	let editColor = $state('');
	let editDescription = $state('');
	let isSaving = $state(false);
	let editError = $state('');

	function startEdit(label: LocationLabel) {
		editingId = label.id;
		editName = label.name;
		editColor = label.color ?? '#3b82f6';
		editDescription = label.description ?? '';
		editError = '';
	}

	function cancelEdit() {
		editingId = null;
		editError = '';
	}

	async function saveEdit(id: string) {
		if (!editName.trim()) return;
		isSaving = true;
		editError = '';
		try {
			const res = await fetch(`/api/labels/${id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: editName.trim(),
					color: editColor || undefined,
					description: editDescription.trim() || undefined
				})
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				editError = body?.error ?? 'Failed to update label';
				return;
			}
			editingId = null;
			await invalidateAll();
		} finally {
			isSaving = false;
		}
	}

	// ── Delete ────────────────────────────────────────────────────────────────────
	let deletingId = $state<string | null>(null);
	let isDeleting = $state(false);

	async function deleteLabel(id: string) {
		isDeleting = true;
		try {
			const res = await fetch(`/api/labels/${id}`, { method: 'DELETE' });
			if (res.ok) {
				deletingId = null;
				await invalidateAll();
			}
		} finally {
			isDeleting = false;
		}
	}
</script>

<svelte:head>
	<title>Labels — Settings — ListFlow</title>
</svelte:head>

<div>
	<div class="mb-6">
		<h2 class="text-lg font-semibold text-gray-900">Location Labels</h2>
		<p class="mt-1 text-sm text-gray-500">
			Create labels to group and filter your locations (e.g. "North Region", "Tier-1 stores").
		</p>
	</div>

	<!-- Create new label -->
	<div class="bg-white border border-gray-200 rounded-xl p-5 mb-6">
		<h3 class="text-sm font-medium text-gray-900 mb-3">New label</h3>
		{#if createError}
			<p class="mb-2 text-sm text-red-600">{createError}</p>
		{/if}
		<div class="flex gap-3 items-end flex-wrap">
			<div class="flex-1 min-w-[150px]">
				<label class="block text-xs font-medium text-gray-700 mb-1" for="new-label-name">Name</label>
				<input
					id="new-label-name"
					type="text"
					bind:value={newName}
					placeholder="e.g. North Region"
					maxlength="100"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
				/>
			</div>
			<div>
				<label class="block text-xs font-medium text-gray-700 mb-1" for="new-label-color">Color</label>
				<input
					id="new-label-color"
					type="color"
					bind:value={newColor}
					class="h-9 w-14 px-1 py-1 border border-gray-300 rounded-lg cursor-pointer"
				/>
			</div>
			<div class="flex-1 min-w-[180px]">
				<label class="block text-xs font-medium text-gray-700 mb-1" for="new-label-desc">Description (optional)</label>
				<input
					id="new-label-desc"
					type="text"
					bind:value={newDescription}
					placeholder="e.g. All locations in the northern region"
					maxlength="500"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
				/>
			</div>
			<button
				type="button"
				onclick={createLabel}
				disabled={!newName.trim() || isCreating}
				class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
			>
				{isCreating ? 'Creating…' : 'Create label'}
			</button>
		</div>
	</div>

	<!-- Labels list -->
	{#if labels.length === 0}
		<div class="bg-white border border-gray-200 rounded-xl p-10 text-center">
			<svg class="w-10 h-10 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
			</svg>
			<p class="text-sm text-gray-500">No labels yet. Create your first label above.</p>
		</div>
	{:else}
		<div class="bg-white border border-gray-200 rounded-xl overflow-hidden">
			<ul class="divide-y divide-gray-100">
				{#each labels as label (label.id)}
					<li class="p-4">
						{#if editingId === label.id}
							<!-- Edit form -->
							<div class="flex gap-3 items-end flex-wrap">
								<div class="flex-1 min-w-[150px]">
									<input
										type="text"
										bind:value={editName}
										maxlength="100"
										class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
									/>
								</div>
								<div>
									<input
										type="color"
										bind:value={editColor}
										class="h-9 w-14 px-1 py-1 border border-gray-300 rounded-lg cursor-pointer"
									/>
								</div>
								<div class="flex-1 min-w-[180px]">
									<input
										type="text"
										bind:value={editDescription}
										placeholder="Description (optional)"
										maxlength="500"
										class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
									/>
								</div>
								<div class="flex gap-2">
									<button
										type="button"
										onclick={() => saveEdit(label.id)}
										disabled={!editName.trim() || isSaving}
										class="px-3 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
									>
										{isSaving ? 'Saving…' : 'Save'}
									</button>
									<button
										type="button"
										onclick={cancelEdit}
										class="px-3 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
									>
										Cancel
									</button>
								</div>
							</div>
							{#if editError}
								<p class="mt-1 text-sm text-red-600">{editError}</p>
							{/if}
						{:else if deletingId === label.id}
							<!-- Confirm delete -->
							<div class="flex items-center justify-between gap-4">
								<p class="text-sm text-gray-700">
									Delete <strong>{label.name}</strong>? Assignments to locations will also be removed.
								</p>
								<div class="flex gap-2 shrink-0">
									<button
										type="button"
										onclick={() => deleteLabel(label.id)}
										disabled={isDeleting}
										class="px-3 py-1.5 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50"
									>
										{isDeleting ? 'Deleting…' : 'Delete'}
									</button>
									<button
										type="button"
										onclick={() => (deletingId = null)}
										class="px-3 py-1.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
									>
										Cancel
									</button>
								</div>
							</div>
						{:else}
							<!-- Display row -->
							<div class="flex items-center justify-between gap-4">
								<div class="flex items-center gap-3 min-w-0">
									<span
										class="w-4 h-4 rounded-full shrink-0 border border-black/10"
										style={label.color ? `background-color: ${label.color}` : 'background-color: #94a3b8'}
									></span>
									<div class="min-w-0">
										<span class="text-sm font-medium text-gray-900">{label.name}</span>
										{#if label.description}
											<p class="text-xs text-gray-500 truncate">{label.description}</p>
										{/if}
									</div>
								</div>
								<div class="flex items-center gap-2 shrink-0">
									<button
										type="button"
										onclick={() => startEdit(label)}
										class="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
										aria-label="Edit {label.name}"
									>
										<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
											<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
										</svg>
									</button>
									<button
										type="button"
										onclick={() => (deletingId = label.id)}
										class="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
										aria-label="Delete {label.name}"
									>
										<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
											<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
										</svg>
									</button>
								</div>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>
