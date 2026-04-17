<script lang="ts">
	interface Props {
		title: string;
		value: string | number;
		description?: string;
		color?: 'blue' | 'green' | 'yellow' | 'purple';
	}

	let { title, value, description, color = 'blue' }: Props = $props();

	const colorMap = {
		blue: { bg: 'bg-blue-50', text: 'text-blue-600', dot: 'bg-blue-500' },
		green: { bg: 'bg-green-50', text: 'text-green-600', dot: 'bg-green-500' },
		yellow: { bg: 'bg-yellow-50', text: 'text-yellow-600', dot: 'bg-yellow-500' },
		purple: { bg: 'bg-purple-50', text: 'text-purple-600', dot: 'bg-purple-500' }
	};

	const c = $derived(colorMap[color]);
</script>

<div class="bg-white border border-gray-200 rounded-xl p-5">
	<div class="flex items-start justify-between mb-3">
		<p class="text-sm font-medium text-gray-500">{title}</p>
		<span class={`w-2 h-2 rounded-full mt-1 ${c.dot}`}></span>
	</div>
	<p class={`text-3xl font-bold ${c.text}`}>{value}</p>
	{#if description}
		<p class="text-xs text-gray-400 mt-1">{description}</p>
	{/if}
</div>
