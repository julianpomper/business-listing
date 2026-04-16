<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
	const { accountUsers, currentUserId, currentRole } = $derived(data);

	const canManage = $derived(currentRole === 'owner' || currentRole === 'admin');

	function roleLabel(role: string) {
		return role.charAt(0).toUpperCase() + role.slice(1);
	}

	function roleBadgeClass(role: string) {
		switch (role) {
			case 'owner': return 'bg-purple-100 text-purple-700';
			case 'admin': return 'bg-blue-100 text-blue-700';
			case 'editor': return 'bg-green-100 text-green-700';
			default: return 'bg-gray-100 text-gray-600';
		}
	}
</script>

<svelte:head>
	<title>Users — ListFlow</title>
</svelte:head>

<div>
	<div class="flex items-center justify-between mb-6">
		<div>
			<h2 class="text-lg font-semibold text-gray-900">Team members</h2>
			<p class="text-sm text-gray-500 mt-0.5">{accountUsers.length} member{accountUsers.length === 1 ? '' : 's'}</p>
		</div>
		{#if canManage}
			<a
				href="/settings/users/invite"
				class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
				</svg>
				Invite member
			</a>
		{/if}
	</div>

	{#if form?.error}
		<div class="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
			{form.error}
		</div>
	{/if}

	<div class="border border-gray-200 rounded-xl overflow-hidden bg-white">
		<table class="w-full text-sm">
			<thead>
				<tr class="bg-gray-50 border-b border-gray-200">
					<th class="text-left px-4 py-3 font-medium text-gray-600">User</th>
					<th class="text-left px-4 py-3 font-medium text-gray-600">Role</th>
					<th class="text-left px-4 py-3 font-medium text-gray-600">Status</th>
					<th class="text-left px-4 py-3 font-medium text-gray-600">Joined</th>
					{#if canManage}
						<th class="px-4 py-3"></th>
					{/if}
				</tr>
			</thead>
			<tbody class="divide-y divide-gray-100">
				{#each accountUsers as member}
					{@const isSelf = member.id === currentUserId}
					{@const canEdit = canManage && !isSelf && !(currentRole === 'admin' && member.role === 'owner')}
					<tr class="hover:bg-gray-50 transition-colors">
						<td class="px-4 py-3">
							<div class="flex items-center gap-3">
								<div class="w-8 h-8 bg-gray-200 rounded-full flex items-center justify-center shrink-0">
									<span class="text-gray-600 text-xs font-medium">
										{(member.name ?? member.email)[0].toUpperCase()}
									</span>
								</div>
								<div>
									<p class="font-medium text-gray-900">{member.name ?? '—'}</p>
									<p class="text-gray-500 text-xs">{member.email}</p>
								</div>
							</div>
						</td>
						<td class="px-4 py-3">
							{#if canEdit && member.role !== 'owner'}
								<form method="POST" action="?/updateRole" use:enhance>
									<input type="hidden" name="userId" value={member.id} />
									<select
										name="role"
										onchange={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}
										class="text-xs px-2 py-1 rounded-md border border-gray-300 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
									>
										{#each ['admin', 'editor', 'viewer'] as r}
											<option value={r} selected={r === member.role}>{roleLabel(r)}</option>
										{/each}
									</select>
								</form>
							{:else}
								<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium {roleBadgeClass(member.role)}">
									{roleLabel(member.role)}
								</span>
							{/if}
						</td>
						<td class="px-4 py-3">
							<span class="inline-flex items-center gap-1.5 text-xs">
								<span class="w-1.5 h-1.5 rounded-full {member.isActive ? 'bg-green-500' : 'bg-gray-300'}"></span>
								{member.isActive ? 'Active' : 'Inactive'}
							</span>
						</td>
						<td class="px-4 py-3 text-gray-500 text-xs">
							{new Date(member.createdAt).toLocaleDateString()}
						</td>
						{#if canManage}
							<td class="px-4 py-3">
								{#if canEdit}
									<div class="flex items-center gap-2 justify-end">
										<!-- Toggle active/inactive -->
										<form method="POST" action="?/toggleActive" use:enhance>
											<input type="hidden" name="userId" value={member.id} />
											<input type="hidden" name="activate" value={String(!member.isActive)} />
											<button
												type="submit"
												class="text-xs text-gray-500 hover:text-gray-800 transition-colors px-2 py-1 rounded hover:bg-gray-100"
											>
												{member.isActive ? 'Deactivate' : 'Reactivate'}
											</button>
										</form>

										<!-- Remove user -->
										<form
											method="POST"
											action="?/removeUser"
											use:enhance
											onsubmit={(e) => {
												if (!confirm(`Remove ${member.name ?? member.email} from this account?`)) {
													e.preventDefault();
												}
											}}
										>
											<input type="hidden" name="userId" value={member.id} />
											<button
												type="submit"
												class="text-xs text-red-500 hover:text-red-700 transition-colors px-2 py-1 rounded hover:bg-red-50"
											>
												Remove
											</button>
										</form>
									</div>
								{:else if isSelf}
									<span class="text-xs text-gray-400">You</span>
								{/if}
							</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>
