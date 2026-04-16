<script lang="ts">
	import { page } from '$app/stores';

	let { children } = $props();

	const steps = [
		{ path: '/setup/welcome', label: 'Welcome', num: 1 },
		{ path: '/setup/database', label: 'Database', num: 2 },
		{ path: '/setup/keycloak', label: 'Keycloak', num: 3 },
		{ path: '/setup/account', label: 'Account', num: 4 },
		{ path: '/setup/platforms', label: 'Platforms', num: 5 },
		{ path: '/setup/done', label: 'Done', num: 6 }
	];

	const currentStep = $derived(
		steps.findIndex((s) => $page.url.pathname.startsWith(s.path)) + 1
	);
</script>

<div class="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
	<div class="w-full max-w-2xl">
		<!-- Logo + title -->
		<div class="text-center mb-8">
			<div class="inline-flex items-center gap-3 mb-2">
				<div class="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center shadow-lg">
					<span class="text-white text-xl font-bold">L</span>
				</div>
				<span class="text-2xl font-bold text-gray-900">ListFlow</span>
			</div>
			<p class="text-gray-500 text-sm">Setup Wizard</p>
		</div>

		<!-- Progress bar -->
		<div class="mb-6">
			<div class="flex items-center justify-between mb-2">
				{#each steps as step}
					<div class="flex flex-col items-center gap-1">
						<div
							class="w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold transition-colors {step.num < currentStep
								? 'bg-blue-600 text-white'
								: step.num === currentStep
								? 'bg-blue-600 text-white ring-4 ring-blue-100'
								: 'bg-gray-200 text-gray-500'}"
						>
							{#if step.num < currentStep}
								<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
								</svg>
							{:else}
								{step.num}
							{/if}
						</div>
						<span class="text-xs font-medium hidden sm:block {step.num === currentStep ? 'text-blue-600' : 'text-gray-400'}">{step.label}</span>
					</div>
					{#if step.num < steps.length}
						<div class="flex-1 h-0.5 mx-1 {step.num < currentStep ? 'bg-blue-600' : 'bg-gray-200'}" />
					{/if}
				{/each}
			</div>
		</div>

		<!-- Card -->
		<div class="bg-white rounded-2xl shadow-xl overflow-hidden">
			{@render children()}
		</div>
	</div>
</div>
