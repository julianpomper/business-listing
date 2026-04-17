<script lang="ts">
	import type { Location } from '$lib/server/db/schema/locations.js';
	import type { LocationLabel } from '$lib/server/db/schema/location_labels.js';

	interface Props {
		location: Location & {
			healthScore?: number;
			healthGrade?: 'excellent' | 'good' | 'fair' | 'poor';
			labels?: LocationLabel[];
		};
		selectable?: boolean;
		selected?: boolean;
		onToggleSelect?: (id: string) => void;
	}

	let { location, selectable = false, selected = false, onToggleSelect }: Props = $props();

	const healthGradeConfig = {
		excellent: { ring: 'stroke-green-500', text: 'text-green-700' },
		good:      { ring: 'stroke-blue-500',  text: 'text-blue-700' },
		fair:      { ring: 'stroke-yellow-500', text: 'text-yellow-700' },
		poor:      { ring: 'stroke-red-500',   text: 'text-red-700' }
	} as const;

	const statusConfig = {
		active: 'bg-green-100 text-green-700',
		draft: 'bg-gray-100 text-gray-600',
		suspended: 'bg-yellow-100 text-yellow-700',
		closed: 'bg-red-100 text-red-700'
	};

	const statusLabel = {
		active: 'Active',
		draft: 'Draft',
		suspended: 'Suspended',
		closed: 'Closed'
	};

	const addressParts = $derived(
		[location.streetAddress, location.city, location.state, location.postalCode]
			.filter(Boolean)
			.join(', ')
	);

	function handleCheckboxClick(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		onToggleSelect?.(location.id);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === ' ' || e.key === 'Enter') {
			e.preventDefault();
			onToggleSelect?.(location.id);
		}
	}
</script>

<div class="relative group/card">
	{#if selectable}
		<!-- Checkbox overlay — click intercepted before link navigation -->
		<button
			type="button"
			onclick={handleCheckboxClick}
			onkeydown={handleKeydown}
			aria-label="{selected ? 'Deselect' : 'Select'} {location.name}"
			class="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-1 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
		>
			<div
				class="w-4 h-4 rounded border-2 flex items-center justify-center transition-colors
					{selected
						? 'bg-blue-600 border-blue-600'
						: 'bg-white border-gray-300 group-hover/card:border-blue-400'}"
			>
				{#if selected}
					<svg class="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
					</svg>
				{/if}
			</div>
		</button>
	{/if}

	<a
		href="/locations/{location.id}"
		class="block bg-white border border-gray-200 rounded-xl p-5 hover:border-blue-300 hover:shadow-sm transition-all group
			{selectable ? 'pl-11' : ''}
			{selected ? 'ring-2 ring-blue-500 border-blue-300' : ''}"
	>
		<div class="flex items-start justify-between gap-4">
			<div class="flex-1 min-w-0">
				<div class="flex items-center gap-2 mb-1">
					<h3 class="font-semibold text-gray-900 group-hover:text-blue-700 transition-colors truncate">
						{location.name}
					</h3>
					<span class="shrink-0 text-xs px-2 py-0.5 rounded-full font-medium {statusConfig[location.status]}">
						{statusLabel[location.status]}
					</span>
				</div>

				{#if addressParts}
					<div class="flex items-center gap-1 text-sm text-gray-500">
						<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
						</svg>
						<span class="truncate">{addressParts}</span>
					</div>
				{/if}

				{#if location.phone}
					<div class="flex items-center gap-1 text-sm text-gray-500 mt-0.5">
						<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
						</svg>
						{location.phoneFormatted ?? location.phone}
					</div>
				{/if}

				{#if location.labels && location.labels.length > 0}
					<div class="flex flex-wrap gap-1 mt-1.5">
						{#each location.labels as label}
							<span
								class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium"
								style={label.color
									? `background-color: ${label.color}18; color: ${label.color}`
									: 'background-color: #f1f5f9; color: #64748b'}
							>
								<span
									class="w-1.5 h-1.5 rounded-full shrink-0"
									style={label.color ? `background-color: ${label.color}` : 'background-color: #94a3b8'}
								></span>
								{label.name}
							</span>
						{/each}
					</div>
				{/if}
			</div>

			<div class="flex items-center gap-2 shrink-0">
				{#if location.healthScore !== undefined && location.healthGrade}
					{@const hc = healthGradeConfig[location.healthGrade]}
					<div class="relative w-9 h-9" title="Listing health: {location.healthScore}/100">
						<svg class="w-9 h-9 -rotate-90" viewBox="0 0 36 36">
							<circle cx="18" cy="18" r="15.9155" fill="none" stroke="#e5e7eb" stroke-width="3.5" />
							<circle
								cx="18" cy="18" r="15.9155" fill="none"
								stroke-width="3.5"
								stroke-linecap="round"
								stroke-dasharray="{location.healthScore} {100 - location.healthScore}"
								class={hc.ring}
							/>
						</svg>
						<span class="absolute inset-0 flex items-center justify-center text-xs font-bold {hc.text}">
							{location.healthScore}
						</span>
					</div>
				{/if}
				<svg class="w-4 h-4 text-gray-400 group-hover:text-blue-500 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
				</svg>
			</div>
		</div>

		{#if location.lastSyncedAt}
			<div class="mt-3 pt-3 border-t border-gray-100 text-xs text-gray-400">
				Last synced {new Date(location.lastSyncedAt).toLocaleDateString()}
			</div>
		{/if}
	</a>
</div>
