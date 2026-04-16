<script lang="ts">
</script>

<div class="p-8">
	<div class="text-center mb-8">
		<div class="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
			<svg class="w-8 h-8 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
			</svg>
		</div>
		<h1 class="text-2xl font-bold text-gray-900 mb-2">Welcome to ListFlow</h1>
		<p class="text-gray-500 max-w-md mx-auto">
			ListFlow is an open-source business listing management platform. This wizard will help you
			configure your self-hosted instance in a few minutes.
		</p>
	</div>

	<div class="grid gap-3 mb-8">
		<div class="flex items-start gap-3 p-4 bg-gray-50 rounded-xl">
			<div class="w-8 h-8 bg-blue-600 text-white rounded-lg flex items-center justify-center text-sm font-bold shrink-0">2</div>
			<div>
				<h3 class="font-semibold text-gray-900 text-sm">Database</h3>
				<p class="text-gray-500 text-sm">Verify your PostgreSQL connection and run schema migrations.</p>
			</div>
		</div>
		<div class="flex items-start gap-3 p-4 bg-gray-50 rounded-xl">
			<div class="w-8 h-8 bg-blue-600 text-white rounded-lg flex items-center justify-center text-sm font-bold shrink-0">3</div>
			<div>
				<h3 class="font-semibold text-gray-900 text-sm">Keycloak</h3>
				<p class="text-gray-500 text-sm">Connect to Keycloak for user authentication and create your admin user.</p>
			</div>
		</div>
		<div class="flex items-start gap-3 p-4 bg-gray-50 rounded-xl">
			<div class="w-8 h-8 bg-blue-600 text-white rounded-lg flex items-center justify-center text-sm font-bold shrink-0">4</div>
			<div>
				<h3 class="font-semibold text-gray-900 text-sm">Account</h3>
				<p class="text-gray-500 text-sm">Create your organization and set up your first account.</p>
			</div>
		</div>
		<div class="flex items-start gap-3 p-4 bg-gray-50 rounded-xl">
			<div class="w-8 h-8 bg-gray-300 text-white rounded-lg flex items-center justify-center text-sm font-bold shrink-0">5</div>
			<div>
				<h3 class="font-semibold text-gray-900 text-sm">Platform Connections <span class="text-xs font-normal text-gray-400">(optional)</span></h3>
				<p class="text-gray-500 text-sm">Connect Google Business Profile, Facebook, and other platforms.</p>
			</div>
		</div>
	</div>

	<div class="border-t border-gray-100 pt-6">
		<p class="text-xs text-gray-400 mb-4 text-center">
			ListFlow is open-source software released under the MIT License.
			<br />
			By continuing you agree to deploy it responsibly.
		</p>
		<a
			href="/setup/database"
			class="w-full flex items-center justify-center gap-2 px-6 py-3 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 active:bg-blue-800 transition-colors"
		>
			Get Started
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
			</svg>
		</a>
	</div>
</div>
