<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';

	let { data, form } = $props();

	const PLATFORMS = [
		{
			id: 'google',
			name: 'Google Business Profile',
			description: 'Manage your Google listings, hours, photos, and reviews.',
			authType: 'oauth' as const,
			connectPath: '/api/connect/google',
			priority: 'P0',
			setupNote:
				'Requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET env vars. Create OAuth credentials in Google Cloud Console → APIs & Services → Credentials, then enable the Business Profile API.',
			docsUrl: 'https://developers.google.com/my-business/content/prereqs'
		},
		{
			id: 'facebook',
			name: 'Facebook / Meta',
			description: 'Sync your Facebook Page business info and location.',
			authType: 'oauth' as const,
			connectPath: '/api/connect/facebook',
			priority: 'P0',
			setupNote:
				'Requires FACEBOOK_APP_ID and FACEBOOK_APP_SECRET env vars. Create a Business app at developers.facebook.com and add the Pages API product.',
			docsUrl: 'https://developers.facebook.com/docs/pages/getting-started'
		},
		{
			id: 'apple',
			name: 'Apple Business Connect',
			description: 'Appear in Apple Maps with accurate business information.',
			authType: 'oauth' as const,
			connectPath: '/api/connect/apple',
			priority: 'P1',
			setupNote:
				'Requires APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY env vars. Access must be requested from Apple — see the Apple Developer Portal.',
			docsUrl: 'https://developer.apple.com/documentation/businessconnectapi'
		},
		{
			id: 'bing',
			name: 'Bing Places',
			description: 'Keep your Bing Places listing up to date.',
			authType: 'apikey' as const,
			keyLabel: 'API Key',
			secretLabel: null,
			priority: 'P1',
			setupNote:
				'Uses Azure AD OAuth. Requires BING_CLIENT_ID, BING_CLIENT_SECRET, and optionally BING_TENANT_ID env vars. Register an app in the Azure Portal.',
			docsUrl: 'https://portal.azure.com/'
		},
		{
			id: 'yelp',
			name: 'Yelp for Business',
			description: 'Manage your Yelp business listing and respond to reviews.',
			authType: 'apikey' as const,
			keyLabel: 'API Key',
			secretLabel: 'Client Secret',
			priority: 'P1',
			setupNote: 'Get your API Key and Client Secret from the Yelp Developers portal under Manage App.',
			docsUrl: 'https://www.yelp.com/developers/documentation/v3/authentication'
		},
		{
			id: 'tripadvisor',
			name: 'TripAdvisor',
			description: 'Read-only access to reviews and listing data.',
			authType: 'apikey' as const,
			keyLabel: 'API Key',
			secretLabel: null,
			priority: 'P2',
			setupNote:
				'Read-only. Request Content API access from the TripAdvisor Developer Portal. Approval may take several days.',
			docsUrl: 'https://www.tripadvisor.com/developers'
		},
		{
			id: 'foursquare',
			name: 'Foursquare',
			description: 'Search and verify venue data via Foursquare.',
			authType: 'apikey' as const,
			keyLabel: 'API Key',
			secretLabel: null,
			priority: 'P2',
			setupNote:
				'Create a project at location.foursquare.com/developer and generate an API key. Used for venue search only.',
			docsUrl: 'https://location.foursquare.com/developer/docs/getting-started'
		}
	];

	// Track which platforms are showing their API key form
	let expandedForms = $state<Record<string, boolean>>({});
	// Track submitting state per platform
	let submitting = $state<Record<string, boolean>>({});

	function toggleForm(platformId: string) {
		expandedForms[platformId] = !expandedForms[platformId];
	}

	function statusColor(status: string) {
		switch (status) {
			case 'active':
				return 'bg-green-50 text-green-700 ring-green-600/20';
			case 'expired':
				return 'bg-yellow-50 text-yellow-700 ring-yellow-600/20';
			case 'error':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			default:
				return 'bg-gray-50 text-gray-600 ring-gray-500/20';
		}
	}

	function statusLabel(status: string) {
		switch (status) {
			case 'active':
				return 'Connected';
			case 'expired':
				return 'Token expired';
			case 'error':
				return 'Error';
			case 'revoked':
				return 'Revoked';
			default:
				return status;
		}
	}

	function formatDate(d: string | Date | null) {
		if (!d) return null;
		return new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' });
	}

	const canManage = $derived(['owner', 'admin'].includes(data.user.role));
