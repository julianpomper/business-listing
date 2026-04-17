<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import PlatformStatusBadge from '$lib/components/PlatformStatusBadge.svelte';
	import SyncButton from '$lib/components/SyncButton.svelte';
	import StarRating from '$lib/components/StarRating.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import MediaGallery from '$lib/components/MediaGallery.svelte';
	import ValidationWarnings from '$lib/components/ValidationWarnings.svelte';

	let { data } = $props();
	const { location, listings, recentJobs, reviewStats, recentReviews, mediaItems, health, assignedLabels, allLabels, recentAuditLogs, hours, hourTemplates, validationReport, pendingChangeEvents, activeDuplicates, recentQuestions, unansweredQuestionsCount, locationPhotos: initialPhotos } = $derived(data);

	// ── Platform Photos ───────────────────────────────────────────────────────────
	let photos = $state(initialPhotos);
	let photoUploadFile = $state<File | null>(null);
	let photoCategory = $state('ADDITIONAL');
	let photoUploading = $state(false);
	let photoDeleteId = $state<string | null>(null);

	const PHOTO_CATEGORIES = [
		{ value: 'ADDITIONAL', label: 'Additional' },
		{ value: 'EXTERIOR', label: 'Exterior' },
		{ value: 'INTERIOR', label: 'Interior' },
		{ value: 'PRODUCT', label: 'Product' },
		{ value: 'AT_WORK', label: 'At Work' },
		{ value: 'FOOD_AND_DRINK', label: 'Food & Drink' },
		{ value: 'MENU', label: 'Menu' },
		{ value: 'COMMON_AREA', label: 'Common Area' },
		{ value: 'ROOMS', label: 'Rooms' },
		{ value: 'TEAMS', label: 'Teams' },
		{ value: 'LOGO', label: 'Logo' },
		{ value: 'COVER', label: 'Cover' }
	];

	const syncStatusBadge: Record<string, { label: string; css: string }> = {
		pending:        { label: 'Pending',        css: 'bg-yellow-100 text-yellow-700' },
		uploading:      { label: 'Uploading',      css: 'bg-blue-100 text-blue-700 animate-pulse' },
		synced:         { label: 'Synced',         css: 'bg-green-100 text-green-700' },
		rejected:       { label: 'Rejected',       css: 'bg-red-100 text-red-700' },
		pending_delete: { label: 'Deleting',       css: 'bg-orange-100 text-orange-700' },
		deleted:        { label: 'Deleted',        css: 'bg-gray-100 text-gray-500' }
	};

	async function uploadPhoto() {
		if (!photoUploadFile) return;
		photoUploading = true;
		try {
			const fd = new FormData();
			fd.append('file', photoUploadFile);
			fd.append('category', photoCategory);
			const res = await fetch(`/api/locations/${location.id}/photos`, { method: 'POST', body: fd });
			if (res.ok) {
				const body = await res.json();
				photos = [...(body.data as typeof photos), ...photos];
				photoUploadFile = null;
				showToast('Photo uploaded and queued for sync', 'success');
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Upload failed', 'error');
			}
		} catch {
			showToast('Network error during upload', 'error');
		} finally {
			photoUploading = false;
		}
	}

	async function deletePhoto(photoId: string) {
		photoDeleteId = photoId;
		try {
			const res = await fetch(`/api/locations/${location.id}/photos/${photoId}`, { method: 'DELETE' });
			if (res.ok) {
				photos = photos.map((p) => p.id === photoId ? { ...p, syncStatus: 'pending_delete' } : p);
				showToast('Photo deletion queued', 'success');
			} else {
				showToast('Failed to delete photo', 'error');
			}
		} catch {
			showToast('Network error', 'error');
		} finally {
			photoDeleteId = null;
		}
	}

	// ── Protection / change events ────────────────────────────────────────────────
	let changeEvents = $state<typeof pendingChangeEvents>(pendingChangeEvents);
	let revertingEventId = $state<string | null>(null);
	let acknowledgingEventId = $state<string | null>(null);

	async function revertChange(eventId: string) {
		revertingEventId = eventId;
		try {
			const res = await fetch(`/api/locations/${location.id}/change-events/${eventId}/revert`, {
				method: 'POST'
			});
			if (res.ok) {
				changeEvents = changeEvents.filter((e) => e.id !== eventId);
				showToast('Revert queued — data will be pushed back shortly', 'success');
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to revert', 'error');
			}
		} catch {
			showToast('Network error. Please try again.', 'error');
		} finally {
			revertingEventId = null;
		}
	}

	async function acknowledgeChange(eventId: string) {
		acknowledgingEventId = eventId;
		try {
			const res = await fetch(`/api/locations/${location.id}/change-events/${eventId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ status: 'acknowledged' })
			});
			if (res.ok) {
				changeEvents = changeEvents.filter((e) => e.id !== eventId);
			} else {
				showToast('Failed to acknowledge', 'error');
			}
		} catch {
			showToast('Network error. Please try again.', 'error');
		} finally {
			acknowledgingEventId = null;
		}
	}

	function formatFieldName(field: string): string {
		return field.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
	}

	function formatFieldValue(val: unknown): string {
		if (val === null || val === undefined) return '(empty)';
		if (typeof val === 'boolean') return val ? 'Yes' : 'No';
		if (Array.isArray(val)) return `${val.length} entries`;
		return String(val);
	}

	// ── Labels ────────────────────────────────────────────────────────────────────
	let showLabelPicker = $state(false);
	let pendingLabelIds = $state<Set<string>>(new Set());
	let isSavingLabels = $state(false);

	function openLabelPicker() {
		pendingLabelIds = new Set(assignedLabels.map((l: { id: string }) => l.id));
		showLabelPicker = true;
	}

	async function saveLabelAssignments() {
		isSavingLabels = true;
		try {
			const currentIds = new Set(assignedLabels.map((l: { id: string }) => l.id));
			const toAdd = [...pendingLabelIds].filter((id) => !currentIds.has(id));
			const toRemove = [...currentIds].filter((id) => !pendingLabelIds.has(id));

			const reqs: Promise<Response>[] = [];
			if (toAdd.length > 0) {
				reqs.push(
					fetch(`/api/locations/${location.id}/labels`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ labelIds: toAdd })
					})
				);
			}
			if (toRemove.length > 0) {
				reqs.push(
					fetch(`/api/locations/${location.id}/labels`, {
						method: 'DELETE',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ labelIds: toRemove })
					})
				);
			}

			const results = await Promise.all(reqs);
			const allOk = results.every((r) => r.ok);
			if (allOk) {
				showLabelPicker = false;
				await invalidateAll();
				showToast('Labels updated', 'success');
			} else {
				showToast('Failed to update labels', 'error');
			}
		} finally {
			isSavingLabels = false;
		}
	}

	// ── Audit log ─────────────────────────────────────────────────────────────────
	const auditActionLabel: Record<string, string> = {
		create: 'Created',
		update: 'Updated',
		delete: 'Deleted',
		sync_started: 'Sync started',
		sync_completed: 'Sync completed',
		sync_failed: 'Sync failed',
		login: 'Login',
		logout: 'Logout',
		token_refresh: 'Token refreshed',
		platform_connected: 'Platform connected',
		platform_disconnected: 'Platform disconnected'
	};

	const auditActionColor: Record<string, string> = {
		create: 'bg-green-100 text-green-700',
		update: 'bg-blue-100 text-blue-700',
		delete: 'bg-red-100 text-red-700',
		sync_started: 'bg-purple-100 text-purple-700',
		sync_completed: 'bg-green-100 text-green-700',
		sync_failed: 'bg-red-100 text-red-700',
		platform_connected: 'bg-indigo-100 text-indigo-700',
		platform_disconnected: 'bg-gray-100 text-gray-600'
	};

	function formatAuditDiff(entry: { action: string; before: string | null; after: string | null; metadata: string | null }): string | null {
		if (entry.action === 'update' && entry.before && entry.after) {
			try {
				const before = JSON.parse(entry.before);
				const after = JSON.parse(entry.after);
				const changed = Object.keys(after).filter(
					(k) => !['updatedAt', 'createdAt', 'id', 'accountId'].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k])
				);
				if (changed.length > 0) return changed.join(', ') + ' changed';
			} catch { /* ignore */ }
		}
		if (entry.action === 'sync_started' && entry.metadata) {
			try {
				const m = JSON.parse(entry.metadata);
				if (m.platforms) return m.platforms.join(', ');
			} catch { /* ignore */ }
		}
		return null;
	}

	// ── Hours & template application ────────────────────────────────────────────
	const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

	const regularHours = $derived((hours ?? []).filter((h: { type: string }) => h.type === 'regular'));
	const specialHours = $derived((hours ?? []).filter((h: { type: string }) => h.type === 'special'));
	const holidayHours = $derived((hours ?? []).filter((h: { type: string }) => h.type === 'holiday'));

	function formatHourEntry(entry: { isClosed: boolean; is24Hours: boolean; openTime?: string | null; closeTime?: string | null }): string {
		if (entry.isClosed) return 'Closed';
		if (entry.is24Hours) return 'Open 24 hours';
		if (entry.openTime && entry.closeTime) return `${entry.openTime} – ${entry.closeTime}`;
		return '—';
	}

	let showApplyModal = $state(false);
	let selectedTemplateId = $state('');
	let applyMode = $state<'replace' | 'merge'>('replace');
	let applyingTemplate = $state(false);

	async function applyTemplate() {
		if (!selectedTemplateId) return;
		applyingTemplate = true;
		try {
			const res = await fetch(
				`/api/hour-templates/${selectedTemplateId}/apply/${location.id}`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ mode: applyMode })
				}
			);
			if (res.ok) {
				showToast('Template applied successfully', 'success');
				showApplyModal = false;
				selectedTemplateId = '';
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to apply template', 'error');
			}
		} catch {
			showToast('Network error. Please try again.', 'error');
		} finally {
			applyingTemplate = false;
		}
	}


	const gradeConfig = {
		excellent: { bar: 'bg-green-500', text: 'text-green-700', bg: 'bg-green-50', label: 'Excellent' },
		good:      { bar: 'bg-blue-500',  text: 'text-blue-700',  bg: 'bg-blue-50',  label: 'Good' },
		fair:      { bar: 'bg-yellow-500', text: 'text-yellow-700', bg: 'bg-yellow-50', label: 'Fair' },
		poor:      { bar: 'bg-red-500',   text: 'text-red-700',   bg: 'bg-red-50',   label: 'Poor' }
	} as const;

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);
	let replyingTo = $state<string | null>(null);
	let replyText = $state('');
	let replyLoading = $state(false);

	function showToast(message: string, type: 'success' | 'error') {
		toast = { message, type };
		setTimeout(() => (toast = null), 4000);
	}

	const statusConfig = {
		active: 'bg-green-100 text-green-700',
		draft: 'bg-gray-100 text-gray-600',
		suspended: 'bg-yellow-100 text-yellow-700',
		closed: 'bg-red-100 text-red-700'
	};

	const addressParts = $derived(
		[location.streetAddress, location.city, location.state, location.postalCode, location.countryCode]
			.filter(Boolean)
			.join(', ')
	);

	async function fetchReviews() {
		const res = await fetch(`/api/locations/${location.id}/reviews`, { method: 'POST' });
		if (res.ok) {
			showToast('Reviews fetched successfully', 'success');
			await invalidateAll();
		} else {
			showToast('Failed to fetch reviews', 'error');
		}
	}

	async function submitReply(reviewId: string) {
		if (!replyText.trim()) return;
		replyLoading = true;
		try {
			const res = await fetch(`/api/locations/${location.id}/reviews/${reviewId}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text: replyText.trim() })
			});
			if (res.ok) {
				showToast('Reply posted', 'success');
				replyingTo = null;
				replyText = '';
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to post reply', 'error');
			}
		} finally {
			replyLoading = false;
		}
	}

	async function updateReviewStatus(reviewId: string, status: string) {
		await fetch(`/api/locations/${location.id}/reviews/${reviewId}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ status })
		});
		await invalidateAll();
	}

	const jobStatusConfig = {
		pending: 'text-yellow-600 bg-yellow-50',
		active: 'text-blue-600 bg-blue-50 animate-pulse',
		completed: 'text-green-600 bg-green-50',
		failed: 'text-red-600 bg-red-50',
		cancelled: 'text-gray-500 bg-gray-50'
	};

	// Q&A state
	let answeringQuestion = $state<string | null>(null);
	let answerText = $state('');
	let answerLoading = $state(false);
	let qaFilter = $state<'all' | 'unanswered'>('all');

	async function syncQuestions() {
		const res = await fetch(`/api/locations/${location.id}/questions`, { method: 'POST' });
		if (res.ok) {
			const body = await res.json();
			showToast(`Synced ${body.data.synced} question(s)`, 'success');
			await invalidateAll();
		} else {
			showToast('Failed to sync Q&A', 'error');
		}
	}

	async function loadSuggestedAnswer(questionId: string) {
		const res = await fetch(
			`/api/locations/${location.id}/questions/${questionId}/answers?suggested=true`
		);
		if (res.ok) {
			const body = await res.json();
			if (body.data.suggested) answerText = body.data.suggested;
		}
	}

	async function submitAnswer(questionId: string, existingAnswerId: string | null) {
		if (!answerText.trim()) return;
		answerLoading = true;
		try {
			const method = existingAnswerId ? 'PATCH' : 'POST';
			const res = await fetch(
				`/api/locations/${location.id}/questions/${questionId}/answers`,
				{
					method,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ text: answerText.trim() })
				}
			);
			if (res.ok) {
				showToast(existingAnswerId ? 'Answer updated' : 'Answer posted', 'success');
				answeringQuestion = null;
				answerText = '';
				await invalidateAll();
			} else {
				const body = await res.json().catch(() => ({}));
				showToast(body.error ?? 'Failed to post answer', 'error');
			}
		} finally {
			answerLoading = false;
		}
	}

	async function deleteAnswer(questionId: string) {
		const res = await fetch(
			`/api/locations/${location.id}/questions/${questionId}/answers`,
			{ method: 'DELETE' }
		);
		if (res.ok) {
			showToast('Answer deleted', 'success');
			await invalidateAll();
		} else {
			showToast('Failed to delete answer', 'error');
		}
	}

	const filteredQuestions = $derived(
		qaFilter === 'unanswered'
			? recentQuestions.filter((q) => !q.hasOwnerAnswer)
			: recentQuestions
	);
</script>

<svelte:head>
	<title>{location.name} — ListFlow</title>
</svelte:head>

<!-- Toast -->
{#if toast}
	<div class="fixed top-4 right-4 z-50">
		<Toast message={toast.message} type={toast.type} onDismiss={() => (toast = null)} />
	</div>
{/if}

<div class="p-8">
	<!-- Header -->
	<div class="flex items-start justify-between gap-4 mb-6">
		<div>
			<a href="/locations" class="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2">
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
				</svg>
				Locations
			</a>
			<div class="flex items-center gap-3">
				<h1 class="text-2xl font-bold text-gray-900">{location.name}</h1>
				<span class="text-sm px-2.5 py-1 rounded-full font-medium {statusConfig[location.status]}">
					{location.status.charAt(0).toUpperCase() + location.status.slice(1)}
				</span>
			</div>
			{#if addressParts}
				<p class="mt-1 text-gray-500 text-sm">{addressParts}</p>
			{/if}

			<!-- Label chips + assignment trigger -->
			<div class="mt-2 flex flex-wrap items-center gap-1.5">
				{#each assignedLabels as label (label.id)}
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
				{#if allLabels.length > 0}
					<button
						type="button"
						onclick={openLabelPicker}
						class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium text-gray-500 border border-dashed border-gray-300 hover:border-blue-400 hover:text-blue-600 transition-colors"
					>
						<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
						</svg>
						{assignedLabels.length === 0 ? 'Add label' : 'Edit labels'}
					</button>
				{/if}
			</div>
		</div>

		<div class="flex items-center gap-2 shrink-0">
			<SyncButton
				locationId={location.id}
				onSuccess={() => {
					showToast('Sync started successfully', 'success');
					setTimeout(() => invalidateAll(), 2000);
				}}
				onError={(msg) => showToast(msg, 'error')}
			/>
			<a
				href="/locations/{location.id}/edit"
				class="inline-flex items-center gap-2 px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
				</svg>
				Edit
			</a>
		</div>
	</div>

	<!-- Platform readiness / validation warnings -->
	{#if validationReport}
		<div class="mb-6">
			<h2 class="text-sm font-medium text-gray-700 mb-2">Platform readiness</h2>
			<ValidationWarnings platforms={validationReport.platforms} compact={true} />
		</div>
	{/if}

	<!-- Duplicate alert banner -->
	{#if activeDuplicates && activeDuplicates.length > 0}
		<div class="mb-6 flex items-center justify-between gap-4 bg-yellow-50 border border-yellow-200 rounded-xl px-5 py-4">
			<div class="flex items-center gap-3">
				<svg class="w-5 h-5 text-yellow-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
				</svg>
				<span class="text-sm font-medium text-yellow-800">
					{activeDuplicates.length} potential duplicate listing{activeDuplicates.length > 1 ? 's' : ''} detected
				</span>
			</div>
			<a
				href="/locations/{location.id}/duplicates"
				class="shrink-0 text-sm font-medium text-yellow-800 underline hover:text-yellow-900"
			>
				Review duplicates
			</a>
		</div>
	{/if}

	<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
		<!-- Left column: details + platform listings -->
		<div class="lg:col-span-2 space-y-6">
			<!-- Business info -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Business information</h2>
				<dl class="space-y-3">
					{#if location.description}
						<div>
							<dt class="text-xs font-medium text-gray-500 uppercase tracking-wide">Description</dt>
							<dd class="mt-1 text-sm text-gray-900">{location.description}</dd>
						</div>
					{/if}
					{#if location.phone}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Phone</dt>
							<dd class="text-sm text-gray-900">{location.phoneFormatted ?? location.phone}</dd>
						</div>
					{/if}
					{#if location.email}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Email</dt>
							<dd class="text-sm text-gray-900">
								<a href="mailto:{location.email}" class="text-blue-600 hover:underline">{location.email}</a>
							</dd>
						</div>
					{/if}
					{#if location.website}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Website</dt>
							<dd class="text-sm">
								<a href={location.website} target="_blank" rel="noopener noreferrer" class="text-blue-600 hover:underline truncate block max-w-xs">
									{location.website}
								</a>
							</dd>
						</div>
					{/if}
					{#if location.timezone}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Timezone</dt>
							<dd class="text-sm text-gray-900">{location.timezone}</dd>
						</div>
					{/if}
					{#if location.storeCode}
						<div class="flex items-center gap-3">
							<dt class="w-24 text-xs font-medium text-gray-500 uppercase tracking-wide shrink-0">Store code</dt>
							<dd class="text-sm text-gray-900 font-mono">{location.storeCode}</dd>
						</div>
					{/if}
				</dl>
			</div>

			<!-- Opening hours -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<div class="flex items-center justify-between mb-4">
					<h2 class="text-base font-semibold text-gray-900">Opening hours</h2>
					{#if hourTemplates && hourTemplates.length > 0}
						<button
							onclick={() => (showApplyModal = true)}
							class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
						>
							<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
							</svg>
							Apply template
						</button>
					{/if}
				</div>

				{#if !hours || hours.length === 0}
					<div class="text-center py-6">
						<p class="text-sm text-gray-400">No hours set.</p>
						{#if hourTemplates && hourTemplates.length > 0}
							<button
								onclick={() => (showApplyModal = true)}
								class="mt-2 text-sm text-blue-600 hover:underline"
							>
								Apply a template to get started
							</button>
						{:else}
							<a href="/settings/hour-templates" class="mt-2 block text-sm text-blue-600 hover:underline">
								Create an hour template
							</a>
						{/if}
					</div>
				{:else}
					<div class="space-y-4">
						{#if regularHours.length > 0}
							<div>
								<h3 class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Regular</h3>
								<div class="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
									{#each regularHours as entry}
										<div class="flex items-center justify-between px-3 py-2 text-sm">
											<span class="text-gray-700 w-24 shrink-0">{DAY_NAMES_FULL[entry.dayOfWeek ?? 0]}</span>
											<span class="text-gray-500">{formatHourEntry(entry)}</span>
										</div>
									{/each}
								</div>
							</div>
						{/if}
						{#if specialHours.length > 0}
							<div>
								<h3 class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Special</h3>
								<div class="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
									{#each specialHours as entry}
										<div class="flex items-center justify-between px-3 py-2 text-sm">
											<span class="text-gray-700">{entry.specialDate}{entry.label ? ` (${entry.label})` : ''}</span>
											<span class="text-gray-500">{formatHourEntry(entry)}</span>
										</div>
									{/each}
								</div>
							</div>
						{/if}
						{#if holidayHours.length > 0}
							<div>
								<h3 class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Holidays</h3>
								<div class="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
									{#each holidayHours as entry}
										<div class="flex items-center justify-between px-3 py-2 text-sm">
											<span class="text-gray-700">{entry.specialDate}{entry.label ? ` (${entry.label})` : ''}</span>
											<span class="text-gray-500">{formatHourEntry(entry)}</span>
										</div>
									{/each}
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</div>

			<!-- Media gallery -->
			<MediaGallery
				locationId={location.id}
				items={mediaItems}
				onToast={showToast}
			/>

			<!-- Platform Photos -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Platform photos</h2>

				<!-- Upload zone -->
				<div class="mb-5 p-4 border border-dashed border-gray-300 rounded-lg bg-gray-50">
					<div class="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
						<div class="flex-1 min-w-0">
							<label class="block text-xs font-medium text-gray-600 mb-1" for="photo-upload-file">
								Image file
							</label>
							<input
								id="photo-upload-file"
								type="file"
								accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
								class="block w-full text-sm text-gray-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-sm file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
								onchange={(e) => { photoUploadFile = (e.currentTarget as HTMLInputElement).files?.[0] ?? null; }}
							/>
						</div>
						<div>
							<label class="block text-xs font-medium text-gray-600 mb-1" for="photo-category">
								Category
							</label>
							<select
								id="photo-category"
								bind:value={photoCategory}
								class="text-sm border border-gray-300 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
							>
								{#each PHOTO_CATEGORIES as cat}
									<option value={cat.value}>{cat.label}</option>
								{/each}
							</select>
						</div>
						<button
							onclick={uploadPhoto}
							disabled={!photoUploadFile || photoUploading}
							class="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
						>
							{#if photoUploading}
								<svg class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
									<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
									<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
								</svg>
								Uploading…
							{:else}
								<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
								</svg>
								Upload
							{/if}
						</button>
					</div>
				</div>

				{#if photos.length === 0}
					<div class="text-center py-6">
						<svg class="w-8 h-8 text-gray-300 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
						</svg>
						<p class="text-sm text-gray-400">No photos uploaded yet.</p>
					</div>
				{:else}
					<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
						{#each photos as photo (photo.id)}
							<div class="relative group rounded-lg overflow-hidden border border-gray-200 aspect-square bg-gray-100">
								{#if photo.url}
									<img
										src={photo.url}
										alt={photo.altText ?? photo.originalFilename ?? 'Photo'}
										class="w-full h-full object-cover"
										loading="lazy"
									/>
								{:else}
									<div class="flex items-center justify-center h-full">
										<svg class="w-8 h-8 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
											<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
										</svg>
									</div>
								{/if}

								<!-- Overlay with status + actions -->
								<div class="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-between p-2">
									<div class="flex items-start justify-between">
										<span class="text-xs font-medium text-white bg-black/60 px-1.5 py-0.5 rounded capitalize">
											{photo.platform}
										</span>
										<button
											onclick={() => deletePhoto(photo.id)}
											disabled={photoDeleteId === photo.id || photo.syncStatus === 'pending_delete'}
											class="p-1 rounded bg-red-600/80 text-white hover:bg-red-700 disabled:opacity-50"
											title="Delete photo"
										>
											<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
												<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
											</svg>
										</button>
									</div>
									<div class="flex flex-col gap-1">
										<span class="text-xs text-white/80">{photo.category}</span>
										{#if syncStatusBadge[photo.syncStatus]}
											<span class="text-xs px-1.5 py-0.5 rounded self-start {syncStatusBadge[photo.syncStatus].css}">
												{syncStatusBadge[photo.syncStatus].label}
											</span>
										{/if}
									</div>
								</div>
							</div>
						{/each}
					</div>

					{#if photos.length >= 50}
						<p class="text-xs text-gray-400 mt-3 text-center">Showing first 50 photos. Use the API to manage more.</p>
					{/if}
				{/if}
			</div>

			<!-- Platform listings -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Platform listings</h2>
				{#if listings.length === 0}
					<p class="text-sm text-gray-500">No platform listings yet. Trigger a sync to publish this location.</p>
				{:else}
					<div class="space-y-3">
						{#each listings as listing}
							<div class="flex items-center justify-between p-3 rounded-lg border border-gray-100 bg-gray-50">
								<PlatformStatusBadge
									platform={listing.platform}
									status={listing.syncStatus}
									listingUrl={listing.listingUrl}
								/>
								<div class="text-xs text-gray-400">
									{#if listing.lastSyncedAt}
										Synced {new Date(listing.lastSyncedAt).toLocaleDateString()}
									{:else if listing.lastErrorAt}
										<span class="text-red-500">
											Error: {listing.lastErrorMessage?.slice(0, 60) ?? 'Unknown error'}
										</span>
									{:else}
										Never synced
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>

		<!-- Reviews section -->
		<div class="lg:col-span-2">
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<div class="flex items-center justify-between mb-4">
					<div>
						<h2 class="text-base font-semibold text-gray-900">Reviews</h2>
						{#if reviewStats.total > 0}
							<div class="flex items-center gap-2 mt-1">
								<StarRating rating={reviewStats.avgRating ? Number(reviewStats.avgRating) : null} size="sm" />
								<span class="text-xs text-gray-500">{reviewStats.total} review{reviewStats.total === 1 ? '' : 's'}</span>
							</div>
						{/if}
					</div>
					<button
						onclick={fetchReviews}
						class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
					>
						<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
						</svg>
						Fetch reviews
					</button>
				</div>

				{#if recentReviews.length === 0}
					<div class="text-center py-8">
						<svg class="w-8 h-8 text-gray-300 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
						</svg>
						<p class="text-sm text-gray-400">No reviews yet. Click "Fetch reviews" to pull from connected platforms.</p>
					</div>
				{:else}
					<div class="space-y-4">
						{#each recentReviews as review}
							<div class="border border-gray-100 rounded-lg p-4">
								<div class="flex items-start justify-between gap-4">
									<div class="flex items-start gap-3 flex-1 min-w-0">
										{#if review.reviewerPhotoUrl}
											<img src={review.reviewerPhotoUrl} alt={review.reviewerName ?? 'Reviewer'} class="w-8 h-8 rounded-full object-cover shrink-0" />
										{:else}
											<div class="w-8 h-8 bg-gray-200 rounded-full flex items-center justify-center shrink-0">
												<span class="text-gray-500 text-xs font-medium">
													{review.reviewerName?.[0]?.toUpperCase() ?? '?'}
												</span>
											</div>
										{/if}
										<div class="flex-1 min-w-0">
											<div class="flex items-center gap-2 flex-wrap">
												<span class="text-sm font-medium text-gray-900">{review.reviewerName ?? 'Anonymous'}</span>
												<span class="text-xs text-gray-400 capitalize">{review.platform}</span>
												{#if review.reviewedAt}
													<span class="text-xs text-gray-400">{new Date(review.reviewedAt).toLocaleDateString()}</span>
												{/if}
											</div>
											<StarRating rating={review.rating} size="sm" />
											{#if review.body}
												<p class="mt-1 text-sm text-gray-700">{review.body}</p>
											{/if}
											{#if review.replyText}
												<div class="mt-2 pl-3 border-l-2 border-blue-200">
													<p class="text-xs text-gray-500 font-medium mb-0.5">Your reply</p>
													<p class="text-sm text-gray-600">{review.replyText}</p>
												</div>
											{/if}
											{#if replyingTo === review.id}
												<div class="mt-3">
													<textarea
														bind:value={replyText}
														rows="3"
														placeholder="Write your reply…"
														class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
													></textarea>
													<div class="flex gap-2 mt-2">
														<button
															onclick={() => submitReply(review.id)}
															disabled={replyLoading}
															class="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
														>
															{replyLoading ? 'Posting…' : 'Post reply'}
														</button>
														<button
															onclick={() => { replyingTo = null; replyText = ''; }}
															class="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-900 transition-colors"
														>
															Cancel
														</button>
													</div>
												</div>
											{/if}
										</div>
									</div>
									<div class="flex items-center gap-1 shrink-0">
										{#if !review.replyText && (review.platform === 'google' || review.platform === 'facebook' || review.platform === 'yelp')}
											<button
												onclick={() => { replyingTo = review.id; replyText = ''; }}
												class="text-xs text-blue-600 hover:text-blue-700 px-2 py-1 rounded hover:bg-blue-50 transition-colors"
											>
												Reply
											</button>
										{/if}
										<select
											value={review.status}
											onchange={(e) => updateReviewStatus(review.id, (e.target as HTMLSelectElement).value)}
											class="text-xs border border-gray-200 rounded px-1.5 py-1 text-gray-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
										>
											<option value="new">New</option>
											<option value="read">Read</option>
											<option value="replied">Replied</option>
											<option value="flagged">Flagged</option>
											<option value="archived">Archived</option>
										</select>
									</div>
								</div>
							</div>
						{/each}
					</div>

					{#if reviewStats.total > 10}
						<div class="mt-4 text-center">
							<p class="text-xs text-gray-400">Showing 10 of {reviewStats.total} reviews</p>
						</div>
					{/if}
				{/if}
			</div>
		</div>

		<!-- Google Q&A section -->
		<div class="lg:col-span-2">
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<div class="flex items-center justify-between mb-4">
					<div>
						<h2 class="text-base font-semibold text-gray-900">Google Q&amp;A</h2>
						{#if unansweredQuestionsCount > 0}
							<p class="text-xs text-amber-600 mt-0.5">
								{unansweredQuestionsCount} unanswered question{unansweredQuestionsCount === 1 ? '' : 's'}
							</p>
						{/if}
					</div>
					<div class="flex items-center gap-2">
						<!-- Filter toggle -->
						{#if recentQuestions.length > 0}
							<div class="flex items-center gap-1 text-xs border border-gray-200 rounded-lg overflow-hidden">
								<button
									onclick={() => (qaFilter = 'all')}
									class="px-2.5 py-1.5 transition-colors {qaFilter === 'all' ? 'bg-gray-100 font-medium text-gray-900' : 'text-gray-500 hover:bg-gray-50'}"
								>All</button>
								<button
									onclick={() => (qaFilter = 'unanswered')}
									class="px-2.5 py-1.5 transition-colors {qaFilter === 'unanswered' ? 'bg-amber-50 font-medium text-amber-700' : 'text-gray-500 hover:bg-gray-50'}"
								>Unanswered</button>
							</div>
						{/if}
						<button
							onclick={syncQuestions}
							class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
						>
							<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
							</svg>
							Sync Q&amp;A
						</button>
					</div>
				</div>

				{#if recentQuestions.length === 0}
					<div class="text-center py-8">
						<svg class="w-8 h-8 text-gray-300 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
						</svg>
						<p class="text-sm text-gray-400">No Q&amp;A yet. Click "Sync Q&amp;A" to pull questions from Google Business Profile.</p>
					</div>
				{:else if filteredQuestions.length === 0}
					<p class="text-sm text-gray-400 text-center py-6">No unanswered questions — all caught up!</p>
				{:else}
					<div class="space-y-4">
						{#each filteredQuestions as question}
							{@const ownerAnswer = question.answers.find((a) => a.isOwnerAnswer)}
							<div class="border border-gray-100 rounded-lg p-4">
								<!-- Question -->
								<div class="flex items-start gap-3">
									{#if question.authorPhotoUrl}
										<img src={question.authorPhotoUrl} alt={question.authorName ?? 'Asker'} class="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5" />
									{:else}
										<div class="w-7 h-7 bg-gray-200 rounded-full flex items-center justify-center shrink-0 mt-0.5">
											<span class="text-gray-500 text-xs font-medium">{question.authorName?.[0]?.toUpperCase() ?? '?'}</span>
										</div>
									{/if}
									<div class="flex-1 min-w-0">
										<div class="flex items-center gap-2 flex-wrap">
											<span class="text-sm font-medium text-gray-900">{question.authorName ?? 'Customer'}</span>
											{#if question.questionCreatedAt}
												<span class="text-xs text-gray-400">{new Date(question.questionCreatedAt).toLocaleDateString()}</span>
											{/if}
											{#if question.upvoteCount > 0}
												<span class="text-xs text-gray-400">▲ {question.upvoteCount}</span>
											{/if}
											{#if !question.hasOwnerAnswer}
												<span class="text-xs px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded">Unanswered</span>
											{/if}
										</div>
										<p class="mt-1 text-sm text-gray-800">{question.text}</p>

										<!-- Existing owner answer -->
										{#if ownerAnswer}
											<div class="mt-2 pl-3 border-l-2 border-blue-200">
												<p class="text-xs text-blue-600 font-medium mb-0.5">Owner answer</p>
												<p class="text-sm text-gray-700">{ownerAnswer.text}</p>
											</div>
										{/if}

										<!-- Other answers (non-owner) -->
										{#each question.answers.filter((a) => !a.isOwnerAnswer).slice(0, 2) as ans}
											<div class="mt-2 pl-3 border-l-2 border-gray-100">
												<p class="text-xs text-gray-500 font-medium mb-0.5">{ans.authorName ?? 'Community'}</p>
												<p class="text-sm text-gray-600">{ans.text}</p>
											</div>
										{/each}

										<!-- Answer compose / edit area -->
										{#if answeringQuestion === question.id}
											<div class="mt-3">
												<textarea
													bind:value={answerText}
													rows="3"
													placeholder="Write your answer…"
													class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
												></textarea>
												<div class="flex gap-2 mt-2">
													<button
														onclick={() => submitAnswer(question.id, ownerAnswer?.id ?? null)}
														disabled={answerLoading}
														class="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
													>
														{answerLoading ? 'Posting…' : ownerAnswer ? 'Update answer' : 'Post answer'}
													</button>
													<button
														onclick={() => { answeringQuestion = null; answerText = ''; }}
														class="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-900 transition-colors"
													>
														Cancel
													</button>
												</div>
											</div>
										{/if}
									</div>

									<!-- Actions -->
									<div class="flex items-center gap-1 shrink-0">
										{#if !ownerAnswer}
											<button
												onclick={async () => {
													answeringQuestion = question.id;
													answerText = '';
													await loadSuggestedAnswer(question.id);
												}}
												class="text-xs text-blue-600 hover:text-blue-700 px-2 py-1 rounded hover:bg-blue-50 transition-colors"
											>
												Answer
											</button>
										{:else if answeringQuestion !== question.id}
											<button
												onclick={() => { answeringQuestion = question.id; answerText = ownerAnswer.text; }}
												class="text-xs text-gray-500 hover:text-gray-700 px-2 py-1 rounded hover:bg-gray-50 transition-colors"
											>
												Edit
											</button>
											<button
												onclick={() => deleteAnswer(question.id)}
												class="text-xs text-red-500 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 transition-colors"
											>
												Delete
											</button>
										{/if}
									</div>
								</div>
							</div>
						{/each}
					</div>

					{#if recentQuestions.length >= 10}
						<div class="mt-4 text-center">
							<a
								href="/api/locations/{location.id}/questions"
								class="text-xs text-blue-600 hover:underline"
							>View all questions</a>
						</div>
					{/if}
				{/if}
			</div>
		</div>

		<!-- Right column: stats + sync history -->
		<div class="space-y-6">
			<!-- Quick stats -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<h2 class="text-base font-semibold text-gray-900 mb-4">Overview</h2>
				<dl class="space-y-3">
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Platform listings</dt>
						<dd class="text-sm font-semibold text-gray-900">{listings.length}</dd>
					</div>
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Synced</dt>
						<dd class="text-sm font-semibold text-gray-900">
							{listings.filter((l) => l.syncStatus === 'synced').length}
						</dd>
					</div>
					<div class="flex justify-between items-center">
						<dt class="text-sm text-gray-500">Errors</dt>
						<dd class="text-sm font-semibold {listings.filter((l) => l.syncStatus === 'error').length > 0 ? 'text-red-600' : 'text-gray-900'}">
							{listings.filter((l) => l.syncStatus === 'error').length}
						</dd>
					</div>
					{#if reviewStats.total > 0}
						<div class="border-t border-gray-100 pt-3 flex justify-between items-center">
							<dt class="text-sm text-gray-500">Reviews</dt>
							<dd class="text-sm font-semibold text-gray-900">
								{reviewStats.total}
								{#if reviewStats.avgRating}
									<span class="text-yellow-500 ml-1">★ {reviewStats.avgRating}</span>
								{/if}
							</dd>
						</div>
					{/if}
					{#if location.lastSyncedAt}
						<div class="border-t border-gray-100 pt-3">
							<dt class="text-xs text-gray-400">Last synced</dt>
							<dd class="text-xs text-gray-600 mt-0.5">{new Date(location.lastSyncedAt).toLocaleString()}</dd>
						</div>
					{/if}
				</dl>
			</div>

			<!-- Listing health score -->
			{#if health}
				{@const grade = gradeConfig[health.overall.grade]}
				<div class="bg-white border border-gray-200 rounded-xl p-6">
					<h2 class="text-base font-semibold text-gray-900 mb-4">Listing health</h2>

					<!-- Score ring + grade -->
					<div class="flex items-center gap-4 mb-5">
						<div class="relative w-16 h-16 shrink-0">
							<svg class="w-16 h-16 -rotate-90" viewBox="0 0 36 36">
								<circle cx="18" cy="18" r="15.9155" fill="none" stroke="#e5e7eb" stroke-width="3" />
								<circle
									cx="18" cy="18" r="15.9155" fill="none"
									stroke-width="3"
									stroke-linecap="round"
									stroke-dasharray="{health.overall.score} {100 - health.overall.score}"
									class="{grade.bar.replace('bg-', 'stroke-')}"
								/>
							</svg>
							<span class="absolute inset-0 flex items-center justify-center text-sm font-bold text-gray-900">
								{health.overall.score}
							</span>
						</div>
						<div>
							<div class="text-lg font-semibold text-gray-900">{grade.label}</div>
							<div class="text-xs text-gray-500">{health.overall.score} / {health.overall.maxScore} points</div>
						</div>
					</div>

					<!-- Field breakdown -->
					<div class="space-y-2">
						{#each health.overall.fields as field}
							<div class="flex items-center gap-2 text-xs">
								<div class="w-3 h-3 rounded-full shrink-0 {field.present ? 'bg-green-500' : 'bg-gray-200'}"></div>
								<span class="flex-1 text-gray-700 {field.present ? '' : 'text-gray-400'}">{field.label}</span>
								<span class="font-medium {field.present ? 'text-gray-700' : 'text-gray-300'}">
									+{field.weight}
								</span>
							</div>
						{/each}
					</div>

					<!-- Missing fields CTA -->
					{#if health.overall.score < 100}
						<a
							href="/locations/{location.id}/edit"
							class="mt-4 flex items-center justify-center gap-1.5 w-full py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
						>
							<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
							</svg>
							Complete listing
						</a>
					{/if}

					<!-- Per-platform scores -->
					{#if health.platforms.length > 0}
						<div class="mt-5 border-t border-gray-100 pt-4">
							<div class="text-xs font-medium text-gray-500 uppercase tracking-wide mb-3">By platform</div>
							<div class="space-y-2">
								{#each health.platforms as p}
									{@const pGrade = p.score >= 85 ? 'excellent' : p.score >= 65 ? 'good' : p.score >= 40 ? 'fair' : 'poor'}
									{@const pConfig = gradeConfig[pGrade]}
									<div>
										<div class="flex items-center justify-between text-xs mb-1">
											<span class="text-gray-700 capitalize">{p.platform}</span>
											<span class="font-medium {pConfig.text}">{p.score}%</span>
										</div>
										<div class="h-1.5 bg-gray-100 rounded-full overflow-hidden">
											<div
												class="h-full rounded-full transition-all {pConfig.bar}"
												style="width: {p.score}%"
											></div>
										</div>
										{#if p.missingRequired.length > 0}
											<div class="mt-0.5 text-xs text-red-500">
												Missing: {p.missingRequired.join(', ')}
											</div>
										{/if}
									</div>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			{/if}

			<!-- Sync history -->
			{#if recentJobs.length > 0}
				<div class="bg-white border border-gray-200 rounded-xl p-6">
					<h2 class="text-base font-semibold text-gray-900 mb-4">Sync history</h2>
					<div class="space-y-2">
						{#each recentJobs as job}
							<div class="flex items-center justify-between gap-2 text-xs">
								<div class="flex items-center gap-1.5">
									<span class="px-1.5 py-0.5 rounded text-xs font-medium {jobStatusConfig[job.status]}">
										{job.status}
									</span>
									<span class="text-gray-600 capitalize">{job.platform}</span>
									<span class="text-gray-400">·</span>
									<span class="text-gray-500">{job.jobType.replace('_', ' ')}</span>
								</div>
								<span class="text-gray-400 shrink-0">{new Date(job.createdAt).toLocaleDateString()}</span>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<!-- External change alerts -->
			{#if changeEvents.length > 0}
				<div class="bg-amber-50 border border-amber-200 rounded-xl p-6">
					<div class="flex items-center gap-2 mb-4">
						<svg class="w-5 h-5 text-amber-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
						</svg>
						<h2 class="text-base font-semibold text-amber-800">External changes detected</h2>
					</div>
					<div class="space-y-4">
						{#each changeEvents as evt (evt.id)}
							<div class="bg-white border border-amber-100 rounded-lg p-4">
								<div class="flex items-center justify-between mb-2">
									<span class="text-sm font-medium text-gray-700 capitalize">{evt.platform}</span>
									<span class="text-xs text-gray-400">{new Date(evt.detectedAt).toLocaleString()}</span>
								</div>
								<div class="space-y-1 mb-3">
									{#each evt.fieldDiffs as diff}
										<div class="text-xs">
											<span class="font-medium text-gray-700">{formatFieldName(diff.field)}:</span>
											<span class="text-red-600 line-through ml-1">{formatFieldValue(diff.before)}</span>
											<span class="text-gray-400 mx-1">→</span>
											<span class="text-green-600">{formatFieldValue(diff.after)}</span>
										</div>
									{/each}
								</div>
								<div class="flex items-center gap-2">
									<button
										onclick={() => revertChange(evt.id)}
										disabled={revertingEventId === evt.id}
										class="px-2.5 py-1 text-xs font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 transition-colors"
									>
										{revertingEventId === evt.id ? 'Reverting…' : 'Revert'}
									</button>
									<button
										onclick={() => acknowledgeChange(evt.id)}
										disabled={acknowledgingEventId === evt.id}
										class="px-2.5 py-1 text-xs font-medium border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors"
									>
										Dismiss
									</button>
								</div>
							</div>
						{/each}
					</div>
					<div class="mt-3 text-xs text-amber-700">
						<a href="/settings/protection" class="hover:underline">Configure protection settings</a>
					</div>
				</div>
			{/if}

			<!-- Change history / audit log -->
			<div class="bg-white border border-gray-200 rounded-xl p-6">
				<div class="flex items-center justify-between mb-4">
					<h2 class="text-base font-semibold text-gray-900">Change history</h2>
					<a
						href="/api/locations/{location.id}/audit"
						target="_blank"
						class="text-xs text-blue-600 hover:text-blue-700 hover:underline"
					>
						Full log
					</a>
				</div>
				{#if recentAuditLogs.length === 0}
					<p class="text-xs text-gray-400 text-center py-4">No activity recorded yet.</p>
				{:else}
					<ol class="relative border-l border-gray-200 space-y-4 ml-2">
						{#each recentAuditLogs as entry}
							{@const diff = formatAuditDiff(entry)}
							{@const colorClass = auditActionColor[entry.action] ?? 'bg-gray-100 text-gray-600'}
							<li class="ml-4">
								<div class="absolute -left-1.5 mt-1 w-3 h-3 rounded-full border border-white bg-gray-300"></div>
								<div class="flex flex-wrap items-center gap-1.5 text-xs">
									<span class="px-1.5 py-0.5 rounded font-medium {colorClass}">
										{auditActionLabel[entry.action] ?? entry.action}
									</span>
									{#if diff}
										<span class="text-gray-500">{diff}</span>
									{/if}
								</div>
								<div class="mt-0.5 text-xs text-gray-400">
									{entry.actorName ?? entry.actorEmail ?? 'System'}
									·
									{new Date(entry.createdAt).toLocaleString()}
								</div>
							</li>
						{/each}
					</ol>
				{/if}
			</div>
		</div>
	</div>
</div>

<!-- Label picker modal -->
{#if showLabelPicker}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Edit labels">
		<div class="bg-white rounded-xl shadow-xl w-full max-w-sm p-6">
			<h2 class="text-lg font-semibold text-gray-900 mb-1">Edit labels</h2>
			<p class="text-sm text-gray-500 mb-4">Select labels to assign to this location.</p>

			{#if allLabels.length === 0}
				<p class="text-sm text-gray-500 mb-4">
					No labels yet. <a href="/settings/labels" class="text-blue-600 hover:text-blue-700">Create labels</a> in Settings.
				</p>
			{:else}
				<div class="space-y-2 mb-6 max-h-60 overflow-y-auto">
					{#each allLabels as label (label.id)}
						<label class="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">
							<input
								type="checkbox"
								checked={pendingLabelIds.has(label.id)}
								onchange={() => {
									const next = new Set(pendingLabelIds);
									if (next.has(label.id)) next.delete(label.id);
									else next.add(label.id);
									pendingLabelIds = next;
								}}
								class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
							/>
							<span
								class="w-2.5 h-2.5 rounded-full shrink-0"
								style={label.color ? `background-color: ${label.color}` : 'background-color: #94a3b8'}
							></span>
							<span class="text-sm text-gray-800">{label.name}</span>
						</label>
					{/each}
				</div>
			{/if}

			<div class="flex items-center justify-end gap-3">
				<button
					type="button"
					onclick={() => (showLabelPicker = false)}
					class="px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={saveLabelAssignments}
					disabled={isSavingLabels}
					class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
				>
					{isSavingLabels ? 'Saving…' : 'Save'}
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Apply template modal -->
{#if showApplyModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center">
		<button
			class="absolute inset-0 bg-black/40"
			onclick={() => (showApplyModal = false)}
			aria-label="Close modal"
		></button>
		<div class="relative bg-white rounded-xl shadow-xl p-6 w-full max-w-md mx-4 z-10">
			<h2 class="text-lg font-semibold text-gray-900 mb-4">Apply hour template</h2>

			<div class="space-y-4">
				<div>
					<label class="block text-sm font-medium text-gray-700 mb-1">Template</label>
					<select
						bind:value={selectedTemplateId}
						class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
					>
						<option value="">Select a template…</option>
						{#each hourTemplates ?? [] as tpl}
							<option value={tpl.id}>{tpl.name}</option>
						{/each}
					</select>
				</div>

				<div>
					<label class="block text-sm font-medium text-gray-700 mb-2">Mode</label>
					<div class="space-y-2">
						<label class="flex items-start gap-3 cursor-pointer">
							<input
								type="radio"
								bind:group={applyMode}
								value="replace"
								class="mt-0.5"
							/>
							<div>
								<span class="text-sm font-medium text-gray-900">Replace</span>
								<p class="text-xs text-gray-500">Delete existing hours of the same type(s) first, then apply the template.</p>
							</div>
						</label>
						<label class="flex items-start gap-3 cursor-pointer">
							<input
								type="radio"
								bind:group={applyMode}
								value="merge"
								class="mt-0.5"
							/>
							<div>
								<span class="text-sm font-medium text-gray-900">Merge</span>
								<p class="text-xs text-gray-500">Add template entries on top of existing hours.</p>
							</div>
						</label>
					</div>
				</div>
			</div>

			<div class="flex gap-3 mt-6">
				<button
					onclick={applyTemplate}
					disabled={applyingTemplate || !selectedTemplateId}
					class="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					{applyingTemplate ? 'Applying…' : 'Apply'}
				</button>
				<button
					onclick={() => (showApplyModal = false)}
					class="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
				>
					Cancel
				</button>
			</div>
		</div>
	</div>
{/if}
