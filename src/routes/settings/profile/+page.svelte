<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
	const { profile } = $derived(data);

	let saving = $state(false);
	let saved = $state(false);

	function handleSubmit() {
		saving = true;
		saved = false;
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			saving = false;
			if (result.type === 'success') saved = true;
			await update();
		};
	}
</script>

<svelte:head>
	<title>Profile — ListFlow</title>
</svelte:head>

<div class="max-w-lg">
	<h2 class="text-lg font-semibold text-gray-900 mb-1">Your profile</h2>
	<p class="text-sm text-gray-500 mb-6">Update your display name and email address.</p>

	<form method="POST" action="?/update" use:enhance={handleSubmit}>
		<div class="space-y-4">
			<div>
				<label for="name" class="block text-sm font-medium text-gray-700 mb-1">Display name</label>
				<input
					id="name"
					name="name"
					type="text"
					value={profile?.name ?? ''}
					placeholder="Your name"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
				/>
				{#if form?.error?.name}
					<p class="mt-1 text-xs text-red-600">{form.error.name[0]}</p>
				{/if}
			</div>

			<div>
				<label for="email" class="block text-sm font-medium text-gray-700 mb-1">Email address</label>
				<input
					id="email"
					name="email"
					type="email"
					value={profile?.email ?? ''}
					placeholder="you@example.com"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
				/>
				{#if form?.error?.email}
					<p class="mt-1 text-xs text-red-600">{form.error.email[0]}</p>
				{/if}
			</div>

			<div class="pt-2">
				<div class="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
					<p class="text-xs text-gray-500">
						<span class="font-medium">Role:</span>
						<span class="capitalize ml-1">{profile?.role}</span>
					</p>
					{#if profile?.lastLoginAt}
						<p class="text-xs text-gray-500 mt-1">
							<span class="font-medium">Last login:</span>
							<span class="ml-1">{new Date(profile.lastLoginAt).toLocaleString()}</span>
						</p>
					{/if}
				</div>
			</div>
		</div>

		<div class="mt-6 flex items-center gap-3">
			<button
				type="submit"
				disabled={saving}
				class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{saving ? 'Saving…' : 'Save changes'}
			</button>

			{#if saved}
				<span class="text-sm text-green-600 font-medium">Saved!</span>
			{/if}
		</div>
	</form>
</div>
