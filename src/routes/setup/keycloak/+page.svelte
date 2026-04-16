<script lang="ts">
	type Phase = 'connect' | 'create';

	let phase: Phase = $state('connect');
	let connectStatus: 'idle' | 'checking' | 'success' | 'error' = $state('idle');
	let connectMessage = $state('');

	let email = $state('');
	let password = $state('');
	let confirmPassword = $state('');
	let adminName = $state('');
	let createStatus: 'idle' | 'saving' | 'success' | 'error' = $state('idle');
	let createMessage = $state('');
	let formErrors: Record<string, string> = $state({});

	async function verifyKeycloak() {
		connectStatus = 'checking';
		connectMessage = 'Connecting to Keycloak…';

		const res = await fetch('/api/setup/keycloak', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'verify' })
		});
		const data = await res.json();

		if (data.ok) {
			connectStatus = 'success';
			connectMessage = `Connected to realm: ${data.realmName}`;
			phase = 'create';
		} else {
			connectStatus = 'error';
			connectMessage = data.error ?? 'Failed to connect to Keycloak';
		}
	}

	function validateForm(): boolean {
		const errors: Record<string, string> = {};
		if (!adminName.trim()) errors.adminName = 'Name is required';
		if (!email.trim() || !email.includes('@')) errors.email = 'Valid email is required';
		if (password.length < 8) errors.password = 'Password must be at least 8 characters';
		if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match';
		formErrors = errors;
		return Object.keys(errors).length === 0;
	}

	async function createAdminUser() {
		if (!validateForm()) return;

		createStatus = 'saving';
		createMessage = 'Creating admin user in Keycloak…';

		const res = await fetch('/api/setup/keycloak', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'create-user', email, password, name: adminName })
		});
		const data = await res.json();

		if (data.ok) {
			createStatus = 'success';
			createMessage = 'Admin user created successfully.';
			// Store keycloakUserId in sessionStorage for the account step
			sessionStorage.setItem('setup_keycloak_user_id', data.keycloakUserId ?? '');
			sessionStorage.setItem('setup_admin_email', email);
			sessionStorage.setItem('setup_admin_name', adminName);
		} else {
			createStatus = 'error';
			createMessage = data.error ?? 'Failed to create admin user';
		}
	}
</script>

