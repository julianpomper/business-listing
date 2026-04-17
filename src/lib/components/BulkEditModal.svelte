<script lang="ts">
	interface Props {
		selectedCount: number;
		onClose: () => void;
		onSave: (updates: BulkUpdates) => Promise<void>;
	}

	export interface BulkUpdates {
		status?: 'draft' | 'active' | 'suspended' | 'closed';
		phone?: string;
		website?: string;
		email?: string;
		description?: string;
		timezone?: string;
	}

	let { selectedCount, onClose, onSave }: Props = $props();

	// Form fields — empty means "don't update this field"
	let status = $state<string>('');
	let phone = $state('');
	let website = $state('');
	let email = $state('');
	let description = $state('');
	let timezone = $state('');

	let saving = $state(false);
	let errors = $state<Record<string, string>>({});

	// Build the updates object — only include fields the user actually filled in
	const updates = $derived.by<BulkUpdates>(() => {
		const u: BulkUpdates = {};
		if (status) u.status = status as BulkUpdates['status'];
		if (phone.trim()) u.phone = phone.trim();
		if (website.trim()) u.website = website.trim();
		if (email.trim()) u.email = email.trim();
		if (description.trim()) u.description = description.trim();
		if (timezone.trim()) u.timezone = timezone.trim();
		return u;
	});

	const hasChanges = $derived(Object.keys(updates).length > 0);

	function validate(): boolean {
		const errs: Record<string, string> = {};

		if (website.trim()) {
			try {
				const url = new URL(website.trim());
				if (!['http:', 'https:'].includes(url.protocol)) {
					errs.website = 'URL must use http or https';
				}
			} catch {
				errs.website = 'Enter a valid URL (e.g. https://example.com)';
			}
		}

		if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
			errs.email = 'Enter a valid email address';
		}

		errors = errs;
		return Object.keys(errs).length === 0;
	}

	async function handleSave() {
		if (!validate() || !hasChanges) return;
		saving = true;
		try {
			await onSave(updates);
			onClose();
		} catch {
			// Error is surfaced via the page's bulkActionError banner.
			// Close the modal so that banner becomes visible to the user.
			onClose();
		} finally {
			saving = false;
		}
	}

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === e.currentTarget) onClose();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onClose();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	role="dialog"
	aria-modal="true"
	aria-labelledby="bulk-edit-title"
	tabindex="-1"
	class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
	onclick={handleBackdropClick}
	onkeydown={handleKeydown}
>
	<div
		class="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col"
		role="document"
	>
		<!-- Header -->
		<div class="flex items-center justify-between px-6 py-4 border-b border-gray-100">
			<div>
				<h2 id="bulk-edit-title" class="text-lg font-semibold text-gray-900">Edit {selectedCount} location{selectedCount === 1 ? '' : 's'}</h2>
				<p class="text-sm text-gray-500 mt-0.5">Only filled fields will be updated. Leave blank to keep existing values.</p>
			</div>
			<button
				type="button"
				onclick={onClose}
				class="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
				aria-label="Close"
			>
				<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>

		<!-- Form -->
		<div class="px-6 py-4 space-y-4 overflow-y-auto flex-1">
			<!-- Status -->
			<div>
				<label for="bulk-status" class="block text-sm font-medium text-gray-700 mb-1">Status</label>
				<select
					id="bulk-status"
					bind:value={status}
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white"
				>
					<option value="">— Keep existing —</option>
					<option value="active">Active</option>
					<option value="draft">Draft</option>
					<option value="suspended">Suspended</option>
					<option value="closed">Closed</option>
				</select>
			</div>

			<!-- Phone -->
			<div>
				<label for="bulk-phone" class="block text-sm font-medium text-gray-700 mb-1">Phone</label>
				<input
					id="bulk-phone"
					type="tel"
					bind:value={phone}
					placeholder="— Keep existing —"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
				/>
			</div>

			<!-- Website -->
			<div>
				<label for="bulk-website" class="block text-sm font-medium text-gray-700 mb-1">Website</label>
				<input
					id="bulk-website"
					type="url"
					bind:value={website}
					placeholder="— Keep existing —"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
						{errors.website ? 'border-red-400' : ''}"
				/>
				{#if errors.website}
					<p class="mt-1 text-xs text-red-600">{errors.website}</p>
				{/if}
			</div>

			<!-- Email -->
			<div>
				<label for="bulk-email" class="block text-sm font-medium text-gray-700 mb-1">Email</label>
				<input
					id="bulk-email"
					type="email"
					bind:value={email}
					placeholder="— Keep existing —"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
						{errors.email ? 'border-red-400' : ''}"
				/>
				{#if errors.email}
					<p class="mt-1 text-xs text-red-600">{errors.email}</p>
				{/if}
			</div>

			<!-- Timezone -->
			<div>
				<label for="bulk-timezone" class="block text-sm font-medium text-gray-700 mb-1">Timezone</label>
				<input
					id="bulk-timezone"
					type="text"
					bind:value={timezone}
					placeholder="— Keep existing —"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
				/>
				<p class="mt-1 text-xs text-gray-400">e.g. America/New_York, Europe/London</p>
			</div>

			<!-- Description -->
			<div>
				<label for="bulk-description" class="block text-sm font-medium text-gray-700 mb-1">Description</label>
				<textarea
					id="bulk-description"
					bind:value={description}
					rows="3"
					placeholder="— Keep existing —"
					class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
				></textarea>
			</div>

			<!-- Preview of changes -->
			{#if hasChanges}
				<div class="bg-blue-50 border border-blue-200 rounded-lg p-3">
					<p class="text-xs font-semibold text-blue-800 mb-1.5">Changes to apply:</p>
					<ul class="space-y-0.5">
						{#each Object.entries(updates) as [field, value]}
							<li class="text-xs text-blue-700">
								<span class="font-medium capitalize">{field}</span>: {String(value)}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</div>

		<!-- Footer -->
		<div class="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-100">
			<button
				type="button"
				onclick={onClose}
				class="px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
			>
				Cancel
			</button>
			<button
				type="button"
				onclick={handleSave}
				disabled={!hasChanges || saving}
				class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
			>
				{#if saving}
					<svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
					</svg>
					Saving…
				{:else}
					Apply to {selectedCount} location{selectedCount === 1 ? '' : 's'}
				{/if}
			</button>
		</div>
	</div>
</div>
