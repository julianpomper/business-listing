<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Toast from '$lib/components/Toast.svelte';

	let { data } = $props();
	const template = $derived(data.template);
	const hours = $derived(data.hours);

	// ── Edit template name/description ──────────────────────────────────────────
	let editingMeta = $state(false);
	let metaName = $state('');
	let metaDesc = $state('');
	let savingMeta = $state(false);

	function startEditMeta() {
		metaName = template.name;
		metaDesc = template.description ?? '';
		editingMeta = true;
	}

	async function saveMeta() {
		savingMeta = true;
		errorMessage = '';
		try {
			const res = await fetch(`/api/hour-templates/${template.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: metaName.trim(),
					description: metaDesc.trim() || undefined
				})
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.error ?? 'Failed to save';
				return;
			}
			editingMeta = false;
			await invalidateAll();
		} catch {
			errorMessage = 'Network error. Please try again.';
		} finally {
			savingMeta = false;
		}
	}

	// ── Add hour entry form ─────────────────────────────────────────────────────
	const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const FULL_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

	let addType = $state<'regular' | 'special' | 'holiday'>('regular');
	let addDayOfWeek = $state(1);
	let addOpenTime = $state('09:00');
	let addCloseTime = $state('17:00');
	let addIsClosed = $state(false);
	let addIs24Hours = $state(false);
	let addSpecialDate = $state('');
	let addLabel = $state('');
	let adding = $state(false);

	let errorMessage = $state('');
	let successMessage = $state('');

	async function addEntry() {
		adding = true;
		errorMessage = '';
		try {
			const payload: Record<string, unknown> = { type: addType, isClosed: addIsClosed, is24Hours: addIs24Hours };
			if (addType === 'regular') payload.dayOfWeek = addDayOfWeek;
			if (addType === 'special' || addType === 'holiday') {
				payload.specialDate = addSpecialDate;
				payload.label = addLabel || undefined;
			}
			if (!addIsClosed && !addIs24Hours) {
				payload.openTime = addOpenTime;
				payload.closeTime = addCloseTime;
			}

			const res = await fetch(`/api/hour-templates/${template.id}/hours`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.error ?? (body.details ? JSON.stringify(body.details) : 'Failed to add entry');
				return;
			}
			successMessage = 'Entry added';
			// Reset form
			addIsClosed = false;
			addIs24Hours = false;
			addOpenTime = '09:00';
			addCloseTime = '17:00';
			addSpecialDate = '';
			addLabel = '';
			await invalidateAll();
		} catch {
			errorMessage = 'Network error. Please try again.';
		} finally {
			adding = false;
		}
	}

	async function deleteEntry(entryId: string) {
		errorMessage = '';
		try {
			const res = await fetch(`/api/hour-templates/${template.id}/hours/${entryId}`, {
				method: 'DELETE'
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.error ?? 'Failed to delete entry';
				return;
			}
			await invalidateAll();
		} catch {
			errorMessage = 'Network error. Please try again.';
		}
	}

	// ── Helpers ─────────────────────────────────────────────────────────────────
	function formatEntry(entry: (typeof hours)[number]): string {
		if (entry.isClosed) return 'Closed';
		if (entry.is24Hours) return 'Open 24 hours';
		if (entry.openTime && entry.closeTime) return `${entry.openTime} – ${entry.closeTime}`;
		return '—';
	}

	const regularHours = $derived(hours.filter((h) => h.type === 'regular'));
	const specialHours = $derived(hours.filter((h) => h.type === 'special'));
	const holidayHours = $derived(hours.filter((h) => h.type === 'holiday'));
</script>

<svelte:head>
	<title>{template.name} — Hour Templates — ListFlow</title>
</svelte:head>

<div>
	<!-- Back link + header -->
	<div class="mb-6">
		<a
			href="/settings/hour-templates"
			class="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2"
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
			</svg>
			Hour Templates
		</a>

		{#if editingMeta}
			<div class="flex flex-col gap-2 mt-1">
				<input
					type="text"
					bind:value={metaName}
					class="text-2xl font-bold text-gray-900 border-b-2 border-blue-500 focus:outline-none bg-transparent"
				/>
				<input
					type="text"
					bind:value={metaDesc}
					placeholder="Description (optional)"
					class="text-sm text-gray-500 border-b border-gray-300 focus:outline-none bg-transparent"
				/>
				<div class="flex gap-2 mt-1">
					<button
						onclick={saveMeta}
						disabled={savingMeta || !metaName.trim()}
						class="rounded-lg bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
					>
						{savingMeta ? 'Saving…' : 'Save'}
					</button>
					<button
						onclick={() => (editingMeta = false)}
						class="rounded-lg border border-gray-200 px-3 py-1 text-sm text-gray-600 hover:bg-gray-50"
					>
						Cancel
					</button>
				</div>
			</div>
		{:else}
			<div class="flex items-start justify-between">
				<div>
					<h2 class="text-2xl font-bold text-gray-900">{template.name}</h2>
					{#if template.description}
						<p class="mt-1 text-sm text-gray-500">{template.description}</p>
					{/if}
				</div>
				<button
					onclick={startEditMeta}
					class="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 shrink-0 ml-4"
				>
					Rename
				</button>
			</div>
		{/if}
	</div>

	{#if errorMessage}
		<div class="mb-4">
			<Toast message={errorMessage} type="error" onDismiss={() => (errorMessage = '')} />
		</div>
	{/if}
	{#if successMessage}
		<div class="mb-4">
			<Toast message={successMessage} type="success" onDismiss={() => (successMessage = '')} />
		</div>
	{/if}

	<!-- Add entry form -->
	<div class="mb-6 bg-white border border-gray-200 rounded-xl p-5">
		<h3 class="text-sm font-medium text-gray-700 mb-4">Add hours entry</h3>
		<div class="space-y-3">
			<!-- Type selector -->
			<div class="flex gap-2">
				{#each (['regular', 'special', 'holiday'] as const) as t}
					<button
						onclick={() => (addType = t)}
						class="px-3 py-1.5 text-xs font-medium rounded-lg capitalize {addType === t
							? 'bg-blue-600 text-white'
							: 'border border-gray-200 text-gray-600 hover:bg-gray-50'}"
					>
						{t}
					</button>
				{/each}
			</div>

			{#if addType === 'regular'}
				<div>
					<label class="block text-xs text-gray-600 mb-1">Day of week</label>
					<select
						bind:value={addDayOfWeek}
						class="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
					>
						{#each FULL_DAY_NAMES as name, i}
							<option value={i}>{name}</option>
						{/each}
					</select>
				</div>
			{:else}
				<div class="flex gap-3">
					<div class="flex-1">
						<label class="block text-xs text-gray-600 mb-1">Date (YYYY-MM-DD)</label>
						<input
							type="date"
							bind:value={addSpecialDate}
							class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
						/>
					</div>
					<div class="flex-1">
						<label class="block text-xs text-gray-600 mb-1">Label (optional)</label>
						<input
							type="text"
							bind:value={addLabel}
							placeholder="e.g. Christmas Day"
							class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
						/>
					</div>
				</div>
			{/if}

			<div class="flex gap-4">
				<label class="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
					<input type="checkbox" bind:checked={addIsClosed} class="rounded" />
					Closed
				</label>
				<label class="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
					<input type="checkbox" bind:checked={addIs24Hours} class="rounded" />
					Open 24 hours
				</label>
			</div>

			{#if !addIsClosed && !addIs24Hours}
				<div class="flex gap-3 items-end">
					<div>
						<label class="block text-xs text-gray-600 mb-1">Open</label>
						<input
							type="time"
							bind:value={addOpenTime}
							class="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
						/>
					</div>
					<span class="text-gray-400 pb-2">–</span>
					<div>
						<label class="block text-xs text-gray-600 mb-1">Close</label>
						<input
							type="time"
							bind:value={addCloseTime}
							class="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
						/>
					</div>
				</div>
			{/if}

			<button
				onclick={addEntry}
				disabled={adding}
				class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
			>
				{adding ? 'Adding…' : 'Add entry'}
			</button>
		</div>
	</div>

	<!-- Regular hours -->
	{#if regularHours.length > 0}
		<div class="mb-5">
			<h3 class="text-sm font-semibold text-gray-700 mb-2 uppercase tracking-wide">Regular hours</h3>
			<div class="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
				{#each regularHours as entry (entry.id)}
					<div class="flex items-center justify-between px-4 py-3">
						<div>
							<span class="text-sm font-medium text-gray-900"
								>{FULL_DAY_NAMES[entry.dayOfWeek ?? 0]}</span
							>
							<span class="ml-3 text-sm text-gray-500">{formatEntry(entry)}</span>
						</div>
						<button
							onclick={() => deleteEntry(entry.id)}
							class="text-xs text-red-500 hover:text-red-700 hover:underline"
						>
							Remove
						</button>
					</div>
				{/each}
			</div>
		</div>
	{/if}

	<!-- Special hours -->
	{#if specialHours.length > 0}
		<div class="mb-5">
			<h3 class="text-sm font-semibold text-gray-700 mb-2 uppercase tracking-wide">Special hours</h3>
			<div class="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
				{#each specialHours as entry (entry.id)}
					<div class="flex items-center justify-between px-4 py-3">
						<div>
							<span class="text-sm font-medium text-gray-900">{entry.specialDate}</span>
							{#if entry.label}
								<span class="ml-2 text-xs text-gray-400">({entry.label})</span>
							{/if}
							<span class="ml-3 text-sm text-gray-500">{formatEntry(entry)}</span>
						</div>
						<button
							onclick={() => deleteEntry(entry.id)}
							class="text-xs text-red-500 hover:text-red-700 hover:underline"
						>
							Remove
						</button>
					</div>
				{/each}
			</div>
		</div>
	{/if}

	<!-- Holiday hours -->
	{#if holidayHours.length > 0}
		<div class="mb-5">
			<h3 class="text-sm font-semibold text-gray-700 mb-2 uppercase tracking-wide">Holiday hours</h3>
			<div class="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
				{#each holidayHours as entry (entry.id)}
					<div class="flex items-center justify-between px-4 py-3">
						<div>
							<span class="text-sm font-medium text-gray-900">{entry.specialDate}</span>
							{#if entry.label}
								<span class="ml-2 text-xs text-gray-400">({entry.label})</span>
							{/if}
							<span class="ml-3 text-sm text-gray-500">{formatEntry(entry)}</span>
						</div>
						<button
							onclick={() => deleteEntry(entry.id)}
							class="text-xs text-red-500 hover:text-red-700 hover:underline"
						>
							Remove
						</button>
					</div>
				{/each}
			</div>
		</div>
	{/if}

	{#if hours.length === 0}
		<div class="text-center py-10 text-gray-400 text-sm">
			No hours added yet. Use the form above to add entries to this template.
		</div>
	{/if}
</div>
