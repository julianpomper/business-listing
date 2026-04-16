<script lang="ts">
	import { enhance } from '$app/forms';

	let { form } = $props();

	let submitting = $state(false);

	function handleSubmit() {
		submitting = true;
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			if (result.type !== 'redirect') submitting = false;
			await update();
		};
	}
</script>

<svelte:head>
	<title>Invite member — ListFlow</title>
</svelte:head>

<div class="max-w-lg">
	<div class="flex items-center gap-2 mb-6">
		<a
			href="/settings/users"
			class="text-sm text-gray-500 hover:text-gray-900 transition-colors"
		>
			← Users
		</a>
	</div>

	<h2 class="text-lg font-semibold text-gray-900 mb-1">Invite a team member</h2>
	<p class="text-sm text-gray-500 mb-6">
		They will receive an email with a link to set their password and access the account.
	</p>

	<form method="POST" action="?/invite" use:enhance={handleSubmit} class="space-y-4">
		<div>
			<label for="email" class="block text-sm font-medium text-gray-700 mb-1">
				Email address <span class="text-red-500">*</span>
			</label>
			<input
				id="email"
				name="email"
				type="email"
				required
				value={form?.fields?.email ?? ''}
				placeholder="colleague@example.com"
				class="w-full px-3 py-2 border {form?.errors?.email ? 'border-red-400' : 'border-gray-300'} rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
			/>
			{#if form?.errors?.email}
				<p class="mt-1 text-xs text-red-600">{form.errors.email[0]}</p>
			{/if}
		</div>

		<div>
			<label for="name" class="block text-sm font-medium text-gray-700 mb-1">Name (optional)</label>
			<input
				id="name"
				name="name"
				type="text"
				value={form?.fields?.name ?? ''}
				placeholder="Jane Smith"
				class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
			/>
		</div>

		<div>
			<label for="role" class="block text-sm font-medium text-gray-700 mb-1">Role</label>
			<select
				id="role"
				name="role"
				class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
			>
				<option value="viewer" selected={form?.fields?.role === 'viewer' || !form?.fields?.role}>Viewer — can view locations and listings</option>
				<option value="editor" selected={form?.fields?.role === 'editor'}>Editor — can edit locations and listings</option>
				<option value="admin" selected={form?.fields?.role === 'admin'}>Admin — can manage team and settings</option>
			</select>
		</div>

		<div class="pt-2 flex items-center gap-3">
			<button
				type="submit"
				disabled={submitting}
				class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{submitting ? 'Sending invite…' : 'Send invite'}
			</button>
			<a
				href="/settings/users"
				class="text-sm text-gray-500 hover:text-gray-900 transition-colors"
			>
				Cancel
			</a>
		</div>
	</form>
</div>
