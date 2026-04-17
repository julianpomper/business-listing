<script lang="ts">
	import { page } from '$app/stores';

	let { children, data } = $props();
	const user = $derived(data.user);

	const settingsNav = [
		{ href: '/settings/profile', label: 'Profile', icon: 'user' },
		{ href: '/settings/users', label: 'Users', icon: 'users', roles: ['owner', 'admin'] },
		{ href: '/settings/api-keys', label: 'API Keys', icon: 'key' },
		{ href: '/settings/connections', label: 'Connections', icon: 'plug' },
		{ href: '/settings/labels', label: 'Labels', icon: 'tag' },
		{ href: '/settings/hour-templates', label: 'Hour Templates', icon: 'clock' }
	];

	const visibleNav = $derived(
		settingsNav.filter((item) => !item.roles || item.roles.includes(user.role))
	);

	function isActive(href: string) {
		return $page.url.pathname.startsWith(href);
	}
</script>

<div class="p-8 max-w-5xl">
	<h1 class="text-2xl font-bold text-gray-900 mb-6">Settings</h1>

	<div class="flex gap-8">
		<!-- Settings sidebar nav -->
		<nav class="w-48 shrink-0">
			<ul class="space-y-1">
				{#each visibleNav as item}
					<li>
						<a
							href={item.href}
							class="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors {isActive(item.href)
								? 'bg-blue-50 text-blue-700'
								: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}"
						>
							{#if item.icon === 'user'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
								</svg>
							{:else if item.icon === 'users'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
								</svg>
							{:else if item.icon === 'key'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
								</svg>
							{:else if item.icon === 'plug'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
								</svg>
							{:else if item.icon === 'tag'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
								</svg>
							{:else if item.icon === 'clock'}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
								</svg>
							{/if}
							{item.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		<!-- Page content -->
		<div class="flex-1 min-w-0">
			{@render children()}
		</div>
	</div>
</div>
