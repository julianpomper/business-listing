<script lang="ts">
	let status: 'idle' | 'checking' | 'running' | 'success' | 'error' = $state('idle');
	let message = $state('');

	async function runSetup() {
		status = 'checking';
		message = 'Verifying database connection…';

		// Step 1: verify connection
		const checkRes = await fetch('/api/setup/database', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'verify' })
		});
		const checkData = await checkRes.json();

		if (!checkData.ok) {
			status = 'error';
			message = checkData.error ?? 'Database connection failed';
			return;
		}

		// Step 2: run migrations
		status = 'running';
		message = 'Running schema migrations…';

		const migrateRes = await fetch('/api/setup/database', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'migrate' })
		});
		const migrateData = await migrateRes.json();

		if (!migrateData.ok) {
			status = 'error';
			message = migrateData.error ?? 'Migration failed';
			return;
		}

		status = 'success';
		message = 'Database is ready.';
	}
</script>

<div class="p-8">
	<div class="mb-6">
		<h2 class="text-xl font-bold text-gray-900 mb-1">Database Setup</h2>
		<p class="text-gray-500 text-sm">
			ListFlow will connect to PostgreSQL using the <code class="bg-gray-100 px-1.5 py-0.5 rounded text-xs font-mono">DATABASE_URL</code>
			environment variable configured in your Docker Compose file.
		</p>
	</div>

	<!-- DB URL display -->
	<div class="bg-gray-50 rounded-xl p-4 mb-6">
		<p class="text-xs text-gray-500 font-medium mb-1 uppercase tracking-wide">Connection URL</p>
		<p class="text-sm font-mono text-gray-700 break-all">
			{#if typeof window !== 'undefined'}
				<!-- Loaded from server-side env, show masked version -->
				<span class="text-gray-400 italic">(read from DATABASE_URL environment variable)</span>
			{/if}
		</p>
		<p class="text-xs text-gray-400 mt-2">
			To change the database URL, update <code class="font-mono">DATABASE_URL</code> in your
			environment and restart the container.
		</p>
	</div>

	<!-- Status indicator -->
	{#if status !== 'idle'}
		<div
			class="flex items-start gap-3 p-4 rounded-xl mb-6 {status === 'error'
				? 'bg-red-50 border border-red-100'
				: status === 'success'
				? 'bg-green-50 border border-green-100'
				: 'bg-blue-50 border border-blue-100'}"
		>
			{#if status === 'checking' || status === 'running'}
				<svg class="w-5 h-5 text-blue-600 animate-spin shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24">
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4l3-3-3-3v4a8 8 0 00-8 8z" />
				</svg>
			{:else if status === 'success'}
				<svg class="w-5 h-5 text-green-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
				</svg>
			{:else}
				<svg class="w-5 h-5 text-red-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
			{/if}
			<p class="text-sm font-medium {status === 'error' ? 'text-red-700' : status === 'success' ? 'text-green-700' : 'text-blue-700'}">
				{message}
			</p>
		</div>
	{/if}

	<div class="border-t border-gray-100 pt-6 flex gap-3">
		<a href="/setup/welcome" class="px-4 py-2.5 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
			Back
		</a>

		{#if status !== 'success'}
			<button
				onclick={runSetup}
				disabled={status === 'checking' || status === 'running'}
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
			>
				{#if status === 'checking' || status === 'running'}
					<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4l3-3-3-3v4a8 8 0 00-8 8z" />
					</svg>
					Working…
				{:else if status === 'error'}
					Retry
				{:else}
					Verify &amp; Migrate
				{/if}
			</button>
		{:else}
			<a
				href="/setup/keycloak"
				class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors"
			>
				Continue
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
				</svg>
			</a>
		{/if}
	</div>
</div>
