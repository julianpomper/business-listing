<script lang="ts">
	const platforms = [
		{
			id: 'google',
			name: 'Google Business Profile',
			description: 'Manage your Google Business listings, hours, photos, and reviews.',
			priority: 'P0',
			connectPath: '/api/connect/google'
		},
		{
			id: 'facebook',
			name: 'Facebook / Meta',
			description: 'Sync your Facebook Page business info, hours, and location.',
			priority: 'P0',
			connectPath: '/api/connect/facebook'
		},
		{
			id: 'apple',
			name: 'Apple Business Connect',
			description: 'Appear in Apple Maps with accurate business information.',
			priority: 'P1',
			connectPath: null
		},
		{
			id: 'bing',
			name: 'Bing Places',
			description: 'Keep your Bing Places listing up to date.',
			priority: 'P1',
			connectPath: null
		}
	];
</script>

<div class="p-8">
	<div class="mb-6">
		<h2 class="text-xl font-bold text-gray-900 mb-1">Platform Connections</h2>
		<p class="text-gray-500 text-sm">
			Connect your business listing platforms now or skip and set them up later from the dashboard.
		</p>
	</div>

	<div class="space-y-3 mb-6">
		{#each platforms as platform}
			<div class="flex items-center justify-between p-4 border border-gray-200 rounded-xl hover:border-gray-300 transition-colors">
				<div class="flex items-center gap-3">
					<div class="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-xs font-bold text-gray-500">
						{platform.name[0]}
					</div>
					<div>
						<div class="flex items-center gap-2">
							<p class="text-sm font-semibold text-gray-900">{platform.name}</p>
							<span class="text-xs font-medium px-1.5 py-0.5 rounded {platform.priority === 'P0' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'}">
								{platform.priority}
							</span>
						</div>
						<p class="text-xs text-gray-500">{platform.description}</p>
					</div>
				</div>
				{#if platform.connectPath}
					<a
						href={platform.connectPath}
						class="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors shrink-0"
					>
						Connect
					</a>
				{:else}
					<span class="px-3 py-1.5 text-xs font-medium text-gray-400 border border-gray-200 rounded-lg shrink-0">
						Coming soon
					</span>
				{/if}
			</div>
		{/each}
	</div>

	<p class="text-xs text-gray-400 text-center mb-6">
		You can connect additional platforms at any time from the <strong>Connections</strong> page in the dashboard.
	</p>

	<div class="border-t border-gray-100 pt-6 flex gap-3">
		<a href="/setup/account" class="px-4 py-2.5 text-sm font-medium text-gray-600 hover:text-gray-900 rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors">
			Back
		</a>
		<a
			href="/setup/done"
			class="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors"
		>
			Continue
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
			</svg>
		</a>
	</div>
</div>
