<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';

	let { data, form } = $props();

	let showCreateModal = $state(false);
	let createdKey = $state<string | null>(null);
	let createdKeyName = $state('');
	let copied = $state(false);
	let creating = $state(false);

	$effect(() => {
		if (form?.success && form.createdKey) {
			createdKey = form.createdKey;
			createdKeyName = form.createdName ?? '';
			showCreateModal = false;
		}
	});

	function openCreate() {
		showCreateModal = true;
		createdKey = null;
	}

	function closeCreated() {
		createdKey = null;
		invalidateAll();
	}

	async function copyKey() {
		if (!createdKey) return;
		await navigator.clipboard.writeText(createdKey);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}

	function formatDate(d: string | Date | null) {
		if (!d) return '—';
		return new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' });
	}
</script>

<svelte:head>
	<title>API Keys — ListFlow</title>
</svelte:head>

<div>
	<div class="flex items-center justify-between mb-6">
		<div>
			<h2 class="text-lg font-semibold text-gray-900">API Keys</h2>
			<p class="text-sm text-gray-500 mt-0.5">
				Use API keys to access ListFlow programmatically.
			</p>
		</div>
		<button
			onclick={openCreate}
			class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
			</svg>
			New API key
		</button>
	</div>

	{#if form?.error}
		<div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
			{form.error}
		</div>
	{/if}

	{#if data.keys.length === 0}
		<div class="border border-dashed border-gray-200 rounded-xl p-12 text-center">
			<svg class="mx-auto w-10 h-10 text-gray-300 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
			</svg>
			<p class="text-sm text-gray-500">No API keys yet.</p>
			<p class="text-xs text-gray-400 mt-1">Create one to access the API programmatically.</p>
		</div>
	{:else}
		<div class="border border-gray-200 rounded-xl overflow-hidden bg-white">
			<table class="w-full text-sm">
				<thead>
					<tr class="bg-gray-50 border-b border-gray-200">
						<th class="text-left px-4 py-3 font-medium text-gray-600">Name</th>
						<th class="text-left px-4 py-3 font-medium text-gray-600">Key prefix</th>
						<th class="text-left px-4 py-3 font-medium text-gray-600">Scopes</th>
						<th class="text-left px-4 py-3 font-medium text-gray-600">Last used</th>
						<th class="text-left px-4 py-3 font-medium text-gray-600">Expires</th>
						<th class="text-left px-4 py-3 font-medium text-gray-600">Created</th>
						<th class="px-4 py-3"></th>
					</tr>
				</thead>
				<tbody class="divide-y divide-gray-100">
					{#each data.keys as apiKey}
						<tr class="hover:bg-gray-50 transition-colors">
							<td class="px-4 py-3 font-medium text-gray-900">{apiKey.name}</td>
							<td class="px-4 py-3">
								<code class="text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded font-mono">
									{apiKey.keyPrefix}
								</code>
							</td>
							<td class="px-4 py-3">
								{#each apiKey.scopes as scope}
									<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 mr-1">
										{scope}
									</span>
								{/each}
							</td>
							<td class="px-4 py-3 text-gray-500 text-xs">{formatDate(apiKey.lastUsedAt)}</td>
							<td class="px-4 py-3 text-gray-500 text-xs">{formatDate(apiKey.expiresAt)}</td>
							<td class="px-4 py-3 text-gray-500 text-xs">{formatDate(apiKey.createdAt)}</td>
							<td class="px-4 py-3">
								<form
									method="POST"
									action="?/revoke"
									use:enhance
									onsubmit={(e) => {
										if (!confirm(`Revoke "${apiKey.name}"? This cannot be undone.`)) {
											e.preventDefault();
										}
									}}
								>
									<input type="hidden" name="id" value={apiKey.id} />
									<button
										type="submit"
										class="text-xs text-red-500 hover:text-red-700 transition-colors px-2 py-1 rounded hover:bg-red-50"
									>
										Revoke
									</button>
								</form>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

<!-- Create modal -->
{#if showCreateModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
		<div class="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
			<h3 class="text-base font-semibold text-gray-900 mb-4">Create API key</h3>

			<form
				method="POST"
				action="?/create"
				use:enhance={() => {
					creating = true;
					return async ({ update }) => {
						creating = false;
						await update();
					};
				}}
				class="space-y-4"
			>
				<div>
					<label for="key-name" class="block text-sm font-medium text-gray-700 mb-1">Name</label>
					<input
						id="key-name"
						name="name"
						type="text"
						required
						placeholder="e.g. CI/CD pipeline"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
					/>
				</div>

				<div>
					<label for="key-expiry" class="block text-sm font-medium text-gray-700 mb-1">
						Expires at <span class="text-gray-400 font-normal">(optional)</span>
					</label>
					<input
						id="key-expiry"
						name="expiresAt"
						type="datetime-local"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
					/>
				</div>

				<div class="flex gap-3 justify-end pt-2">
					<button
						type="button"
						onclick={() => (showCreateModal = false)}
						class="px-4 py-2 text-sm text-gray-600 hover:text-gray-800 transition-colors"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={creating}
						class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
					>
						{creating ? 'Creating…' : 'Create'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Show key once modal -->
{#if createdKey}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
		<div class="bg-white rounded-xl shadow-xl w-full max-w-lg p-6">
			<div class="flex items-start gap-3 mb-4">
				<div class="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center shrink-0">
					<svg class="w-4 h-4 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
					</svg>
				</div>
				<div>
					<h3 class="text-base font-semibold text-gray-900">API key created</h3>
					<p class="text-sm text-gray-500 mt-0.5">
						Copy <strong>{createdKeyName}</strong> now — it will not be shown again.
					</p>
				</div>
			</div>

			<div class="bg-gray-50 border border-gray-200 rounded-lg p-3 font-mono text-xs text-gray-800 break-all mb-4 select-all">
				{createdKey}
			</div>

			<div class="flex gap-3 justify-end">
				<button
					onclick={copyKey}
					class="inline-flex items-center gap-2 px-4 py-2 border border-gray-300 text-sm text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
				>
					{#if copied}
						<svg class="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
						</svg>
						Copied!
					{:else}
						<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
						</svg>
						Copy
					{/if}
				</button>
				<button
					onclick={closeCreated}
					class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
				>
					Done
				</button>
			</div>
		</div>
	</div>
{/if}
