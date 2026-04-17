<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Toast from '$lib/components/Toast.svelte';

	let { data } = $props();
	const templates = $derived(data.templates);

	let creating = $state(false);
	let newName = $state('');
	let newDesc = $state('');
	let errorMessage = $state('');
	let successMessage = $state('');

	async function createTemplate() {
		if (!newName.trim()) return;
		creating = true;
		errorMessage = '';
		try {
			const res = await fetch('/api/hour-templates', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: newName.trim(), description: newDesc.trim() || undefined })
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.error ?? 'Failed to create template';
				return;
			}
			newName = '';
			newDesc = '';
			successMessage = 'Template created';
			await invalidateAll();
		} catch {
			errorMessage = 'Network error. Please try again.';
		} finally {
			creating = false;
		}
	}

	async function deleteTemplate(id: string, name: string) {
		if (!confirm(`Delete template "${name}"? This cannot be undone.`)) return;
		errorMessage = '';
		try {
			const res = await fetch(`/api/hour-templates/${id}`, { method: 'DELETE' });
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				errorMessage = body.error ?? 'Failed to delete template';
				return;
			}
			successMessage = `"${name}" deleted`;
			await invalidateAll();
		} catch {
			errorMessage = 'Network error. Please try again.';
		}
	}
</script>

<svelte:head>
	<title>Hour Templates — ListFlow</title>
</svelte:head>

<div>
	<div class="mb-6">
		<h2 class="text-lg font-semibold text-gray-900">Hour Templates</h2>
		<p class="mt-1 text-sm text-gray-500">
			Create reusable sets of regular, special, and holiday hours. Apply them to any location with
			one click.
		</p>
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

	<!-- Create form -->
	<div class="mb-6 bg-white border border-gray-200 rounded-xl p-5">
		<h3 class="text-sm font-medium text-gray-700 mb-3">New template</h3>
		<div class="flex flex-col gap-3">
			<div class="flex gap-3">
				<input
					type="text"
					bind:value={newName}
					placeholder="Template name (e.g. Standard Week)"
					class="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
					onkeydown={(e) => e.key === 'Enter' && createTemplate()}
				/>
				<button
					onclick={createTemplate}
					disabled={creating || !newName.trim()}
					class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					{creating ? 'Creating…' : 'Create'}
				</button>
			</div>
			<input
				type="text"
				bind:value={newDesc}
				placeholder="Description (optional)"
				class="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
			/>
		</div>
	</div>

	<!-- Template list -->
	{#if templates.length === 0}
		<div class="text-center py-12 text-gray-500 text-sm">
			No templates yet. Create one above to get started.
		</div>
	{:else}
		<div class="space-y-3">
			{#each templates as template (template.id)}
				<div
					class="flex items-center justify-between bg-white border border-gray-200 rounded-xl px-5 py-4"
				>
					<div class="min-w-0">
						<a
							href="/settings/hour-templates/{template.id}"
							class="text-sm font-medium text-gray-900 hover:text-blue-600 hover:underline"
						>
							{template.name}
						</a>
						{#if template.description}
							<p class="mt-0.5 text-xs text-gray-500 truncate">{template.description}</p>
						{/if}
						<p class="mt-0.5 text-xs text-gray-400">
							{template.entryCount}
							{template.entryCount === 1 ? 'entry' : 'entries'}
						</p>
					</div>
					<div class="flex items-center gap-2 shrink-0 ml-4">
						<a
							href="/settings/hour-templates/{template.id}"
							class="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
						>
							Edit
						</a>
						<button
							onclick={() => deleteTemplate(template.id, template.name)}
							class="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
						>
							Delete
						</button>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