</script>

<svelte:head>
	<title>Connections — ListFlow</title>
</svelte:head>

<div>
	<div class="mb-6">
		<h2 class="text-lg font-semibold text-gray-900">Platform Connections</h2>
		<p class="text-sm text-gray-500 mt-0.5">
			Connect your business listing platforms to sync data automatically.
		</p>
	</div>

	{#if form?.error}
		<div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
			{form.error}
		</div>
	{/if}

	{#if form?.success && form.disconnectedPlatform}
		<div class="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
			Disconnected successfully.
		</div>
	{/if}

	{#if form?.success && form.connectedPlatform}
		<div class="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
			API key saved. Connection is active.
		</div>
	{/if}

	<div class="space-y-3">
		{#each PLATFORMS as platform}
			{@const conn = data.byPlatform[platform.id]}
			<div class="border border-gray-200 rounded-xl bg-white overflow-hidden">
				<div class="flex items-center justify-between p-4">
					<!-- Platform info -->
					<div class="flex items-center gap-3 min-w-0">
						<div class="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center shrink-0 text-sm font-bold text-gray-500">
							{platform.name[0]}
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-2 flex-wrap">
								<span class="text-sm font-semibold text-gray-900">{platform.name}</span>
								<span class="text-xs font-medium px-1.5 py-0.5 rounded {platform.priority === 'P0' ? 'bg-blue-100 text-blue-700' : platform.priority === 'P1' ? 'bg-indigo-50 text-indigo-600' : 'bg-gray-100 text-gray-500'}">
									{platform.priority}
								</span>
								{#if conn}
									<span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset {statusColor(conn.status)}">
										{statusLabel(conn.status)}
									</span>
								{/if}
							</div>
							<p class="text-xs text-gray-500 mt-0.5">{platform.description}</p>
							{#if conn?.externalAccountName}
								<p class="text-xs text-gray-400 mt-0.5">Account: {conn.externalAccountName}</p>
							{/if}
							{#if conn?.tokenExpiresAt}
								<p class="text-xs {new Date(conn.tokenExpiresAt) < new Date() ? 'text-yellow-600' : 'text-gray-400'} mt-0.5">
									Token expires: {formatDate(conn.tokenExpiresAt)}
								</p>
							{/if}
							{#if conn?.lastErrorMessage && conn.status === 'error'}
								<p class="text-xs text-red-500 mt-0.5 truncate max-w-xs">{conn.lastErrorMessage}</p>
							{/if}
						</div>
					</div>

					<!-- Actions -->
					<div class="flex items-center gap-2 shrink-0 ml-4">
						{#if conn}
							{#if platform.authType === 'oauth' && conn.status === 'expired'}
								<!-- Reconnect expired OAuth -->
								{#if canManage}
									<a
										href={platform.connectPath}
										class="px-3 py-1.5 text-xs font-semibold bg-yellow-500 text-white rounded-lg hover:bg-yellow-600 transition-colors"
									>
										Reconnect
									</a>
								{/if}
							{:else if platform.authType === 'apikey'}
								<!-- Update API key -->
								{#if canManage}
									<button
										onclick={() => toggleForm(platform.id)}
										class="px-3 py-1.5 text-xs font-medium text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
									>
										{expandedForms[platform.id] ? 'Cancel' : 'Update key'}
									</button>
								{/if}
							{/if}
							<!-- Disconnect -->
							{#if canManage}
								<form
									method="POST"
									action="?/disconnect"
									use:enhance={() => {
										return async ({ update }) => {
											await update();
											await invalidateAll();
										};
									}}
									onsubmit={(e) => {
										if (!confirm(`Disconnect ${platform.name}? Any active syncs will stop.`)) {
											e.preventDefault();
										}
									}}
								>
									<input type="hidden" name="id" value={conn.id} />
									<button
										type="submit"
										class="px-3 py-1.5 text-xs font-medium text-red-500 hover:text-red-700 border border-red-200 rounded-lg hover:bg-red-50 transition-colors"
									>
										Disconnect
									</button>
								</form>
							{/if}
						{:else}
							<!-- Not connected -->
							{#if !canManage}
								<span class="text-xs text-gray-400">Not connected</span>
							{:else if platform.authType === 'oauth'}
								<div class="flex items-center gap-2">
									{#if platform.docsUrl}
										<a
											href={platform.docsUrl}
											target="_blank"
											rel="noopener noreferrer"
											class="text-xs text-gray-400 hover:text-gray-600 transition-colors"
											title={platform.setupNote}
										>
											Setup guide ↗
										</a>
									{/if}
									<a
										href={platform.connectPath}
										class="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
									>
										Connect
									</a>
								</div>
							{:else}
								<button
									onclick={() => toggleForm(platform.id)}
									class="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
								>
									{expandedForms[platform.id] ? 'Cancel' : 'Connect'}
								</button>
							{/if}
						{/if}
					</div>
				</div>

				<!-- API key form (collapsible) -->
				{#if platform.authType === 'apikey' && expandedForms[platform.id] && canManage}
					<div class="border-t border-gray-100 px-4 py-4 bg-gray-50">
						{#if platform.setupNote}
							<p class="text-xs text-gray-500 mb-3">
								{platform.setupNote}
								{#if platform.docsUrl}
									<a
										href={platform.docsUrl}
										target="_blank"
										rel="noopener noreferrer"
										class="text-blue-600 hover:underline ml-1"
									>
										Developer docs ↗
									</a>
								{/if}
							</p>
						{/if}
						<form
							method="POST"
							action="?/connectApiKey"
							use:enhance={() => {
								submitting[platform.id] = true;
								return async ({ update }) => {
									submitting[platform.id] = false;
									expandedForms[platform.id] = false;
									await update();
									await invalidateAll();
								};
							}}
							class="space-y-3"
						>
							<input type="hidden" name="platform" value={platform.id} />

							<div>
								<label
									for="apiKey-{platform.id}"
									class="block text-xs font-medium text-gray-700 mb-1"
								>
									{platform.keyLabel}
								</label>
								<input
									id="apiKey-{platform.id}"
									name="apiKey"
									type="password"
									autocomplete="off"
									required
									placeholder="Paste your API key"
									class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
								/>
							</div>

							{#if platform.secretLabel}
								<div>
									<label
										for="apiSecret-{platform.id}"
										class="block text-xs font-medium text-gray-700 mb-1"
									>
										{platform.secretLabel}
									</label>
									<input
										id="apiSecret-{platform.id}"
										name="apiSecret"
										type="password"
										autocomplete="off"
										placeholder="Paste your client secret"
										class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
									/>
								</div>
							{/if}

							<div class="flex gap-2 justify-end">
								<button
									type="button"
									onclick={() => toggleForm(platform.id)}
									class="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-800 transition-colors"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={submitting[platform.id]}
									class="px-4 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
								>
									{submitting[platform.id] ? 'Saving…' : conn ? 'Update' : 'Save & connect'}
								</button>
							</div>
						</form>
					</div>
				{/if}
			</div>
		{/each}
	</div>

	{#if !canManage}
		<p class="mt-4 text-xs text-gray-400 text-center">
			Only owners and admins can manage platform connections.
		</p>
	{/if}
</div>
