<script lang="ts">
	import '../app.css';
	import { page } from '$app/stores';

	let { children, data } = $props();

	const user = $derived(data.user);
	const isAuthenticated = $derived(!!user);

	const navItems = [
		{ href: '/', label: 'Dashboard', icon: 'grid' },
		{ href: '/locations', label: 'Locations', icon: 'map-pin' }
	];

	function isActive(href: string) {
		if (href === '/') return $page.url.pathname === '/';
		return $page.url.pathname.startsWith(href);
	}
</script>

{#if isAuthenticated}
	<div class="flex h-screen bg-gray-50">
		<!-- Sidebar -->
		<aside class="w-64 bg-white border-r border-gray-200 flex flex-col">
			<div class="p-6 border-b border-gray-200">
				<div class="flex items-center gap-2">
					<div class="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
						<span class="text-white text-sm font-bold">L</span>
					</div>
					<span class="font-semibold text-gray-900 text-lg">ListFlow</span>
				</div>
			</div>

			<nav class="flex-1 p-4 space-y-1">
				{#each navItems as item}
					<a
						href={item.href}
						class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors {isActive(item.href)
							? 'bg-blue-50 text-blue-700'
							: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}"
					>
						{#if item.icon === 'grid'}
							<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
							</svg>
						{:else if item.icon === 'map-pin'}
							<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
							</svg>
						{/if}
						{item.label}
					</a>
				{/each}
			</nav>

			<div class="p-4 border-t border-gray-200">
				<div class="flex items-center gap-3 px-3 py-2 mb-2">
					<div class="w-8 h-8 bg-gray-200 rounded-full flex items-center justify-center">
						<span class="text-gray-600 text-xs font-medium">
							{user?.name ? user.name[0].toUpperCase() : user?.email[0].toUpperCase()}
						</span>
					</div>
					<div class="flex-1 min-w-0">
						<p class="text-sm font-medium text-gray-900 truncate">{user?.name ?? user?.email}</p>
						<p class="text-xs text-gray-500 capitalize">{user?.role}</p>
					</div>
				</div>
				<a
					href="/logout"
					class="flex items-center gap-2 px-3 py-2 text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors w-full"
				>
					<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
					</svg>
					Sign out
				</a>
			</div>
		</aside>

		<!-- Main content -->
		<main class="flex-1 overflow-auto">
			{@render children()}
		</main>
	</div>
{:else}
	{@render children()}
{/if}
