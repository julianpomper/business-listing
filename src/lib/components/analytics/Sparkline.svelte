<!--
  Lightweight SVG sparkline — no external lib dependency.
  Renders a simple line chart from an array of values.
-->
<script lang="ts">
	interface Props {
		data: number[];
		width?: number;
		height?: number;
		color?: string;
	}

	let { data, width = 80, height = 28, color = '#3b82f6' }: Props = $props();

	const points = $derived(() => {
		if (!data || data.length < 2) return '';
		const min = Math.min(...data);
		const max = Math.max(...data);
		const range = max - min || 1;
		const xStep = width / (data.length - 1);
		return data
			.map((v, i) => {
				const x = i * xStep;
				const y = height - ((v - min) / range) * (height - 4) - 2;
				return `${x.toFixed(1)},${y.toFixed(1)}`;
			})
			.join(' ');
	});
</script>

{#if data && data.length >= 2}
	<svg {width} {height} viewBox="0 0 {width} {height}" class="overflow-visible">
		<polyline
			points={points()}
			fill="none"
			stroke={color}
			stroke-width="1.5"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
{:else}
	<span class="text-xs text-gray-400">—</span>
{/if}
