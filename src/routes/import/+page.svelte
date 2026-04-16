<script lang="ts">
	let { data } = $props();
	const { connections, recentImports } = $derived(data);

	// ─── Tab state ────────────────────────────────────────────────────────────
	type Tab = 'csv' | 'platform' | 'history';
	let activeTab = $state<Tab>('csv');

	// ─── CSV Upload state ─────────────────────────────────────────────────────
	type CsvStage = 'upload' | 'preview' | 'importing' | 'done';
	let csvStage = $state<CsvStage>('upload');
	let dragOver = $state(false);
	let csvFile = $state<File | null>(null);
	let csvError = $state<string | null>(null);
	let csvLoading = $state(false);
	let skipDuplicates = $state(true);

	interface PreviewRow {
		rowNumber: number;
		data: Record<string, unknown>;
		errors: Array<{ row: number; field?: string; message: string }>;
		invalid: boolean;
	}

	interface CsvPreview {
		headers: string[];
		columnMapping: Record<string, string | null>;
		totalRows: number;
		validRows: number;
		invalidRows: number;
		rows: PreviewRow[];
		csvText: string;
	}

	let csvPreview = $state<CsvPreview | null>(null);
	let csvResult = $state<{
		importedRows: number;
		skippedRows: number;
		failedRows: number;
		async: boolean;
	} | null>(null);

	// ─── Platform Pull state ──────────────────────────────────────────────────
	let pullPlatform = $state<string | null>(null);
	let pullLoading = $state(false);
	let pullError = $state<string | null>(null);
	let pullResult = $state<{
		totalFetched: number;
		importedRows: number;
		skippedRows: number;
	} | null>(null);

	// ─── CSV handlers ─────────────────────────────────────────────────────────
	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const file = e.dataTransfer?.files[0];
		if (file) setFile(file);
	}

	function onFileInput(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (file) setFile(file);
	}

	function setFile(file: File) {
		if (!file.name.toLowerCase().endsWith('.csv')) {
			csvError = 'Please select a .csv file';
			return;
		}
		csvFile = file;
		csvError = null;
	}

	async function uploadCsv() {
		if (!csvFile) return;
		csvLoading = true;
		csvError = null;

		try {
			const form = new FormData();
			form.append('file', csvFile);

			const resp = await fetch('/api/import/csv', { method: 'POST', body: form });
			if (!resp.ok) {
				const err = await resp.json();
				csvError = err.error ?? 'Upload failed';
				return;
			}

			const { data: preview } = await resp.json();
			csvPreview = preview;
			csvStage = 'preview';
		} catch {
			csvError = 'Failed to upload file. Please try again.';
		} finally {
			csvLoading = false;
		}
	}

	async function confirmImport() {
		if (!csvPreview) return;
		csvLoading = true;
		csvStage = 'importing';

		try {
			const resp = await fetch('/api/import/csv/confirm', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					csvText: csvPreview.csvText,
					filename: csvFile?.name ?? 'import.csv',
					skipDuplicates
				})
			});

			if (!resp.ok) {
				const err = await resp.json();
				csvError = err.error ?? 'Import failed';
				csvStage = 'preview';
				return;
			}

			const { data } = await resp.json();
			csvResult = data;
			csvStage = 'done';
		} catch {
			csvError = 'Import failed. Please try again.';
			csvStage = 'preview';
		} finally {
			csvLoading = false;
		}
	}

	function resetCsv() {
		csvStage = 'upload';
		csvFile = null;
		csvPreview = null;
		csvResult = null;
		csvError = null;
	}

	// ─── Platform Pull handlers ───────────────────────────────────────────────
	async function pullFromPlatform() {
		if (!pullPlatform) return;
		pullLoading = true;
		pullError = null;
		pullResult = null;

		try {
			const resp = await fetch(`/api/import/pull/${pullPlatform}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ skipDuplicates: true })
			});

			if (!resp.ok) {
				const err = await resp.json();
				pullError = err.error ?? 'Pull failed';
				return;
			}

			const { data } = await resp.json();
			pullResult = data;
		} catch {
			pullError = 'Failed to pull from platform. Please try again.';
		} finally {
			pullLoading = false;
		}
	}

	// ─── Helpers ──────────────────────────────────────────────────────────────
	const PLATFORM_LABELS: Record<string, string> = {
		google: 'Google Business Profile',
		facebook: 'Facebook / Meta',
		apple: 'Apple Business Connect',
		bing: 'Bing Places',
		yelp: 'Yelp',
		tripadvisor: 'TripAdvisor',
		foursquare: 'Foursquare'
	};

	function platformLabel(p: string) {
		return PLATFORM_LABELS[p] ?? p;
	}

	function formatDate(d: string | Date | null | undefined) {
		if (!d) return '—';
		return new Date(d).toLocaleString();
	}

	function statusBadgeClass(status: string) {
		switch (status) {
			case 'done': return 'bg-green-100 text-green-800';
			case 'failed': return 'bg-red-100 text-red-800';
			case 'processing': return 'bg-blue-100 text-blue-800';
			default: return 'bg-gray-100 text-gray-700';
		}
	}
</script>

<svelte:head>
	<title>Import — ListFlow</title>
</svelte:head>

<div class="p-8">
	<!-- Header -->
	<div class="mb-6">
		<h1 class="text-2xl font-bold text-gray-900">Import Locations</h1>
		<p class="mt-1 text-gray-500">Bring in existing listings from a file or connected platform.</p>
	</div>

	<!-- Tabs -->
	<div class="border-b border-gray-200 mb-6">
		<nav class="flex gap-6 -mb-px">
			{#each [['csv', 'CSV Upload'], ['platform', 'Pull from Platform'], ['history', 'Import History']] as [key, label]}
				<button
					onclick={() => activeTab = key as Tab}
					class="pb-3 text-sm font-medium border-b-2 transition-colors {activeTab === key
						? 'border-blue-600 text-blue-600'
						: 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}"
				>
					{label}
				</button>
			{/each}
		</nav>
	</div>

	<!-- ── CSV Upload Tab ──────────────────────────────────────────────────── -->
	{#if activeTab === 'csv'}
		{#if csvStage === 'upload'}
			<div class="max-w-xl">
				<p class="text-sm text-gray-600 mb-4">
					Upload a CSV file with your location data. Supported columns: name, address,
					city, state, zip, country, phone, website, email, description.
				</p>

				<!-- Drop zone -->
				<div
					role="button"
					tabindex="0"
					ondragover={(e) => { e.preventDefault(); dragOver = true; }}
					ondragleave={() => dragOver = false}
					ondrop={onDrop}
					class="border-2 border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer {dragOver
						? 'border-blue-500 bg-blue-50'
						: 'border-gray-300 hover:border-gray-400'}"
				>
					<svg class="w-10 h-10 mx-auto mb-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
					</svg>
					{#if csvFile}
						<p class="text-sm font-medium text-gray-900">{csvFile.name}</p>
						<p class="text-xs text-gray-500 mt-1">{(csvFile.size / 1024).toFixed(1)} KB</p>
					{:else}
						<p class="text-sm text-gray-600">Drag & drop a CSV file here, or</p>
					{/if}
					<label class="mt-3 inline-flex items-center gap-2 px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 cursor-pointer transition-colors">
						<input type="file" accept=".csv" class="sr-only" onchange={onFileInput} />
						{csvFile ? 'Change file' : 'Browse file'}
					</label>
				</div>

				{#if csvError}
					<p class="mt-3 text-sm text-red-600">{csvError}</p>
				{/if}

				<!-- Options -->
				<label class="flex items-center gap-2 mt-4 text-sm text-gray-700">
					<input type="checkbox" bind:checked={skipDuplicates} class="rounded border-gray-300" />
					Skip rows that match existing locations (deduplication)
				</label>

				<button
					onclick={uploadCsv}
					disabled={!csvFile || csvLoading}
					class="mt-4 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
				>
					{csvLoading ? 'Parsing…' : 'Parse & Preview'}
				</button>
			</div>

		{:else if csvStage === 'preview' && csvPreview}
			<div class="max-w-3xl">
				<!-- Summary -->
				<div class="flex gap-4 mb-4">
					<div class="bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 text-center min-w-[100px]">
						<p class="text-2xl font-bold text-gray-900">{csvPreview.totalRows}</p>
						<p class="text-xs text-gray-500 mt-0.5">Total rows</p>
					</div>
					<div class="bg-green-50 border border-green-200 rounded-lg px-4 py-3 text-center min-w-[100px]">
						<p class="text-2xl font-bold text-green-700">{csvPreview.validRows}</p>
						<p class="text-xs text-green-600 mt-0.5">Valid</p>
					</div>
					{#if csvPreview.invalidRows > 0}
						<div class="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-center min-w-[100px]">
							<p class="text-2xl font-bold text-red-700">{csvPreview.invalidRows}</p>
							<p class="text-xs text-red-600 mt-0.5">Errors</p>
						</div>
					{/if}
				</div>

				<!-- Column mapping info -->
				{#if Object.values(csvPreview.columnMapping).some((v) => v === null)}
					<div class="bg-yellow-50 border border-yellow-200 rounded-lg p-3 mb-4 text-sm text-yellow-800">
						Some columns could not be auto-mapped and will be ignored:
						<strong>
							{Object.entries(csvPreview.columnMapping).filter(([,v]) => v === null).map(([k]) => k).join(', ')}
						</strong>
					</div>
				{/if}

				<!-- Preview table -->
				<div class="border border-gray-200 rounded-lg overflow-hidden mb-4">
					<div class="overflow-x-auto">
						<table class="w-full text-xs">
							<thead class="bg-gray-50">
								<tr>
									<th class="px-3 py-2 text-left font-medium text-gray-500 w-12">#</th>
									<th class="px-3 py-2 text-left font-medium text-gray-500">Name</th>
									<th class="px-3 py-2 text-left font-medium text-gray-500">Address</th>
									<th class="px-3 py-2 text-left font-medium text-gray-500">City</th>
									<th class="px-3 py-2 text-left font-medium text-gray-500">Phone</th>
									<th class="px-3 py-2 text-left font-medium text-gray-500">Status</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-gray-100">
								{#each csvPreview.rows as row}
									<tr class="{row.invalid ? 'bg-red-50' : 'bg-white'} hover:bg-gray-50">
										<td class="px-3 py-2 text-gray-400">{row.rowNumber}</td>
										<td class="px-3 py-2 font-medium text-gray-900">{row.data.name ?? ''}</td>
										<td class="px-3 py-2 text-gray-600">{row.data.streetAddress ?? ''}</td>
										<td class="px-3 py-2 text-gray-600">{row.data.city ?? ''}</td>
										<td class="px-3 py-2 text-gray-600">{row.data.phone ?? ''}</td>
										<td class="px-3 py-2">
											{#if row.invalid}
												<span class="text-red-600 font-medium">Error</span>
											{:else if row.errors.length > 0}
												<span class="text-yellow-600">Warning</span>
											{:else}
												<span class="text-green-600">OK</span>
											{/if}
										</td>
									</tr>
									{#if row.errors.length > 0}
										<tr class="bg-red-50 border-t-0">
											<td colspan="6" class="px-3 pb-2">
												{#each row.errors as err}
													<p class="text-xs text-red-600">• {err.field ? `[${err.field}] ` : ''}{err.message}</p>
												{/each}
											</td>
										</tr>
									{/if}
								{/each}
							</tbody>
						</table>
					</div>
					{#if csvPreview.totalRows > csvPreview.rows.length}
						<p class="text-xs text-gray-500 px-3 py-2 bg-gray-50 border-t border-gray-200">
							Showing first {csvPreview.rows.length} of {csvPreview.totalRows} rows.
						</p>
					{/if}
				</div>

				{#if csvError}
					<p class="mb-3 text-sm text-red-600">{csvError}</p>
				{/if}

				<div class="flex gap-3">
					<button
						onclick={confirmImport}
						disabled={csvPreview.validRows === 0 || csvLoading}
						class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
					>
						Import {csvPreview.validRows} location{csvPreview.validRows === 1 ? '' : 's'}
					</button>
					<button
						onclick={resetCsv}
						class="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
					>
						Cancel
					</button>
				</div>
			</div>

		{:else if csvStage === 'importing'}
			<div class="max-w-xl text-center py-12">
				<div class="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
				<p class="text-gray-600">Importing locations…</p>
			</div>

		{:else if csvStage === 'done' && csvResult}
			<div class="max-w-xl">
				<div class="flex items-start gap-3 p-4 bg-green-50 border border-green-200 rounded-xl mb-6">
					<svg class="w-5 h-5 text-green-600 mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
					</svg>
					<div>
						<p class="text-sm font-medium text-green-800">
							{csvResult.async ? 'Import queued' : 'Import complete'}
						</p>
						{#if !csvResult.async}
							<p class="text-sm text-green-700 mt-1">
								{csvResult.importedRows} imported · {csvResult.skippedRows} skipped · {csvResult.failedRows} failed
							</p>
						{:else}
							<p class="text-sm text-green-700 mt-1">
								Your file is being processed in the background. Check Import History for progress.
							</p>
						{/if}
					</div>
				</div>

				<div class="flex gap-3">
					<a
						href="/locations"
						class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
					>
						View Locations
					</a>
					<button
						onclick={resetCsv}
						class="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
					>
						Import another file
					</button>
				</div>
			</div>
		{/if}
	{/if}

	<!-- ── Platform Pull Tab ───────────────────────────────────────────────── -->
	{#if activeTab === 'platform'}
		<div class="max-w-xl">
			{#if connections.length === 0}
				<div class="text-center py-12 border-2 border-dashed border-gray-200 rounded-xl">
					<svg class="w-10 h-10 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
					</svg>
					<p class="text-gray-500 text-sm">No platform connections yet.</p>
					<a
						href="/settings"
						class="mt-3 inline-flex items-center gap-1 text-sm text-blue-600 hover:underline"
					>
						Connect a platform
					</a>
				</div>
			{:else}
				<p class="text-sm text-gray-600 mb-4">
					Select a connected platform to fetch and import your existing listings.
					Duplicate locations will be skipped automatically.
				</p>

				<div class="space-y-2 mb-6">
					{#each connections as conn}
						<label class="flex items-center gap-3 p-3 border rounded-lg cursor-pointer transition-colors {pullPlatform === conn.platform ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'}">
							<input
								type="radio"
								name="platform"
								value={conn.platform}
								bind:group={pullPlatform}
								class="sr-only"
							/>
							<div class="flex-1">
								<p class="text-sm font-medium text-gray-900">{platformLabel(conn.platform)}</p>
								{#if conn.externalAccountName}
									<p class="text-xs text-gray-500">{conn.externalAccountName}</p>
								{/if}
							</div>
							{#if pullPlatform === conn.platform}
								<svg class="w-4 h-4 text-blue-600" fill="currentColor" viewBox="0 0 20 20">
									<path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd" />
								</svg>
							{/if}
						</label>
					{/each}
				</div>

				{#if pullResult}
					<div class="p-4 bg-green-50 border border-green-200 rounded-xl mb-4">
						<p class="text-sm font-medium text-green-800">Pull complete</p>
						<p class="text-sm text-green-700 mt-1">
							{pullResult.totalFetched} fetched · {pullResult.importedRows} imported · {pullResult.skippedRows} duplicates skipped
						</p>
					</div>
				{/if}

				{#if pullError}
					<p class="mb-3 text-sm text-red-600">{pullError}</p>
				{/if}

				<button
					onclick={pullFromPlatform}
					disabled={!pullPlatform || pullLoading}
					class="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
				>
					{pullLoading ? 'Fetching…' : 'Pull listings'}
				</button>
			{/if}
		</div>
	{/if}

	<!-- ── Import History Tab ─────────────────────────────────────────────── -->
	{#if activeTab === 'history'}
		{#if recentImports.length === 0}
			<div class="text-center py-12">
				<p class="text-gray-500 text-sm">No imports yet.</p>
			</div>
		{:else}
			<div class="border border-gray-200 rounded-xl overflow-hidden">
				<table class="w-full text-sm">
					<thead class="bg-gray-50">
						<tr>
							<th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">Type</th>
							<th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">Source</th>
							<th class="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">Imported</th>
							<th class="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">Skipped</th>
							<th class="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">Failed</th>
							<th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">Status</th>
							<th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">Date</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-gray-100 bg-white">
						{#each recentImports as job}
							<tr class="hover:bg-gray-50">
								<td class="px-4 py-3 font-medium text-gray-900 capitalize">{job.type === 'csv' ? 'CSV' : 'Platform pull'}</td>
								<td class="px-4 py-3 text-gray-600">
									{job.type === 'csv' ? (job.filename ?? 'import.csv') : platformLabel(job.platform ?? '')}
								</td>
								<td class="px-4 py-3 text-right text-gray-900">{job.importedRows}</td>
								<td class="px-4 py-3 text-right text-gray-500">{job.skippedRows}</td>
								<td class="px-4 py-3 text-right {job.failedRows > 0 ? 'text-red-600' : 'text-gray-500'}">{job.failedRows}</td>
								<td class="px-4 py-3">
									<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium {statusBadgeClass(job.status)}">
										{job.status}
									</span>
								</td>
								<td class="px-4 py-3 text-gray-500 text-xs">{formatDate(job.createdAt)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
</div>
