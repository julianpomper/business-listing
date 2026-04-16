<script lang="ts">
	import { onMount } from 'svelte';

	let orgName = $state('');
	let adminEmail = $state('');
	let adminName = $state('');
	let keycloakUserId = $state('');

	let saveStatus: 'idle' | 'saving' | 'success' | 'error' = $state('idle');
	let saveMessage = $state('');
	let formErrors: Record<string, string> = $state({});

	onMount(() => {
		// Retrieve values passed from Keycloak step via sessionStorage
		keycloakUserId = sessionStorage.getItem('setup_keycloak_user_id') ?? '';
		adminEmail = sessionStorage.getItem('setup_admin_email') ?? '';
		adminName = sessionStorage.getItem('setup_admin_name') ?? '';
	});

	function validateForm(): boolean {
		const errors: Record<string, string> = {};
		if (!orgName.trim()) errors.orgName = 'Organization name is required';
		if (!adminEmail.trim()) errors.adminEmail = 'Admin email is required (from previous step)';
		if (!keycloakUserId.trim()) errors.keycloakUserId = 'Keycloak user ID is missing — go back and complete the Keycloak step';
		formErrors = errors;
		return Object.keys(errors).length === 0;
	}

	async function createAccount() {
		if (!validateForm()) return;

		saveStatus = 'saving';
		saveMessage = 'Creating your account…';

		const res = await fetch('/api/setup/account', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				orgName,
				adminEmail,
				adminName,
				keycloakUserId
			})
		});
		const data = await res.json();

		if (data.ok) {
			saveStatus = 'success';
			saveMessage = 'Account created successfully!';
			// Clean up session storage
			sessionStorage.removeItem('setup_keycloak_user_id');
			sessionStorage.removeItem('setup_admin_email');
			sessionStorage.removeItem('setup_admin_name');
		} else {
			saveStatus = 'error';
			saveMessage = data.error ?? 'Failed to create account';
		}
	}
</script>

<div class="p-8">
	<div class="mb-6">
		<h2 class="text-xl font-bold text-gray-900 mb-1">Account Setup</h2>
		<p class="text-gray-500 text-sm">
			Create your organization. This will be the primary account for managing your business listings.
		</p>
	</div>

	{#if saveStatus !== 'success'}
		<div class="space-y-4 mb-6">
			<div>
				<label for="orgName" class="block text-sm font-medium text-gray-700 mb-1">Organization Name</label>
				<input
					id="orgName"
					type="text"
					bind:value={orgName}
					placeholder="Acme Corp"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent {formErrors.orgName ? 'border-red-400' : ''}"
				/>
				{#if formErrors.orgName}<p class="text-red-500 text-xs mt-1">{formErrors.orgName}</p>{/if}
			</div>

			<div>
				<label class="block text-sm font-medium text-gray-700 mb-1">Admin User</label>
				<div class="px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg">
					{#if adminEmail}
						<p class="text-sm text-gray-700">{adminName || adminEmail}</p>
						<p class="text-xs text-gray-400">{adminEmail}</p>
					{:else}
						<p class="text-sm text-gray-400 italic">No admin user found — go back to complete the Keycloak step</p>
					{/if}
				</div>
				{#if formErrors.keycloakUserId}
					<p class="text-red-500 text-xs mt-1">{formErrors.keycloakUserId}</p>
				{/if}
			</div>
		</div>

		{#if saveStatus === 'error'}
			<div class="flex items-center gap-2 p-3 bg-red-50 rounded-lg mb-4">
				<svg class="w-4 h-4 text-red-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
				<p class="text-sm text-red-700">{saveMessage}</p>
			</div>
		{/if}
	{:else}
		<div class="flex items-center gap-3 p-4 bg-green-50 rounded-xl mb-6">
			<svg class="w-6 h-6 text-green-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
			<div>
				<p class="text-sm font-semibold text-green-800">{saveMessage}</p>
				<p class="text-xs text-green-600">Organization: {orgName}</p>
			</div>
		</div>
	{/if}

	<div class="border-t border-gray-100 pt-6 flex gap-3">
		<a href="/setup/keycloak" class="px-4 py-2.5 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
			Back
		</a>

		{#if saveStatus === 'success'}
			<a
				href="/setup/platforms"
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors"
			>
				Continue
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
				</svg>
			</a>
		{:else}
			<button
				onclick={createAccount}
				disabled={saveStatus === 'saving'}
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{saveStatus === 'saving' ? 'Creating…' : 'Create Account'}
			</button>
		{/if}
	</div>
</div>