<div class="p-8">
	<div class="mb-6">
		<h2 class="text-xl font-bold text-gray-900 mb-1">Keycloak Configuration</h2>
		<p class="text-gray-500 text-sm">
			ListFlow uses Keycloak for authentication. Verify your Keycloak connection and create the initial admin user.
		</p>
	</div>

	<!-- Step 1: Verify connection -->
	<div class="mb-6">
		<div class="flex items-center gap-2 mb-3">
			<div class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold {connectStatus === 'success' ? 'bg-green-600 text-white' : 'bg-blue-600 text-white'}">
				{#if connectStatus === 'success'}
					<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
					</svg>
				{:else}
					1
				{/if}
			</div>
			<h3 class="font-semibold text-gray-900 text-sm">Verify Connection</h3>
		</div>

		{#if connectStatus !== 'idle'}
			<div class="flex items-center gap-3 p-3 rounded-lg mb-3 {connectStatus === 'error' ? 'bg-red-50' : connectStatus === 'success' ? 'bg-green-50' : 'bg-blue-50'}">
				{#if connectStatus === 'checking'}
					<svg class="w-4 h-4 text-blue-600 animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4l3-3-3-3v4a8 8 0 00-8 8z" />
					</svg>
				{:else if connectStatus === 'success'}
					<svg class="w-4 h-4 text-green-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
					</svg>
				{:else}
					<svg class="w-4 h-4 text-red-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
					</svg>
				{/if}
				<p class="text-sm font-medium {connectStatus === 'error' ? 'text-red-700' : connectStatus === 'success' ? 'text-green-700' : 'text-blue-700'}">
					{connectMessage}
				</p>
			</div>
		{/if}

		{#if connectStatus !== 'success'}
			<button
				onclick={verifyKeycloak}
				disabled={connectStatus === 'checking'}
				class="px-4 py-2 text-sm font-medium bg-gray-900 text-white rounded-lg hover:bg-gray-700 disabled:opacity-50 transition-colors"
			>
				{connectStatus === 'checking' ? 'Connecting…' : connectStatus === 'error' ? 'Retry Connection' : 'Test Connection'}
			</button>
		{/if}
	</div>

	<!-- Step 2: Create admin user -->
	{#if phase === 'create'}
		<div class="border-t border-gray-100 pt-6 mb-6">
			<div class="flex items-center gap-2 mb-4">
				<div class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold {createStatus === 'success' ? 'bg-green-600 text-white' : 'bg-blue-600 text-white'}">
					{#if createStatus === 'success'}
						<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
						</svg>
					{:else}
						2
					{/if}
				</div>
				<h3 class="font-semibold text-gray-900 text-sm">Create Initial Admin User</h3>
			</div>

			{#if createStatus !== 'success'}
				<div class="space-y-4">
					<div>
						<label for="adminName" class="block text-sm font-medium text-gray-700 mb-1">Full Name</label>
						<input
							id="adminName"
							type="text"
							bind:value={adminName}
							placeholder="Jane Smith"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent {formErrors.adminName ? 'border-red-400' : ''}"
						/>
						{#if formErrors.adminName}<p class="text-red-500 text-xs mt-1">{formErrors.adminName}</p>{/if}
					</div>
					<div>
						<label for="email" class="block text-sm font-medium text-gray-700 mb-1">Email Address</label>
						<input
							id="email"
							type="email"
							bind:value={email}
							placeholder="admin@example.com"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent {formErrors.email ? 'border-red-400' : ''}"
						/>
						{#if formErrors.email}<p class="text-red-500 text-xs mt-1">{formErrors.email}</p>{/if}
					</div>
					<div>
						<label for="password" class="block text-sm font-medium text-gray-700 mb-1">Password</label>
						<input
							id="password"
							type="password"
							bind:value={password}
							placeholder="Min. 8 characters"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent {formErrors.password ? 'border-red-400' : ''}"
						/>
						{#if formErrors.password}<p class="text-red-500 text-xs mt-1">{formErrors.password}</p>{/if}
					</div>
					<div>
						<label for="confirmPassword" class="block text-sm font-medium text-gray-700 mb-1">Confirm Password</label>
						<input
							id="confirmPassword"
							type="password"
							bind:value={confirmPassword}
							placeholder="Repeat password"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent {formErrors.confirmPassword ? 'border-red-400' : ''}"
						/>
						{#if formErrors.confirmPassword}<p class="text-red-500 text-xs mt-1">{formErrors.confirmPassword}</p>{/if}
					</div>
				</div>

				{#if createStatus === 'error'}
					<div class="flex items-center gap-2 p-3 bg-red-50 rounded-lg mt-4">
						<svg class="w-4 h-4 text-red-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
						</svg>
						<p class="text-sm text-red-700">{createMessage}</p>
					</div>
				{/if}
			{:else}
				<div class="flex items-center gap-2 p-3 bg-green-50 rounded-lg">
					<svg class="w-4 h-4 text-green-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
					</svg>
					<p class="text-sm text-green-700">{createMessage}</p>
				</div>
			{/if}
		</div>
	{/if}

	<div class="border-t border-gray-100 pt-6 flex gap-3">
		<a href="/setup/database" class="px-4 py-2.5 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
			Back
		</a>

		{#if createStatus === 'success'}
			<a
				href="/setup/account"
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors"
			>
				Continue
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
				</svg>
			</a>
		{:else if phase === 'create'}
			<button
				onclick={createAdminUser}
				disabled={createStatus === 'saving'}
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors"
			>
				{createStatus === 'saving' ? 'Creating…' : 'Create Admin User'}
			</button>
		{/if}
	</div>
</div>
