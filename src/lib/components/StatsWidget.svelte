<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		value: string | number;
		sub?: string;
		color?: 'blue' | 'green' | 'yellow' | 'red' | 'gray';
		children?: Snippet;
	}

	let { label, value, sub, color = 'blue', children }: Props = $props();

	const colorMap = {
		blue: 'bg-blue-50 text-blue-600',
		green: 'bg-green-50 text-green-600',
		yellow: 'bg-yellow-50 text-yellow-600',
		red: 'bg-red-50 text-red-600',
		gray: 'bg-gray-100 text-gray-600'
	};

	const iconColor = $derived(colorMap[color]);
</script>

<div class="bg-white rounded-xl border border-gray-200 p-6">
	<div class="flex items-start justify-between">
		<div>
			<p class="text-sm text-gray-500 font-medium">{label}</p>
			<p class="mt-1 text-3xl font-bold text-gray-900">{value}</p>
			{#if sub}
				<p class="mt-1 text-xs text-gray-400">{sub}</p>
			{/if}
		</div>
		<div class="w-10 h-10 rounded-lg {iconColor} flex items-center justify-center">
			{#if children}{@render children()}{/if}
		</div>
	</div>
</div>
