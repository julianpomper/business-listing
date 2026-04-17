<script lang="ts">
	import type { PlatformValidationResult } from '$lib/server/adapters/validation.js';

	interface Props {
		platforms: PlatformValidationResult[];
		/** Compact mode — only show error counts, expand on click */
		compact?: boolean;
	}

	let { platforms, compact = false }: Props = $props();

	// Only show platforms that have at least one issue
	const platformsWithIssues = $derived(platforms.filter((p) => p.issues.length > 0));

	const totalErrors = $derived(
		platformsWithIssues.reduce(
			(acc, p) => acc + p.issues.filter((i) => i.severity === 'error').length,
			0
		)
	);

	const totalWarnings = $derived(
		platformsWithIssues.reduce(
			(acc, p) => acc + p.issues.filter((i) => i.severity === 'warning').length,
			0
		)
	);

	let expanded = $state(!compact);
	let expandedPlatforms = $state<Set<string>>(new Set());

	function togglePlatform(platform: string) {
		if (expandedPlatforms.has(platform)) {
			expandedPlatforms.delete(platform);
		} else {
			expandedPlatforms.add(platform);
		}
		expandedPlatforms = new Set(expandedPlatforms);
	}

	const syncableCount = $derived(platforms.filter((p) => p.canSync).length);
	const readinessScore = $derived(
		platforms.length > 0 ? Math.round((syncableCount / platforms.length) * 100) : 100
	);

	const scoreColor = $derived(
		readinessScore >= 80
			? 'text-green-600'
			: readinessScore >= 50
				? 'text-yellow-600'
				: 'text-red-600'
	);
	const barColor = $derived(
		readinessScore >= 80 ? 'bg-green-500' : readinessScore >= 50 ? 'bg-yellow-500' : 'bg-red-500'
	);
</script>

{#if platformsWithIssues.length === 0}
	<div class="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
		<div class="flex items-center gap-2 text-green-700">
			<svg class="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="currentColor">
				<path
					fill-rule="evenodd"
					d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
					clip-rule="evenodd"
				/>
			</svg>
			<span class="text-sm font-medium">Ready to sync on all platforms</span>
		</div>
	</div>
{:else}
	<div class="rounded-lg border border-gray-200 bg-white shadow-sm">
		<!-- Header -->
		<button
			class="flex w-full items-center justify-between px-4 py-3 text-left"
			onclick={() => (expanded = !expanded)}
		>
			<div class="flex items-center gap-3">
				<!-- Readiness score badge -->
				<div class="flex items-center gap-2">
					<span class="text-sm font-semibold {scoreColor}">{readinessScore}%</span>
					<div class="h-2 w-20 overflow-hidden rounded-full bg-gray-200">
						<div
							class="h-2 rounded-full transition-all {barColor}"
							style="width: {readinessScore}%"
						></div>
					</div>
				</div>

				<span class="text-sm font-medium text-gray-700">
					{syncableCount}/{platforms.length} platforms ready
				</span>

				{#if totalErrors > 0}
					<span class="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
						<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
							<path
								fill-rule="evenodd"
								d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
								clip-rule="evenodd"
							/>
						</svg>
						{totalErrors} error{totalErrors !== 1 ? 's' : ''}
					</span>
				{/if}

				{#if totalWarnings > 0}
					<span class="inline-flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700">
						<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
							<path
								fill-rule="evenodd"
								d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
								clip-rule="evenodd"
							/>
						</svg>
						{totalWarnings} warning{totalWarnings !== 1 ? 's' : ''}
					</span>
				{/if}
			</div>

			<svg
				class="h-4 w-4 text-gray-400 transition-transform {expanded ? 'rotate-180' : ''}"
				viewBox="0 0 20 20"
				fill="currentColor"
			>
				<path
					fill-rule="evenodd"
					d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
					clip-rule="evenodd"
				/>
			</svg>
		</button>

		{#if expanded}
			<div class="border-t border-gray-100 divide-y divide-gray-100">
				{#each platformsWithIssues as platformResult (platformResult.platform)}
					{@const platformExpanded = expandedPlatforms.has(platformResult.platform)}
					{@const errors = platformResult.issues.filter((i) => i.severity === 'error')}
					{@const warnings = platformResult.issues.filter((i) => i.severity === 'warning')}

					<div>
						<button
							class="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-gray-50"
							onclick={() => togglePlatform(platformResult.platform)}
						>
							<div class="flex items-center gap-2">
								<!-- Sync-ready indicator -->
								{#if platformResult.canSync}
									<span class="flex h-2 w-2 rounded-full bg-yellow-400" title="Has warnings but can sync"></span>
								{:else}
									<span class="flex h-2 w-2 rounded-full bg-red-500" title="Cannot sync — errors must be fixed"></span>
								{/if}

								<span class="text-sm font-medium text-gray-800">{platformResult.platformName}</span>

								{#if !platformResult.canSync}
									<span class="rounded-full bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">
										{errors.length} error{errors.length !== 1 ? 's' : ''}
									</span>
								{/if}
								{#if warnings.length > 0}
									<span class="rounded-full bg-yellow-100 px-1.5 py-0.5 text-xs font-medium text-yellow-700">
										{warnings.length} warning{warnings.length !== 1 ? 's' : ''}
									</span>
								{/if}
							</div>

							<svg
								class="h-4 w-4 text-gray-400 transition-transform {platformExpanded ? 'rotate-180' : ''}"
								viewBox="0 0 20 20"
								fill="currentColor"
							>
								<path
									fill-rule="evenodd"
									d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
									clip-rule="evenodd"
								/>
							</svg>
						</button>

						{#if platformExpanded}
							<ul class="space-y-2 px-4 pb-3 pt-1">
								{#each platformResult.issues as issue (issue.field + issue.severity)}
									<li class="flex gap-2">
										{#if issue.severity === 'error'}
											<svg
												class="mt-0.5 h-4 w-4 shrink-0 text-red-500"
												viewBox="0 0 20 20"
												fill="currentColor"
											>
												<path
													fill-rule="evenodd"
													d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
													clip-rule="evenodd"
												/>
											</svg>
										{:else}
											<svg
												class="mt-0.5 h-4 w-4 shrink-0 text-yellow-500"
												viewBox="0 0 20 20"
												fill="currentColor"
											>
												<path
													fill-rule="evenodd"
													d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
													clip-rule="evenodd"
												/>
											</svg>
										{/if}

										<div class="min-w-0 flex-1">
											<p class="text-xs font-medium text-gray-600">{issue.label}</p>
											<p class="text-xs text-gray-500">{issue.message}</p>
											{#if issue.suggestion}
												<p class="mt-0.5 text-xs text-blue-600">
													Suggested: <span class="font-mono">{issue.suggestion}</span>
												</p>
											{/if}
										</div>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>
{/if}
